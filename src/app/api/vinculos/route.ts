import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { norm } from "@/lib/slug";

// /api/vinculos — v0.66: AUDITORIA AO VIVO dos vínculos produto × contrato.
//
// A pergunta do gestor depois das primeiras semanas de operação: "como eu sei
// que a Abobrinha é o item do contrato se eu já renomeei e troquei a
// categoria?" — e "o gás do meu estoque e o gás do contrato estão os dois
// ativos, qual dos dois vale?". Esta rota responde em uma tela:
//
//   · links       — todo vínculo ativo com o nome cru que CASA no contratos
//                   (o DE_PARA), o fornecedor, o saldo (un/R$/teto) e SE o
//                   saldo veio da última sincronização ou está congelado
//                   (item que não apareceu na última corrida = planilha
//                   antiga/contrato encerrado — o espelho dele parou de se
//                   atualizar).
//   · semVinculo  — produtos ativos SEM licitação ativa. Perecível aqui é
//                   risco: se for pedido, a bandeja sai com o nome do produto
//                   e pode não casar lá (SEM_EMPENHO bloqueia a confirmação).
//                   Estocável CD sem vínculo é NORMAL (compra/estoque próprio,
//                   nunca sai na bandeja; o saldo válido dele é o físico).
//   · duplicatas  — pares de produtos ATIVOS que parecem o mesmo item: mesmo
//                   nome normalizado, um nome contém o outro (≥8 letras) ou
//                   compartilham um identificador ÚNICO com número ("p45",
//                   "800g" — token que só esses dois produtos têm). É a lista
//                   "mantenha o casado com o contrato, lixeire o outro".
//
// A noção de "mesmo nome" é a MESMA função norm() da lib/slug — a que o
// sync-saldos usa para casar. Sem isso a tela apontaria duplicata que o sync
// considera distinta (ou vice-versa).
//
// O estado "foraSync" lê o relatório da última sincronização (Setting
// saldoSync.semSaldoNoContratos — o mesmo levantamento que a sync já faz).
// Nada aqui escreve no banco: correção é pelo cadastro (renomear/lápis,
// DE_PARA no Fornecedores, lixeira) + nova sincronização.
//
// ROTAS:
//   GET  — { lastSync, stats, links, semVinculo, duplicatas, duplicatasOk }
//          (Adm ou Nutrição). v0.6.7: duplicatas = pares pendentes de olho;
//          duplicatasOk = pares que o gestor JÁ conferiu ("está correto, não
//          é duplicata" — o caso Coxa e sobrecoxa vs Coxa e sobrecoxa S/ osso,
//          dois itens de verdade do mesmo contrato) e ficam escondidos até ele
//          reabrir. Guarda: Setting "dupOk", chaves "idMenor|idMaior".
//   POST — { acao: "confirmarPar" | "reabrirPar", a, b } — registra a opinião
//          do gestor (com auditoria); nenhum vínculo muda.
//   v0.6.7 — estocável CD com vínculo é INDEVIDO (pedido lá / estoque físico
//          aqui): flag própria + contagem em stats; a sync da mesma versão
//          parou de casar estocável — os vínculos que já existiam ficam
//          nesta lista para desligar.
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutrição" }, { status: 403, headers: NO_STORE });

  const agora = new Date();
  const [produtos, licits, semanas, syncRow, dupOkRow] = await Promise.all([
    db.product.findMany({ where: { active: true }, select: { id: true, name: true, unit: true, category: true, isStockable: true } }),
    db.licitation.findMany({
      where: { active: true, product: { active: true } },
      include: {
        supplier: { select: { id: true, name: true, isAF: true } },
        product: { select: { id: true, name: true, unit: true, category: true, isStockable: true } },
      },
    }),
    // "em uso" = apareceu em pedido de fornecedor nas últimas 8 semanas já
    // vividas (o calendário traz semanas futuras pré-criadas — filtrar)
    db.week.findMany({ where: { startDate: { lte: agora } }, orderBy: { startDate: "desc" }, take: 8, select: { id: true } }),
    db.setting.findUnique({ where: { key: "saldoSync" } }),
    // v0.6.7 — pares que o gestor confirmou como "está correto"
    db.setting.findUnique({ where: { key: "dupOk" } }),
  ]);
  const weekIds = semanas.map((w) => w.id);
  const emUsoIds = new Set(
    weekIds.length === 0
      ? []
      : (await db.supplierOrderItem.findMany({
          where: { order: { weekId: { in: weekIds } } },
          select: { productId: true },
          distinct: ["productId"],
        })).map((i) => i.productId),
  );

  // relatório da última sincronização → mapa "produto|fornecedor" que NÃO veio
  // do contratos na última corrida (saldo congelado)
  let lastSync: Record<string, unknown> | null = null;
  if (syncRow) {
    try { lastSync = JSON.parse(syncRow.value); } catch { /* valor corrompido — segue sem selo */ }
  }
  const foraDoContratos = new Set<string>();
  for (const e of ((lastSync?.semSaldoNoContratos as string[] | undefined) ?? [])) {
    const [prod, forn] = String(e).split(" — ");
    if (prod && forn) foraDoContratos.add(`${norm(prod)}|${norm(forn)}`);
  }

  const n2 = (v: unknown) => (typeof v === "number" ? v : Number(v)) || 0;
  const links = licits
    .map((l) => ({
      licitId: l.id,
      productId: l.productId,
      productName: l.product.name,
      unit: l.product.unit,
      category: l.product.category,
      isStockable: l.product.isStockable,
      supplierId: l.supplierId,
      supplierName: l.supplier.name,
      isAF: l.supplier.isAF,
      licitName: l.licitName, // null = casa pelo nome do produto (renomear quebra)
      balance: n2(l.balance),
      balanceMoney: l.balanceMoney == null ? null : Number(l.balanceMoney),
      balanceTotal: l.balanceTotal, // teto licitado
      price: Number(l.price),
      emUso: emUsoIds.has(l.productId),
      foraSync: foraDoContratos.has(`${norm(l.product.name)}|${norm(l.supplier.name)}`),
    }))
    .sort((a, b) =>
      a.productName.localeCompare(b.productName, "pt-BR") || a.supplierName.localeCompare(b.supplierName, "pt-BR"));

  const linkedIds = new Set(links.map((l) => l.productId));
  const semVinculo = produtos
    .filter((p) => !linkedIds.has(p.id))
    .map((p) => ({
      productId: p.id,
      productName: p.name,
      unit: p.unit,
      category: p.category,
      isStockable: p.isStockable,
      emUso: emUsoIds.has(p.id),
    }))
    // risco primeiro: perecível em uso > perecível > estocável (normal)
    .sort((a, b) =>
      Number(a.isStockable) - Number(b.isStockable) ||
      Number(b.emUso) - Number(a.emUso) ||
      a.productName.localeCompare(b.productName, "pt-BR"));

  // ── duplicatas prováveis entre produtos ativos ────────────────────────────
  // token "identificador" = pedaço do nome com número que NÃO é tamanho de
  // embalagem ("p45", "13", "50%" — código real do item; "500g", "1,7kg" são
  // coincidência de pacote e NÃO contam). Só interessa o token ÚNICO:
  // compartilhado por EXATAMENTE 2 produtos ativos.
  const ehTamanho = (t: string) => /^\d+[,.]?\d*(g|kg|ml|l|gr|grs|un|dz|cx|pct)$/.test(t);
  const tokenForte = (t: string) =>
    t.length >= 2 && /\d/.test(t) && (t.endsWith("%") || (/[a-z]/.test(t) && !ehTamanho(t)));
  const tokens = new Map<string, number>();
  for (const p of produtos) {
    for (const t of norm(p.name).split(" ")) {
      if (tokenForte(t)) tokens.set(t, (tokens.get(t) ?? 0) + 1);
    }
  }
  const digitTokens = (name: string) => norm(name).split(" ").filter(tokenForte);
  const mini = (p: (typeof produtos)[number]) => ({
    id: p.id, name: p.name, unit: p.unit, category: p.category, isStockable: p.isStockable,
    contrato: links.find((l) => l.productId === p.id)?.supplierName ?? null,
  });
  const duplicatas: { a: ReturnType<typeof mini>; b: ReturnType<typeof mini>; motivo: string }[] = [];
  for (let i = 0; i < produtos.length; i++) {
    for (let j = i + 1; j < produtos.length; j++) {
      const a = produtos[i], b = produtos[j];
      const na = norm(a.name), nb = norm(b.name);
      if (!na || !nb) continue;
      let motivo: string | null = null;
      if (na === nb) motivo = "mesmo nome normalizado";
      else if (na.length >= 8 && nb.length >= 8 && (na.includes(nb) || nb.includes(na)))
        motivo = "um nome contém o outro";
      else {
        const ta = new Set(digitTokens(a.name));
        const shared = digitTokens(b.name).find((t) => ta.has(t) && tokens.get(t) === 2);
        if (shared) motivo = `compartilham o identificador único "${shared}"`;
      }
      if (motivo) duplicatas.push({ a: mini(a), b: mini(b), motivo });
    }
  }
  duplicatas.sort((x, y) =>
    Number(!x.a.contrato) - Number(!y.a.contrato) ||
    Number(!x.b.contrato) - Number(!y.b.contrato) ||
    x.a.name.localeCompare(y.a.name, "pt-BR"));

  const deParaVazio = links.filter((l) => !l.licitName).length;
  const saldo0 = links.filter((l) => l.balance <= 0.001).length;
  const foraSync = links.filter((l) => l.foraSync).length;
  const semVinculoPerecEmUso = semVinculo.filter((s) => !s.isStockable && s.emUso).length;
  // v0.6.7 — estocável CD com vínculo ativo: indevido por regra (pedido do
  // sistema da merenda ≠ estoque físico do CD) — linha marcada p/ desligar
  const estocaveisVinculados = links.filter((l) => l.isStockable).length;

  // v0.6.7 — separa os pares confirmados dos pendentes (valor corrompido da
  // Setting = lista vazia; a próxima confirmação regrava certinho)
  const chavePar = (x: string, y: string) => [x, y].sort().join("|");
  let dupOk: string[] = [];
  if (dupOkRow) {
    try {
      const v: unknown = JSON.parse(dupOkRow.value);
      if (Array.isArray(v)) dupOk = v.filter((x): x is string => typeof x === "string");
    } catch { /* regrava na próxima confirmação */ }
  }
  const confirmados = new Set(dupOk);
  const duplicatasPend = duplicatas.filter((d) => !confirmados.has(chavePar(d.a.id, d.b.id)));
  const duplicatasOk = duplicatas.filter((d) => confirmados.has(chavePar(d.a.id, d.b.id)));

  return NextResponse.json({
    lastSync: lastSync && lastSync.at
      ? { at: lastSync.at, via: lastSync.via, atualizados: lastSync.atualizados, itensCriados: lastSync.itensCriados }
      : null,
    stats: {
      produtos: produtos.length,
      casados: links.length,
      deParaVazio, saldo0, foraSync, estocaveisVinculados,
      semVinculo: semVinculo.length,
      semVinculoPerecEmUso,
      duplicatas: duplicatasPend.length,
      duplicatasOk: duplicatasOk.length,
    },
    links, semVinculo,
    duplicatas: duplicatasPend,
    duplicatasOk,
  }, { headers: NO_STORE });
}

// POST /api/vinculos — v0.6.7: confirma/reabre um par da lista de duplicatas.
// É a OPINIÃO do gestor registrada em auditoria — nenhum vínculo ou produto
// muda; o par só sai (ou volta) para a lista pendente da tela.
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutrição" }, { status: 403, headers: NO_STORE });
  const b = (await req.json().catch(() => null)) as { acao?: unknown; a?: unknown; b?: unknown } | null;
  if (!b || (b.acao !== "confirmarPar" && b.acao !== "reabrirPar")) {
    return NextResponse.json({ error: "ação inválida" }, { status: 422, headers: NO_STORE });
  }
  if (typeof b.a !== "string" || typeof b.b !== "string" || !b.a || !b.b || b.a === b.b) {
    return NextResponse.json({ error: "par inválido" }, { status: 422, headers: NO_STORE });
  }
  // os dois lados têm que ser produtos de verdade (podem estar inativos — o
  // par pode ter mudado de estado entre carregar a tela e clicar)
  const n = await db.product.count({ where: { id: { in: [b.a, b.b] } } });
  if (n !== 2) return NextResponse.json({ error: "Produto do par não encontrado" }, { status: 404, headers: NO_STORE });
  const key = [b.a, b.b].sort().join("|");
  const row = await db.setting.findUnique({ where: { key: "dupOk" } });
  let arr: string[] = [];
  if (row) {
    try {
      const v: unknown = JSON.parse(row.value);
      if (Array.isArray(v)) arr = v.filter((x): x is string => typeof x === "string");
    } catch { /* regrava */ }
  }
  const next = b.acao === "confirmarPar" ? [...new Set([...arr, key])] : arr.filter((x) => x !== key);
  await db.setting.upsert({
    where: { key: "dupOk" },
    update: { value: JSON.stringify(next) },
    create: { key: "dupOk", value: JSON.stringify(next) },
  });
  await sign({
    userId: me.id, userName: me.name,
    action: b.acao === "confirmarPar" ? "CONFIRMAR_DUPLICATA" : "REABRIR_DUPLICATA",
    entity: "produto", entityId: key, detail: { par: key, acao: b.acao },
  });
  return NextResponse.json({ ok: true, dupOk: next }, { headers: NO_STORE });
}
