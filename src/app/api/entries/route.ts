import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { stockLayers } from "@/lib/estoque";
import { sign } from "@/lib/audit";
import { fmtBR } from "@/lib/calendar";
import { orderedCategories, catRankFn } from "@/lib/cat-order";
import { leCorpo, corpoRuim } from "@/lib/body";
import { resolveUserNames } from "@/lib/usernames";
import { estimateRef, licitPrice } from "@/lib/pricing";

// /api/entries — o lançamento (digitação contínua) e a grade de conferência
// GET ?weekId[&schoolId][&matrix=1]
//   matrix devolve cells (1ª digitação) + cells2 (2ª digitação cega) + checkMeta
// POST — um item da 1ª digitação (auto-save): quantity 0 = apagar; editar zera a
//        conferência daquele item (quantity2 = null — precisa conferir de novo)
// POST { action: "check" }   — entrega da 2ª digitação cega de UMA escola (tudo de uma vez)
// POST { action: "resolve" } — resolução das divergências (valor final por item)
const NO_STORE = { "Cache-Control": "no-store" };

// v0.43 — reserva a semana ANTES de escrever nela: trava a linha da semana
// (UPDATE pega o lock de linha do Postgres) e CONFIRMA que ainda está ABERTA
// dentro da MESMA transação que grava o lançamento. O fechamento também grava
// a semana (status), então quem chega segundo espera o lock — sem isso, um
// lançamento em voo no instante do fechamento entrava numa semana FECHADA
// (o status era conferido lá fora, antes da escrita: corrida TOCTOU).
class WeekClosedError extends Error {}
class ProdutoInexistenteError extends Error {}
async function reserveOpenWeek(tx: Prisma.TransactionClient, weekId: string, note: string | null): Promise<void> {
  // v0.6.15 — uma instrução só (antes UPDATE + releitura do status): o UPDATE
  // pelo id trava a linha da semana — quem já a segura (outro lançamento, o
  // fechamento) faz este esperar — e o filtro do status é reavaliado DEPOIS da
  // espera. Semana que fechou nesse intervalo: a linha não casa, count = 0.
  const r = await tx.week.updateMany({ where: { id: weekId, status: "ABERTA" }, data: { note } });
  if (r.count !== 1) throw new WeekClosedError();
}

// v0.6.15 — "sinal" da semana, para a grade atualizar sozinha (vigia). É a
// quantidade de lançamentos + a SOMA dos instantes da última edição de cada
// um + o status da semana. Toda inclusão, exclusão ou edição mexe em um dos
// dois números; usa-se a soma e não só o maior instante porque uma edição
// numa linha antiga nem sempre aumenta o máximo (o horário é gravado pelo
// servidor da Vercel que atendeu, e dois servidores diferem por alguns
// milissegundos). Enquanto o sinal é o que o navegador já tem, a resposta do
// vigia é uma linha — a grade só baixa as células quando algo mudou.
async function sinalSemana(weekId: string): Promise<{ st: string; n: number; s: string } | null> {
  const [r] = await db.$queryRaw<{ st: string; n: number; s: string }[]>`
    SELECT w.status AS st,
      (SELECT count(*)::int FROM "WeekEntry" e WHERE e."weekId" = w.id) AS n,
      (SELECT COALESCE(sum(round(extract(epoch FROM e."updatedAt") * 1000))::bigint, 0)::text
         FROM "WeekEntry" e WHERE e."weekId" = w.id) AS s
    FROM "Week" w WHERE w.id = ${weekId}`;
  return r ?? null;
}

export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const schoolId = url.searchParams.get("schoolId");
  const matrix = url.searchParams.get("matrix") === "1";
  if (!weekId) return NextResponse.json({ error: "weekId obrigatório" }, { status: 400 });

  // v0.6.15 — vigia: a grade pergunta "mudou algo nesta semana?" sem parar de
  // digitar. O navegador manda o sinal que já tem (n, s, st); enquanto é o
  // mesmo, a resposta é { mudou: false }. Mudou: volta o sinal novo com as
  // células de TODAS as escolas (1ª e 2ª digitação) — é pouco mais que uma
  // linha de texto por célula e a grade reaplica sem perder o que a pessoa
  // está digitando. Fica antes das demais consultas: cada pergunta custa 1
  // consulta só (a do sinal, que já traz o status da semana).
  if (url.searchParams.get("vigia") === "1") {
    const sig = await sinalSemana(weekId);
    if (!sig) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    if (url.searchParams.get("n") === String(sig.n) && url.searchParams.get("s") === sig.s && url.searchParams.get("st") === sig.st) {
      return NextResponse.json({ mudou: false }, { headers: NO_STORE });
    }
    const rows = await db.weekEntry.findMany({
      where: { weekId },
      select: { schoolId: true, productId: true, quantity: true, quantity2: true },
    });
    const cells: Record<string, Record<string, number>> = {};
    const cells2: Record<string, Record<string, number>> = {};
    for (const e of rows) {
      (cells[e.schoolId] ??= {})[e.productId] = e.quantity;
      if (e.quantity2 !== null && e.quantity2 !== undefined) {
        (cells2[e.schoolId] ??= {})[e.productId] = e.quantity2;
      }
    }
    return NextResponse.json({ mudou: true, n: sig.n, s: sig.s, st: sig.st, cells, cells2 }, { headers: NO_STORE });
  }

  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const products = await db.product.findMany({ where: { active: true } });
  // ordem da grade = ordem do Cadastros: categoria (ajustável pelo Adm —
  // Setting catOrder) → adminOrder → nome. O que o Adm organiza é o que a
  // merendeira digita e o que sai no papel.
  const rank = catRankFn(await orderedCategories());
  products.sort((a, b) => rank(a.category) - rank(b.category) || a.adminOrder - b.adminOrder || a.name.localeCompare(b.name, "pt-BR"));

  // v0.16 — item licitado de fornecedor INATIVO não entra (mesma regra da
  // distribuição e do fechamento) e o nome do fornecedor vem junto no include
  // (antes era 1 consulta por item — a grade abria mais devagar a cada semana)
  const licits = await db.licitation.findMany({
    where: { active: true, supplier: { active: true } },
    include: { supplier: true },
  });
  const licitByProduct = new Map<string, { balance: number; balanceMoney: number | null; price: number; price2: number | null; licitName: string | null; supplier: string }[]>();
  for (const l of licits) {
    const arr = licitByProduct.get(l.productId) ?? [];
    // v0.44 — Decimal(12,2) do banco vira number aqui (o cliente só vê number)
    arr.push({
      balance: l.balance,
      balanceMoney: l.balanceMoney == null ? null : Number(l.balanceMoney),
      price: Number(l.price), price2: l.price2 == null ? null : Number(l.price2),
      licitName: l.licitName, supplier: l.supplier.name,
    });
    licitByProduct.set(l.productId, arr);
  }
  const licitTotal = (pid: string) => (licitByProduct.get(pid) ?? []).reduce((s, l) => s + l.balance, 0);

  const stockIds = products.filter((p) => p.isStockable).map((p) => p.id);
  const layers = await stockLayers(stockIds);

  const productInfo = products.map((p) => {
    const licitsP = licitByProduct.get(p.id) ?? [];
    // v0.20 — preço com 2 fornecedores = 2 preços diferentes: o R$ estimado
    // usa a MÉDIA dos preços licitados >0 (mesma regra determinística dos
    // relatórios — nunca "o primeiro que vier"); a grade mostra a FAIXA
    // (mín–máx) quando os preços divergem, e o tooltip traz o preço de cada
    // fornecedor. Sem licitação → preço de referência do cadastro.
    // v0.44 — a média é NO SEMESTRE DA SEMANA (estimateRef do pricing.ts —
    // a receita única do custo estimado): antes usava só o preço do 1º sem
    // e a mesma grade dava outro total que o relatório da mesma semana.
    const priceRef = estimateRef(
      licitsP.map((l) => ({ price: l.price, price2: l.price2 })),
      { price: Number(p.price), price2: p.price2 == null ? null : Number(p.price2) },
      week.semester,
    );
    return {
      id: p.id, name: p.name, unit: p.unit, category: p.category, origin: p.origin,
      isStockable: p.isStockable, approvedBrand: p.approvedBrand,
      licitName: licitsP.length ? licitsP[0].licitName : null,
      suppliers: licitsP.map((l) => l.supplier),
      // v0.20 — saldo E preço por fornecedor (o lançamento mostra a SOMA do
      // saldo e a composição: "COOPERLAF 6.250 + M.A.E 6.250" no tooltip);
      // v0.44 — preço DO SEMESTRE da semana (price2 vale a partir de agosto)
      saldos: licitsP.map((l) => ({
        supplier: l.supplier, balance: l.balance, balanceMoney: l.balanceMoney,
        price: licitPrice(l, week.semester),
      })),
      price: priceRef,
      balance: p.isStockable
        ? (layers.get(p.id)?.available ?? 0)
        : licitTotal(p.id),
    };
  });

  // v0.6.15 — sinal lido ANTES das células: se alguém gravar entre as duas
  // consultas, o navegador fica com células mais novas que o sinal e o vigia
  // seguinte acusa "mudou" uma vez à toa (reenvia o que já veio). Na ordem
  // inversa uma edição ficaria invisível até a próxima.
  const sinal = matrix ? await sinalSemana(weekId) : null;
  const weekEntries = await db.weekEntry.findMany({ where: { weekId } });

  if (matrix) {
    // grade: todas as escolas lado a lado — 1ª e 2ª digitação + estado da conferência
    // v0.54 — payload emagrecido: a matriz devolvia o objeto ESCOLA inteiro
    // (totalStudents, mealsPerDay, isProduction, contatos, cookEmails…) e um
    // checkMeta por escola — nenhum deles lido pela grade (SchoolCol usa id/
    // name/phase; o estado de conferência vem por célula via cells2). Com
    // ~30 escolas × refresh de 15s, era peso morto em toda carga.
    const schoolsRaw = await db.school.findMany({ where: { active: true }, orderBy: { name: "asc" } });
    const schools = schoolsRaw.map((s) => ({ id: s.id, name: s.name, phase: s.phase }));
    const cells: Record<string, Record<string, number>> = {};
    const cells2: Record<string, Record<string, number>> = {};
    for (const e of weekEntries) {
      (cells[e.schoolId] ??= {})[e.productId] = e.quantity;
      if (e.quantity2 !== null && e.quantity2 !== undefined) {
        (cells2[e.schoolId] ??= {})[e.productId] = e.quantity2;
      }
    }
    return NextResponse.json({
      week: { id: week.id, label: `Semana ${week.startDate.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" })}`, status: week.status },
      products: productInfo, schools, cells, cells2,
      ...(sinal ? { sinal: { n: sinal.n, s: sinal.s } } : {}),
    }, { headers: NO_STORE });
  }

  if (schoolId) {
    const mine = weekEntries.filter((e) => e.schoolId === schoolId);
    // v0.17 — quem digitou: createdBy guarda o ID (padrão do seed); nomes
    // resolvidos em UMA consulta — antes era 1 findUnique por item (N+1) e o
    // app gravava NOME, então a busca por ID exibia "?" (o bug provado)
    const who = await resolveUserNames(mine.map((e) => e.createdBy));
    const entries: Record<string, { quantity: number; createdBy: string }> = {};
    for (const e of mine) {
      entries[e.productId] = { quantity: e.quantity, createdBy: who.get(e.createdBy) ?? e.createdBy };
    }
    const school = await db.school.findUnique({ where: { id: schoolId } });
    return NextResponse.json({
      week: { id: week.id, label: `Semana ${week.startDate.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" })}`, status: week.status },
      school, products: productInfo, entries,
    }, { headers: NO_STORE });
  }

  return NextResponse.json({ products: productInfo, total: weekEntries.length }, { headers: NO_STORE });
}

// POST — 1ª digitação (upsert de UM item) | check (2ª digitação cega) | resolve
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  // D12 (v0.59): corpo que não é objeto (null, lista, texto) responde 400 em
  // vez de derrubar a rota com TypeError ao ler body.action
  const body = (await leCorpo(req)) as {
    action?: string; weekId?: string; schoolId?: string; productId?: string;
    quantity?: number; values?: Record<string, number>; fixes?: { productId: string; final: number }[];
  } | null;
  if (!body) return corpoRuim();

  // ── 2ª digitação cega: entrega de UMA escola inteira ────────────────────────
  if (body.action === "check" && body.weekId && body.schoolId && body.values) {
    // locais com tipo fechado (string) — o narrowing do guard não atravessa
    // os callbacks da transação
    const wkId = body.weekId;
    const scId = body.schoolId;
    const week = await db.week.findUnique({ where: { id: wkId } });
    if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    if (week.status !== "ABERTA") {
      return NextResponse.json({ error: "Semana fechada — a conferência cega só acontece com a semana aberta" }, { status: 409 });
    }
    const school = await db.school.findUnique({ where: { id: scId } });
    if (!school) return NextResponse.json({ error: "Escola inexistente" }, { status: 404 });

    const typed = Object.entries(body.values).filter(([, v]) => Number.isFinite(v) && v > 0) as [string, number][];
    const typedIds = new Set(typed.map(([pid]) => pid));

    // v0.6.15 — as linhas da escola passam a ser lidas DENTRO da transação,
    // depois da trava da semana. Antes eram lidas antes dela: alguém editava a
    // 1ª digitação da escola enquanto a conferência estava sendo montada e a
    // conferência era gravada e conferida contra valores velhos — o item saía
    // "confere" sem conferir com o que estava na grade — ou o update mirava
    // numa linha que a outra pessoa já tinha apagado (erro 500). Com a semana
    // travada, o que é lido aqui é exatamente o estado em que se grava.
    let lidas: { id: string; productId: string; quantity: number }[] = [];
    let meta: { id: string; name: string; unit: string }[] = [];
    const now = new Date();
    try {
      await db.$transaction(async (tx) => {
        await reserveOpenWeek(tx, wkId, week.note);
        lidas = await tx.weekEntry.findMany({ where: { weekId: wkId, schoolId: scId }, select: { id: true, productId: true, quantity: true } });
        // meta de TODOS os produtos envolvidos (digitados + linhas existentes)
        const allIds = [...new Set([...typedIds, ...lidas.map((r) => r.productId)])];
        meta = allIds.length
          ? await tx.product.findMany({ where: { id: { in: allIds } }, select: { id: true, name: true, unit: true } })
          : [];
        if (typed.length > 0 && meta.length < allIds.length) throw new ProdutoInexistenteError();

        const byProduct = new Map(lidas.map((r) => [r.productId, r]));
        if (typed.length > 0) {
          const toCreate = typed.filter(([pid]) => !byProduct.has(pid));
          const toUpdate = typed.filter(([pid]) => byProduct.has(pid));
          // itens da 1ª digitação que ficaram de fora da 2ª → volta a "não conferido"
          const fora = lidas.filter((r) => !typedIds.has(r.productId));
          const resetIds = fora.filter((r) => r.quantity > 0).map((r) => r.id);
          const deleteIds = fora.filter((r) => r.quantity === 0).map((r) => r.id);

          // v0.17 — a conferência inteira em UMA transação: criações em 1 lote,
          // resets/limpezas em massa e updates juntos — ou tudo muda, ou nada muda
          // (antes cada gravação era um comando isolado; uma queda no meio deixava
          // a conferência PELA METADE). v0.43: reserva a semana dentro dela.
          if (toCreate.length > 0) {
            await tx.weekEntry.createMany({
              data: toCreate.map(([pid, v]) => ({
                weekId: wkId, schoolId: scId, productId: pid,
                quantity: 0, quantity2: v, checkedBy: me.id, checkedAt: now, createdBy: me.id,
              })),
            });
          }
          for (const [pid, v] of toUpdate) {
            await tx.weekEntry.update({ where: { id: byProduct.get(pid)!.id }, data: { quantity2: v, checkedBy: me.id, checkedAt: now } });
          }
          if (resetIds.length > 0) {
            await tx.weekEntry.updateMany({ where: { id: { in: resetIds } }, data: { quantity2: null, checkedBy: null, checkedAt: null } });
          }
          if (deleteIds.length > 0) {
            await tx.weekEntry.deleteMany({ where: { id: { in: deleteIds } } });
          }
          return;
        }

        // nada digitado (v0.6.1): zera a conferência da escola, mas NUNCA devolve
        // "tudo certo" — todo item da 1ª digitação volta como "não digitado na 2ª",
        // senão a tela mostra "Tudo confere" para uma conferência que não houve
        const resetIdsVazio = lidas.filter((r) => r.quantity > 0).map((r) => r.id);
        const deleteIdsVazio = lidas.filter((r) => r.quantity === 0).map((r) => r.id);
        if (resetIdsVazio.length > 0) {
          await tx.weekEntry.updateMany({ where: { id: { in: resetIdsVazio } }, data: { quantity2: null, checkedBy: null, checkedAt: null } });
        }
        if (deleteIdsVazio.length > 0) {
          await tx.weekEntry.deleteMany({ where: { id: { in: deleteIdsVazio } } });
        }
      }, { timeout: 30000, maxWait: 15000 });
    } catch (e) {
      if (e instanceof WeekClosedError) {
        return NextResponse.json({ error: "Semana fechada — a conferência cega só acontece com a semana aberta" }, { status: 409 });
      }
      if (e instanceof ProdutoInexistenteError) return NextResponse.json({ error: "Produto inexistente na conferência" }, { status: 422 });
      // v0.53 — duplo-clique no "Concluir" disparava 2 conferências
      // idênticas: a 2ª colidia na unique (weekId, schoolId, productId) do
      // createMany e explodia num 500 genérico. Dados íntegros (a 1ª
      // commitou), então o certo é 409 com recarregar — não assustar com 500.
      if ((e as { code?: string })?.code === "P2002") {
        return NextResponse.json(
          { error: "Conferência já registrada nesta escola — recarregando os dados dela" },
          { status: 409 },
        );
      }
      throw e;
    }

    // resultado por item (pelas linhas lidas dentro da transação — sem reler o banco)
    const metaById = new Map(meta.map((p) => [p.id, p]));
    const prodName = (pid: string) => metaById.get(pid)?.name ?? "—";
    const prodUnit = (pid: string) => metaById.get(pid)?.unit ?? "";
    const q1De = (pid: string) => lidas.find((r) => r.productId === pid)?.quantity ?? 0; // digitado só na 2ª → q1 = 0
    const conferidos: { productId: string; name: string }[] = [];
    const divergentes: { productId: string; name: string; unit: string; q1: number; q2: number }[] = [];
    for (const [pid, v] of typed) {
      const q1 = q1De(pid);
      if (Math.abs(q1 - v) < 0.001) {
        conferidos.push({ productId: pid, name: prodName(pid) });
      } else {
        divergentes.push({ productId: pid, name: prodName(pid), unit: prodUnit(pid), q1, q2: v });
      }
    }
    const faltaram: { productId: string; name: string; unit: string; q1: number }[] = lidas
      .filter((r) => !typedIds.has(r.productId) && r.quantity > 0)
      .map((r) => ({ productId: r.productId, name: prodName(r.productId), unit: prodUnit(r.productId), q1: r.quantity }));

    await sign({
      userId: me.id, userName: me.name, action: "CONFERIR", entity: "lancamento",
      entityId: `${wkId}:${scId}`,
      detail: {
        escola: school.name, conferidos: conferidos.length, divergentes: divergentes.length, faltaram: faltaram.length,
        ...(typed.length === 0 ? { vazio: true } : {}),
      },
    });
    return NextResponse.json({ ok: true, conferidos: conferidos.length, divergentes, faltaram });
  }

  // ── resolução das divergências: valor final por item ────────────────────────
  if (body.action === "resolve" && body.weekId && body.schoolId && body.fixes) {
    const week = await db.week.findUnique({ where: { id: body.weekId } });
    if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    if (week.status !== "ABERTA") {
      return NextResponse.json({ error: "Semana fechada — reabra para corrigir (ou use lançamento extra)" }, { status: 409 });
    }
    const school = await db.school.findUnique({ where: { id: body.schoolId } });
    if (!school) return NextResponse.json({ error: "Escola inexistente" }, { status: 404 });

    const now = new Date();
    const validFixes = body.fixes
      .map((f) => ({ productId: String(f.productId), final: Number(f.final) }))
      .filter((f) => Number.isFinite(f.final) && f.final >= 0);
    const wkId2 = body.weekId;   // narrowing p/ o callback da transação
    const scId2 = body.schoolId;
    let applied = 0;
    let removed = 0;
    try {
      await db.$transaction(async (tx) => {
        await reserveOpenWeek(tx, wkId2, week.note);
        // v0.6.15 — linhas relidas AQUI dentro (antes: fora da transação). Se a
        // outra pessoa apagou o item nesse intervalo, o update mirava num id
        // que não existe mais (erro 500); agora o item sumido é pulado e a
        // contagem devolvida é a do que foi aplicado de verdade.
        const fixRows = validFixes.length
          ? await tx.weekEntry.findMany({
              where: { weekId: wkId2, schoolId: scId2, productId: { in: validFixes.map((f) => f.productId) } },
            })
          : [];
        const fixByProduct = new Map(fixRows.map((r) => [r.productId, r]));
        const delIds: string[] = [];
        const updFixes: { id: string; final: number }[] = [];
        for (const f of validFixes) {
          const row = fixByProduct.get(f.productId);
          if (!row) continue;
          if (f.final === 0) delIds.push(row.id);
          else updFixes.push({ id: row.id, final: f.final });
        }
        if (delIds.length > 0) {
          await tx.weekEntry.deleteMany({ where: { id: { in: delIds } } });
        }
        for (const u of updFixes) {
          await tx.weekEntry.update({
            where: { id: u.id },
            data: { quantity: u.final, quantity2: u.final, updatedBy: me.id, checkedBy: me.id, checkedAt: now },
          });
        }
        applied = updFixes.length;
        removed = delIds.length;
      }, { timeout: 30000, maxWait: 15000 });
    } catch (e) {
      if (e instanceof WeekClosedError) {
        return NextResponse.json({ error: "Semana fechada — reabra para corrigir (ou use lançamento extra)" }, { status: 409 });
      }
      throw e;
    }
    await sign({
      userId: me.id, userName: me.name, action: "RESOLVER_CONFERENCIA", entity: "lancamento",
      entityId: `${wkId2}:${scId2}`,
      detail: { escola: school.name, aplicados: applied, removidos: removed },
    });
    return NextResponse.json({ ok: true, applied, removed });
  }

  // ── 1ª digitação: upsert de UM item (auto-save ao sair do campo) ───────────
  if (!body?.weekId || !body?.schoolId || !body?.productId) {
    return NextResponse.json({ error: "weekId, schoolId e productId obrigatórios" }, { status: 400 });
  }
  const week = await db.week.findUnique({ where: { id: body.weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
  if (week.status !== "ABERTA") {
    return NextResponse.json({ error: "Semana fechada — reabra para editar (ou use lançamento extra)" }, { status: 409 });
  }
  const q = Number(body.quantity);
  if (!Number.isFinite(q) || q < 0) return NextResponse.json({ error: "Quantidade inválida" }, { status: 422 });

  // v0.54 — FK validada ANTES da transação: productId inexistente (produto
  // apagado com a grade aberta, ou requisição fora da UI) estourava P2003
  // cru no create → 500. O mesmo para a escola, que só era checada nas
  // ações check/resolve — o upsert da 1ª digitação confiou na FK até aqui.
  const [prodExists, schoolExists] = await Promise.all([
    db.product.findUnique({ where: { id: body.productId }, select: { id: true } }),
    db.school.findUnique({ where: { id: body.schoolId }, select: { id: true } }),
  ]);
  if (!prodExists) return NextResponse.json({ error: "Produto inexistente — recarregue a grade" }, { status: 422 });
  if (!schoolExists) return NextResponse.json({ error: "Escola inexistente — recarregue a grade" }, { status: 422 });

  // v0.43 — apagar/editar/criar numa transação só, com a semana RESERVADA
  // dentro dela (antes: cada escrita solta, status conferido lá em cima —
  // o fechamento no meio entrava numa semana FECHADA sem ninguém ver)
  const wkId1 = body.weekId;   // narrowing p/ o callback da transação
  const scId1 = body.schoolId;
  const pdId1 = body.productId;
  let firstLaunch = false;
  try {
    await db.$transaction(async (tx) => {
      await reserveOpenWeek(tx, wkId1, week.note);
      if (q === 0) {
        await tx.weekEntry.deleteMany({ where: { weekId: wkId1, schoolId: scId1, productId: pdId1 } });
        return;
      }
      const existing = await tx.weekEntry.findUnique({
        where: { weekId_schoolId_productId: { weekId: wkId1, schoolId: scId1, productId: pdId1 } },
      });
      if (existing) {
        // editar a 1ª digitação invalida a conferência daquele item
        await tx.weekEntry.update({
          where: { id: existing.id },
          data: {
            quantity: q, updatedBy: me.id,
            ...(existing.quantity !== q ? { quantity2: null, checkedBy: null, checkedAt: null } : {}),
          },
        });
      } else {
        // v0.50 — a 1ª digitação não deixava rastro na auditoria (conferência
        // e resolução tinham). Marca o INÍCIO do lançamento da escola na
        // semana: UMA linha por escola/semana — não por tecla (o auto-save é
        // por item e encheria a auditoria).
        firstLaunch = (await tx.weekEntry.count({
          where: { weekId: wkId1, schoolId: scId1, quantity: { gt: 0 } },
        })) === 0;
        await tx.weekEntry.create({
          data: { weekId: wkId1, schoolId: scId1, productId: pdId1, quantity: q, createdBy: me.id },
        });
      }
    }, { timeout: 30000, maxWait: 15000 });
  } catch (e) {
    if (e instanceof WeekClosedError) {
      return NextResponse.json({ error: "Semana fechada — reabra para editar (ou use lançamento extra)" }, { status: 409 });
    }
    throw e;
  }
  if (firstLaunch) {
    const school = await db.school.findUnique({ where: { id: scId1 }, select: { name: true } });
    await sign({
      userId: me.id, userName: me.name, action: "LANÇAR", entity: "lancamento",
      entityId: `${wkId1}:${scId1}`,
      detail: { escola: school?.name ?? scId1, semana: fmtBR(week.startDate), inicio: true },
    });
  }
  if (q === 0) return NextResponse.json({ ok: true, deleted: true });
  return NextResponse.json({ ok: true, quantity: q });
}
