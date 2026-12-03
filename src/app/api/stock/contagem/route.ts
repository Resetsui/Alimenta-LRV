import { NextResponse } from "next/server";
import type { Prisma, StockCount } from "@prisma/client";
import { db } from "@/lib/db";
import { requireSession, canMoveStock, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { resolveUserNames } from "@/lib/usernames";
import { DIFF_EPS, round2, lockStock, stockLayers, applyPhysicalDelta } from "@/lib/estoque";
import { contagemBase, contagemDetalhe, totaisPorContagem, ajustarContagem, lockContagem } from "@/lib/contagem";

// /api/stock/contagem — contagem física do CD (v0.56)
//
// Substitui o antigo botão "Inventário", que SOMAVA a quantidade digitada ao
// estoque de UM produto por vez (e por isso confundia: contar de novo dobrava o
// saldo). Agora a contagem é um registro de verdade:
//
//   GET                      → { atual, historico }  (cabeçalhos, sem itens)
//   GET ?id=                 → { count } com os itens e o saldo ATUAL de cada um
//   POST { acao: "start"  }  → abre a contagem (ou devolve a que já está em andamento)
//   POST { acao: "save", id, itens: [{productId, contado|null}], observacao? }  → salva o que foi digitado
//   POST { acao: "finish", id, observacao? }  → conclui
//   POST { acao: "reopen", id }               → volta a ficar em andamento (sem ajuste ainda)
//   POST { acao: "cancel", id, motivo }       → cancela (motivo obrigatório)
//   POST { acao: "adjust", id, itens?, confirmNegativo? }  → corrige o estoque até o contado (SÓ ADM)
//   POST { acao: "manual", productId, novoFisico, motivo, confirmNegativo? }  → ajuste manual (SÓ ADM)
//
// A contagem NÃO altera saldo — só "adjust" e "manual" criam movimento
// (AJUSTE_POS / AJUSTE_NEG). As regras estão em lib/contagem.ts.
// v0.6.12 — adjust e manual ficam SOMENTE no Adm: são as duas ações que
// reescrevem o saldo físico sem nota e sem guia (pedido do gestor 2026-12-03).

type Body = Record<string, unknown>;
type Sessao = { id: string; name: string; role: string };
const TX = { timeout: 30000, maxWait: 15000 };

// v0.6.12 — recusa padrão para as ações perigosas ("adjust" e "manual") fora do Adm.
// O front esconde os botões, mas a decisão de verdade é AQUI no servidor.
const admOnly = () =>
  NextResponse.json(
    { error: "Somente o Adm pode corrigir o estoque (correção da contagem e ajuste manual)." },
    { status: 403 },
  );

// rejeição com status HTTP lançada de DENTRO da transação: o throw desfaz
// tudo o que a transação tinha feito e o wrapper abaixo monta a resposta
class Rejeitado extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "Rejeitado";
  }
}

async function trata(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Rejeitado) {
      return NextResponse.json({ error: e.message, ...(e.extra ?? {}) }, { status: e.status });
    }
    throw e;
  }
}

const texto = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

// D7 (v0.58): número estrito — aceita number finito ≥ 0 ou string numérica
// limpa ("12", "12.5"). Antes Number(v) aceitava por coerção: true → 1,
// "   " → 0, "0x10" → 16, null → 0. Qualquer outra coisa volta null (rejeita).
function numeroEstrito(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === "string") {
    const s = v.trim();
    if (!s || !/^\d+(\.\d+)?$/.test(s)) return null;
    return Number(s);
  }
  return null;
}

function idDaContagem(body: Body): string {
  const id = texto(body.id, 64);
  if (!id) throw new Rejeitado("Contagem não informada.", 400);
  return id;
}

// [{productId, contado}] → lista limpa. contado null = campo apagado (o item
// volta a "não contado" nesta contagem); 0 é contagem válida ("não há nada").
function normalizaItens(v: unknown): { productId: string; contado: number | null }[] {
  if (!Array.isArray(v)) throw new Rejeitado("Lista de itens inválida.", 400);
  if (v.length > 500) throw new Rejeitado("Lista de itens grande demais — salve em mais etapas.", 422);
  return v.map((raw) => {
    const it = (raw && typeof raw === "object" ? raw : {}) as { productId?: unknown; contado?: unknown };
    const productId = texto(it.productId, 64);
    if (!productId) throw new Rejeitado("Item sem produto.", 400);
    if (it.contado === null) return { productId, contado: null };
    // D7 (v0.58): validação estrita — Number(v) aceitava por coerção
    const n = numeroEstrito(it.contado);
    if (n === null) throw new Rejeitado("Quantidade contada inválida — use apenas números (0 ou mais).", 422);
    return { productId, contado: round2(n) };
  });
}

// visão de LISTA de uma contagem (sem os itens)
async function resumo(count: StockCount) {
  const nomes = await resolveUserNames([count.startedBy, count.finishedBy ?? ""]);
  const totais = await totaisPorContagem(db, [count.id]);
  return contagemBase(count, nomes, totais.get(count.id));
}

// visão de DETALHE: itens + saldo atual + nomes de quem corrigiu cada um
async function detalhe(count: StockCount) {
  const corrigidosPor = await db.stockCountItem.findMany({
    where: { countId: count.id, adjustedBy: { not: null } },
    select: { adjustedBy: true },
  });
  const nomes = await resolveUserNames([
    count.startedBy, count.finishedBy ?? "",
    ...corrigidosPor.map((r) => r.adjustedBy ?? ""),
  ]);
  const view = await contagemDetalhe(db, count, nomes);
  return {
    ...view,
    items: view.items?.map((it) => ({
      ...it,
      ajustadoPor: it.ajustadoPor ? nomes.get(it.ajustadoPor) ?? it.ajustadoPor : null,
    })),
  };
}

// contagem que já corrigiu o estoque não volta atrás (reabrir/cancelar): o
// ajuste virou movimento e a trilha tem que continuar batendo
async function garantirSemAjuste(tx: Prisma.TransactionClient, id: string, participio: string): Promise<void> {
  const n = await tx.stockCountItem.count({ where: { countId: id, adjustedQty: { not: null } } });
  if (n > 0) {
    throw new Rejeitado(
      `Esta contagem já corrigiu o estoque de ${n} ${n === 1 ? "item" : "itens"} e não pode ser ${participio}. ` +
      "Para acertar de novo, faça uma nova contagem ou um ajuste manual.",
      409,
    );
  }
}

// ─── GET ─────────────────────────────────────────────────────────────────────
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  // leitura aberta a qualquer usuário autenticado: o histórico da contagem é
  // prestação de conta do estoque, como a própria trilha de auditoria
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    const count = await db.stockCount.findUnique({ where: { id } });
    if (!count) return NextResponse.json({ error: "Contagem não encontrada." }, { status: 404 });
    return NextResponse.json({ count: await detalhe(count) });
  }

  // a que está em andamento (só pode haver uma) + as últimas 40 encerradas
  const [aberta, fechadas] = await Promise.all([
    db.stockCount.findFirst({ where: { status: "EM_ANDAMENTO" }, orderBy: { number: "desc" } }),
    db.stockCount.findMany({ where: { status: { not: "EM_ANDAMENTO" } }, orderBy: { number: "desc" }, take: 40 }),
  ]);
  const todos = aberta ? [aberta, ...fechadas] : fechadas;
  const totais = await totaisPorContagem(db, todos.map((c) => c.id));
  const nomes = await resolveUserNames(todos.flatMap((c) => [c.startedBy, c.finishedBy ?? ""]));
  const views = todos.map((c) => contagemBase(c, nomes, totais.get(c.id)));
  return NextResponse.json({ atual: aberta ? views[0] : null, historico: aberta ? views.slice(1) : views });
}

// ─── POST ────────────────────────────────────────────────────────────────────
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  // quem grava movimento de estoque é quem conta: Adm, Nutricionista e estoquista.
  // v0.6.12 — mas CORRIGIR pela contagem e AJUSTE MANUAL: só o Adm (checado
  // dentro de corrige() e ajusteManual(), que são as únicas ações que mudam saldo)
  if (!canMoveStock(me)) {
    return NextResponse.json({ error: "Somente Adm, Nutricionista ou estoquista" }, { status: 403 });
  }
  // D7/D12 (v0.58): corpo que não é objeto (null, lista, texto) responde 400
  // em vez de derrubar a rota com TypeError ao ler body.acao
  const body = (await req.json().catch(() => null)) as Body | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Corpo inválido — envie um objeto JSON." }, { status: 400 });
  }
  switch (body.acao) {
    case "start": return inicia(me, body);
    case "save": return salva(body);
    case "finish": return conclui(me, body);
    case "reopen": return reabre(me, body);
    case "cancel": return cancela(me, body);
    case "adjust": return corrige(me, body);
    case "manual": return ajusteManual(me, body);
  }
  return NextResponse.json(
    { error: "Ação inválida — use start, save, finish, reopen, cancel, adjust ou manual." },
    { status: 400 },
  );
}

// ─── ações ───────────────────────────────────────────────────────────────────
async function inicia(me: Sessao, body: Body): Promise<Response> {
  const obs = texto(body.observacao, 300);
  // já existe uma em andamento: continua nela (uma contagem de cada vez). A
  // checagem fora da transação só cobre o caso comum; a decisão de verdade é
  // REPETIDA dentro da transação, depois da trava — D3 (v0.58): sem isso, dois
  // "iniciar" simultâneos passavam juntos pela checagem e nasciam contagens
  // paralelas, das quais a tela só mostrava a de número mais alto.
  const aberta = await db.stockCount.findFirst({ where: { status: "EM_ANDAMENTO" }, orderBy: { number: "desc" } });
  if (aberta) return NextResponse.json({ count: await resumo(aberta), retomada: true });

  const r = await db.$transaction(async (tx): Promise<{ criou: boolean; count: StockCount }> => {
    // numeração sequencial sob trava: dois "iniciar" no mesmo instante não
    // recebem o mesmo número
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"contagem:numero"})::bigint)`;
    // com a trava na mão, confere de novo: o 2º "iniciar" vê a contagem que o
    // 1º acabou de criar e a retoma, em vez de criar outra em paralelo
    const paralela = await tx.stockCount.findFirst({ where: { status: "EM_ANDAMENTO" }, orderBy: { number: "desc" } });
    if (paralela) return { criou: false, count: paralela };
    const ultima = await tx.stockCount.aggregate({ _max: { number: true } });
    return {
      criou: true,
      count: await tx.stockCount.create({
        data: { number: (ultima._max.number ?? 0) + 1, note: obs || null, startedBy: me.id },
      }),
    };
  }, { timeout: 15000, maxWait: 10000 });

  if (!r.criou) return NextResponse.json({ count: await resumo(r.count), retomada: true });
  await sign({
    userId: me.id, userName: me.name, action: "CONTAGEM_INICIAR", entity: "contagem",
    entityId: r.count.id, detail: { numero: r.count.number, observacao: obs || null },
  });
  return NextResponse.json({ count: await resumo(r.count), retomada: false });
}

// salvamento automático da tela: o que foi digitado vai chegando aos poucos.
// Cada pacote repete TUDO que ainda não foi confirmado — por isso a gravação é
// idempotente (upsert) e o valor que não mudou mantém a foto do 1º momento.
async function salva(body: Body): Promise<Response> {
  return trata(async () => {
    // D7 (v0.58): validação dos itens e do id DENTRO do trata — corpo ruim
    // responde 400/422 em vez de 500
    const id = idDaContagem(body);
    const itens = normalizaItens(body.itens);
    // D8 (v0.58): a observação viaja em todo salvamento, não só na conclusão —
    // "salvar e continuar depois" não perde mais a nota digitada
    const obs = body.observacao === undefined ? undefined : texto(body.observacao, 300);
    const count = await db.$transaction(async (tx) => {
      await lockContagem(tx, id);
      const c0 = await tx.stockCount.findUnique({ where: { id } });
      if (!c0) throw new Rejeitado("Contagem não encontrada.", 404);
      if (c0.status !== "EM_ANDAMENTO") {
        throw new Rejeitado("Esta contagem já foi concluída ou cancelada — não aceita mais alteração.", 409);
      }
      const c = obs !== undefined
        ? await tx.stockCount.update({ where: { id }, data: { note: obs || null } })
        : c0;

      const ids = [...new Set(itens.map((i) => i.productId))];
      if (ids.length > 0) {
        const estocaveis = await tx.product.count({ where: { id: { in: ids }, isStockable: true } });
        if (estocaveis !== ids.length) {
          throw new Rejeitado("Há item na lista que não é estocável — recarregue a tela de estoque.", 422);
        }
      }
      const existentes = new Map(
        (await tx.stockCountItem.findMany({
          where: { countId: id, productId: { in: ids } },
          select: { id: true, productId: true, counted: true },
        })).map((r) => [r.productId, r]),
      );
      const comValor = itens.filter((i) => i.contado !== null).map((i) => i.productId);
      const camadas = comValor.length ? await stockLayers([...new Set(comValor)], tx) : new Map();

      for (const it of itens) {
        if (it.contado === null) {
          await tx.stockCountItem.deleteMany({ where: { countId: id, productId: it.productId } });
          continue;
        }
        const ex = existentes.get(it.productId);
        if (ex && ex.counted === it.contado) continue; // repetido no pacote: não refaz a foto
        const l = camadas.get(it.productId) ?? { physical: 0, committed: 0, available: 0 };
        const dados = { counted: it.contado, systemPhysical: l.physical, systemCommitted: l.committed };
        if (ex) await tx.stockCountItem.update({ where: { id: ex.id }, data: dados });
        else await tx.stockCountItem.create({ data: { countId: id, productId: it.productId, ...dados } });
      }
      return c;
    }, TX);
    return NextResponse.json({ count: await resumo(count) });
  });
}

async function conclui(me: Sessao, body: Body): Promise<Response> {
  return trata(async () => {
    // D7 (v0.58): parsing dentro do trata — corpo ruim responde 400, não 500
    const id = idDaContagem(body);
    const obs = body.observacao === undefined ? undefined : texto(body.observacao, 300);
    const { count, contados, divergentes, abaixo } = await db.$transaction(async (tx) => {
      await lockContagem(tx, id);
      const c = await tx.stockCount.findUnique({ where: { id } });
      if (!c) throw new Rejeitado("Contagem não encontrada.", 404);
      if (c.status !== "EM_ANDAMENTO") throw new Rejeitado("Esta contagem já foi concluída ou cancelada.", 409);
      const t = (await totaisPorContagem(tx, [id])).get(id);
      if (!t || t.contados === 0) {
        throw new Rejeitado("Nenhum item contado — digite a quantidade de ao menos um item para concluir.", 422);
      }
      const atualizada = await tx.stockCount.update({
        where: { id },
        data: {
          status: "CONCLUIDA", finishedAt: new Date(), finishedBy: me.id,
          ...(obs !== undefined ? { note: obs || null } : {}),
        },
      });
      return { count: atualizada, contados: t.contados, divergentes: t.divergentes, abaixo: t.abaixo };
    }, TX);

    await sign({
      userId: me.id, userName: me.name, action: "CONTAGEM_CONCLUIR", entity: "contagem",
      entityId: id, detail: { numero: count.number, itens: contados, contados, divergentes, abaixoDoComprometido: abaixo },
    });
    return NextResponse.json({ count: await resumo(count) });
  });
}

async function reabre(me: Sessao, body: Body): Promise<Response> {
  return trata(async () => {
    const id = idDaContagem(body);
    const count = await db.$transaction(async (tx) => {
      await lockContagem(tx, id);
      const c = await tx.stockCount.findUnique({ where: { id } });
      if (!c) throw new Rejeitado("Contagem não encontrada.", 404);
      if (c.status !== "CONCLUIDA") throw new Rejeitado("Somente uma contagem concluída pode ser reaberta.", 409);
      await garantirSemAjuste(tx, id, "reaberta");
      return tx.stockCount.update({
        where: { id },
        data: { status: "EM_ANDAMENTO", finishedAt: null, finishedBy: null },
      });
    }, TX);
    await sign({
      userId: me.id, userName: me.name, action: "CONTAGEM_REABRIR", entity: "contagem",
      entityId: id, detail: { numero: count.number },
    });
    return NextResponse.json({ count: await resumo(count) });
  });
}

async function cancela(me: Sessao, body: Body): Promise<Response> {
  return trata(async () => {
    const id = idDaContagem(body);
    const motivo = texto(body.motivo, 300);
    if (motivo.length < 3) throw new Rejeitado("Descreva o motivo do cancelamento (mínimo 3 letras).", 422);
    const count = await db.$transaction(async (tx) => {
      await lockContagem(tx, id);
      const c = await tx.stockCount.findUnique({ where: { id } });
      if (!c) throw new Rejeitado("Contagem não encontrada.", 404);
      if (c.status === "CANCELADA") throw new Rejeitado("Esta contagem já está cancelada.", 409);
      await garantirSemAjuste(tx, id, "cancelada");
      return tx.stockCount.update({
        where: { id },
        data: { status: "CANCELADA", finishedAt: new Date(), finishedBy: me.id },
      });
    }, TX);
    await sign({
      userId: me.id, userName: me.name, action: "CONTAGEM_CANCELAR", entity: "contagem",
      entityId: id, detail: { numero: count.number, motivo }, reason: motivo,
    });
    return NextResponse.json({ count: await resumo(count) });
  });
}

// correção pela contagem: leva o físico de cada item até o valor contado.
// v0.6.12 — SOMENTE Adm (reescreve o saldo sem nota; botão só aparece para o Adm)
async function corrige(me: Sessao, body: Body): Promise<Response> {
  if (!isAdmin(me)) return admOnly();
  return trata(async () => {
    const id = idDaContagem(body);
    const itens = Array.isArray(body.itens)
      ? body.itens.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [];
    const r = await db.$transaction(async (tx) => {
      await lockContagem(tx, id);
      const c = await tx.stockCount.findUnique({ where: { id } });
      if (!c) throw new Rejeitado("Contagem não encontrada.", 404);
      if (c.status !== "CONCLUIDA") {
        throw new Rejeitado("Conclua a contagem antes de corrigir o estoque por ela.", 409);
      }
      return ajustarContagem(tx, {
        count: { id: c.id, number: c.number }, productIds: itens,
        userId: me.id, confirmNegativo: body.confirmNegativo === true,
      });
    }, TX);

    // contado abaixo do comprometido: nada foi aplicado — a tela pergunta
    if (r.bloqueados.length > 0) {
      const n = r.bloqueados.length;
      throw new Rejeitado(
        `Em ${n} ${n === 1 ? "item" : "itens"} o valor contado é menor que o comprometido com as escolas: ` +
        "depois da correção o disponível fica negativo.",
        409,
        { code: "AJUSTE_NEGATIVO", warnings: r.bloqueados },
      );
    }

    const count = await db.stockCount.findUniqueOrThrow({ where: { id } });
    if (r.aplicados.length > 0) {
      await sign({
        userId: me.id, userName: me.name, action: "AJUSTE_ESTOQUE", entity: "contagem",
        entityId: id,
        detail: {
          numero: count.number,
          itens: r.aplicados.length,
          aumentos: r.aplicados.filter((x) => x.delta > 0).length,
          reducoes: r.aplicados.filter((x) => x.delta < 0).length,
          produtos: r.aplicados.map((x) => ({ produto: x.produto, de: x.fisicoAntes, para: x.fisicoDepois })),
        },
      });
    }
    return NextResponse.json({
      ok: true,
      aplicados: r.aplicados.length,
      semDiferenca: r.semDiferenca,
      count: await resumo(count),
    });
  });
}

// ajuste manual avulso (USO EXCEPCIONAL): define o físico de um produto.
// Motivo obrigatório — é o que a auditoria mostra.
// v0.6.12 — SOMENTE Adm (pedido do gestor: ajuste sem contagem é perigoso demais)
async function ajusteManual(me: Sessao, body: Body): Promise<Response> {
  if (!isAdmin(me)) return admOnly();
  const productId = texto(body.productId, 64);
  const motivo = texto(body.motivo, 200);
  if (!productId) return NextResponse.json({ error: "Escolha o produto." }, { status: 400 });
  // D7 (v0.58): validação estrita — antes, null passava (Number(null) = 0) e
  // o estoque físico ia para zero sem erro
  const novo = numeroEstrito(body.novoFisico);
  if (novo === null) {
    return NextResponse.json({ error: "Novo estoque físico inválido — use um número (0 ou mais)." }, { status: 422 });
  }
  if (motivo.length < 3) {
    return NextResponse.json({ error: "Descreva o motivo do ajuste manual (mínimo 3 letras)." }, { status: 422 });
  }
  const prod = await db.product.findUnique({ where: { id: productId } });
  if (!prod?.isStockable) return NextResponse.json({ error: "Produto não é estocável." }, { status: 422 });

  return trata(async () => {
    const r = await db.$transaction(async (tx) => {
      await lockStock(tx, productId);
      const l = (await stockLayers([productId], tx)).get(productId) ?? { physical: 0, committed: 0, available: 0 };
      const de = round2(l.physical);
      const para = round2(novo);
      const delta = round2(para - de);
      if (Math.abs(delta) < DIFF_EPS) {
        throw new Rejeitado(`O estoque físico de ${prod.name} já é ${para} ${prod.unit} — nada a ajustar.`, 422);
      }
      const disponivelDepois = round2(para - l.committed);
      if (disponivelDepois < -DIFF_EPS && body.confirmNegativo !== true) {
        return { bloqueado: true as const, de, para, comprometido: round2(l.committed), disponivelDepois };
      }
      await applyPhysicalDelta(tx, {
        productId, delta, userId: me.id, note: `Ajuste manual — ${motivo}`,
      });
      return { bloqueado: false as const, de, para, comprometido: round2(l.committed), disponivelDepois };
    }, TX);

    if (r.bloqueado) {
      throw new Rejeitado(
        "O novo estoque fica abaixo do comprometido com as escolas: depois do ajuste o disponível fica negativo.",
        409,
        {
          code: "AJUSTE_NEGATIVO",
          warnings: [{
            productId, produto: prod.name, unit: prod.unit,
            contado: r.para, fisicoAntes: r.de, fisicoDepois: r.para,
            comprometido: r.comprometido, disponivelDepois: r.disponivelDepois,
          }],
        },
      );
    }

    await sign({
      userId: me.id, userName: me.name, action: "AJUSTE_ESTOQUE", entity: "produto",
      entityId: productId,
      detail: { tipo: "manual", produto: prod.name, de: r.de, para: r.para, motivo },
      reason: motivo,
    });
    return NextResponse.json({ ok: true, de: r.de, para: r.para });
  });
}
