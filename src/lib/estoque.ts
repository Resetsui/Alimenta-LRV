import { db, lockWeek } from "./db";
import { fmtBR } from "./calendar";
import { Prisma } from "@prisma/client";

// ─────────────────────────────────────────────────────────────────────────────
// LRV Alimenta — Estoque CD: 4 camadas por evento (anti-saldo-fantasma)
//
//   físico       = INVENTARIO + ENTRADA + DEVOLUCAO + AJUSTE_POS
//                  − PERDA − BAIXA − DESPACHO − AJUSTE_NEG
//   comprometido = RESERVA − RESERVA_RELEASE   (reserva nasce no fechamento da
//                  semana; release acontece na confirmação do despacho físico)
//   aDespachar   = comprometido (painel "o que o CD deve essa semana")
//   disponível   = físico − comprometido  (o ÚNICO que a nutri vê ao lançar)
//
// v0.16 — todas as gravações em lote passam a ser ATÔMICAS: um único INSERT
// (createMany) para a semana/guia inteira, dentro de uma transação. Antes cada
// item era um INSERT separado — numa semana cheia (26 escolas × estocáveis),
// qualquer queda no meio deixava a reserva/baixa PELA METADE. Agora ou entra
// tudo, ou não entra nada.
// ─────────────────────────────────────────────────────────────────────────────

export interface StockLayer {
  productId: string;
  physical: number;
  committed: number;
  available: number;
}

const POS_PHYS = new Set(["INVENTARIO", "ENTRADA", "DEVOLUCAO", "AJUSTE_POS"]);
const NEG_PHYS = new Set(["PERDA", "BAIXA", "DESPACHO", "AJUSTE_NEG"]);

// v0.56 — diferença que conta como divergência de contagem (meio centésimo:
// quantidades têm 2 casas — mesma régua de parseQty/fmtQty)
export const DIFF_EPS = 0.005;
export const round2 = (n: number): number => Math.round(n * 100) / 100;

// v0.56 — trava por PRODUTO para as correções do físico (contagem e ajuste
// manual): dois ajustes no mesmo item não intercalam leitura do saldo e gravação
export const lockStock = (tx: Prisma.TransactionClient, productId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"estoque:" + productId})::bigint)`;

// v0.56 — movimento de AJUSTE que aplica `delta` no físico. O chamador já
// travou o produto (lockStock) e leu as camadas pelo MESMO tx. Diferença zero
// (depois de arredondar para 2 casas) não gera movimento — não há o que corrigir.
export async function applyPhysicalDelta(
  tx: Prisma.TransactionClient,
  p: { productId: string; delta: number; note: string; userId: string; countId?: string },
): Promise<{ id: string; type: "AJUSTE_POS" | "AJUSTE_NEG"; quantity: number } | null> {
  const q = round2(p.delta);
  if (Math.abs(q) < DIFF_EPS) return null;
  const type = q > 0 ? "AJUSTE_POS" : "AJUSTE_NEG";
  const mov = await tx.stockMovement.create({
    data: { productId: p.productId, type, quantity: Math.abs(q), note: p.note, createdBy: p.userId, countId: p.countId },
    select: { id: true },
  });
  return { id: mov.id, type, quantity: Math.abs(q) };
}

export async function stockLayers(
  productIds?: string[],
  // v0.49 — client opcional: dentro de uma transação (fechamento), as
  // leituras do motor de saldo passam pelo MESMO tx (mesma snapshot, mesmo
  // lock) — default continua o client global.
  client: Prisma.TransactionClient = db,
): Promise<Map<string, StockLayer>> {
  // v0.46 — agregação no SQL: a função carregava TODO o histórico de
  // movimentos em memória e somava linha a linha — o painel, o fechamento e
  // a tela de estoque pagavam essa conta a cada chamada, e a tabela só
  // cresce. GROUP BY produto × tipo devolve uma linha por par.
  // v0.48 — correção: as colunas do StockMovement são camelCase (padrão
  // Prisma, sem @map) — "productId", não product_id (500 em produção).
  const rows = await client.$queryRaw<{ product_id: string; type: string; total: Prisma.Decimal | number | null }[]>`
    SELECT "productId" AS product_id, type, SUM(quantity) AS total
    FROM "StockMovement"
    ${productIds?.length ? Prisma.sql`WHERE "productId" IN (${Prisma.join(productIds)})` : Prisma.empty}
    GROUP BY "productId", type
  `;
  const map = new Map<string, StockLayer>();
  for (const r of rows) {
    let l = map.get(r.product_id);
    if (!l) { l = { productId: r.product_id, physical: 0, committed: 0, available: 0 }; map.set(r.product_id, l); }
    const total = Number(r.total ?? 0);
    if (POS_PHYS.has(r.type)) l.physical += total;
    else if (NEG_PHYS.has(r.type)) l.physical -= total;
    else if (r.type === "RESERVA") l.committed += total;
    else if (r.type === "RESERVA_RELEASE") l.committed -= total;
  }
  for (const l of map.values()) l.available = l.physical - l.committed;
  return map;
}

export async function stockLayerOf(productId: string): Promise<StockLayer> {
  const m = await stockLayers([productId]);
  return m.get(productId) ?? { productId, physical: 0, committed: 0, available: 0 };
}

// ─── Fechamento da semana: RESERVA por escola × estocável ────────────────────
// v0.16 — recebe a transação do fechamento (que já travou a semana) e grava
// TODAS as reservas num único INSERT. Chamador: weeks route (close).
export async function reserveWeek(tx: Prisma.TransactionClient, weekId: string, userId: string): Promise<number> {
  const entries = await tx.weekEntry.findMany({
    where: { weekId, product: { isStockable: true } },
  });
  if (entries.length === 0) return 0;
  const r = await tx.stockMovement.createMany({
    data: entries.map((e) => ({
      productId: e.productId, type: "RESERVA", quantity: e.quantity,
      weekId, schoolId: e.schoolId, createdBy: userId,
    })),
  });
  return r.count;
}

// Reabertura de semana fechada (ainda sem despacho físico): devolve a reserva
// v0.16 — mesmo princípio: 1 INSERT para tudo, dentro da transação da reabertura.
export async function releaseWeekReservations(tx: Prisma.TransactionClient, weekId: string, userId: string): Promise<number> {
  const entries = await tx.weekEntry.findMany({
    where: { weekId, product: { isStockable: true } },
  });
  if (entries.length === 0) return 0;
  const r = await tx.stockMovement.createMany({
    data: entries.map((e) => ({
      productId: e.productId, type: "RESERVA_RELEASE", quantity: e.quantity,
      weekId, schoolId: e.schoolId, createdBy: userId, note: "Reabertura",
    })),
  });
  return r.count;
}

// ─── Confirmação de despacho físico (guia por escola) ────────────────────────
// RESERVA_RELEASE (a reserva vira realidade) + DESPACHO (baixa o físico)
// v0.16 — transação única com TRAVA atômica: o updateMany só marca a guia se
// confirmedAt ainda for nulo. Clique duplo ou 2 abas: quem chegar primeiro
// confirma, o outro recebe already=true (a rota devolve 409 "já confirmada").
// v0.44 — userId é o ID DO USUÁRIO (o nome é resolvido na leitura, na rota
// de guias): confirmedBy guarda sempre ID — antes a confirmação gravava nome
// e o suplemento gravava ID, metade do histórico não casava com a outra.
export interface ConfirmGuideResult {
  already: boolean;          // true = alguém confirmou antes (ou guia não existe)
  blocked?: string;          // v0.45 — confirmação recusada com motivo (semana reaberta etc.)
  itens: number;
  weekId?: string;
  schoolId?: string;
  number?: number;
}

// v0.45 — a baixa passou a validar o ESTADO DO CICLO dentro da transação:
// • a guia tem que ser da semana ENVIADA — semana reaberta (em reedição) não
//   aceita despacho: confirmar nela gravava RESERVA_RELEASE/DESPACHO com as
//   quantidades antigas e o comprometido ficava fantasma para sempre;
// • suplementar não passa por aqui (baixa na própria criação — confirmar de
//   novo seria baixa dupla);
// • trava advisory por semana (lockWeek) serializa com fechar/reabrir/distribuir:
//   reabrir e confirmar ao mesmo tempo não intercalam mais.
export async function confirmGuideStock(guideId: string, userId: string): Promise<ConfirmGuideResult> {
  return db.$transaction(async (tx) => {
    const probe = await tx.dispatchGuide.findUnique({ where: { id: guideId }, select: { weekId: true, isSupplement: true } });
    if (!probe) return { already: true, itens: 0 };
    await lockWeek(tx, probe.weekId);

    if (probe.isSupplement) return { already: true, itens: 0 }; // suplementar: baixa na criação

    const week = await tx.week.findUnique({ where: { id: probe.weekId }, select: { status: true } });
    if (!week) return { already: true, itens: 0 };
    if (week.status !== "ENVIADA") {
      return { already: false, blocked: "A semana não está enviada — confirme o despacho só depois de re-distribuir", itens: 0 };
    }

    const lock = await tx.dispatchGuide.updateMany({
      where: { id: guideId, confirmedAt: null },
      data: { confirmedAt: new Date(), confirmedBy: userId },
    });
    if (lock.count === 0) return { already: true, itens: 0 };

    const guide = await tx.dispatchGuide.findUnique({ where: { id: guideId }, include: { items: true } });
    if (!guide) return { already: true, itens: 0 }; // defesa (a trava passou)

    if (guide.items.length > 0) {
      await tx.stockMovement.createMany({
        data: guide.items.flatMap((it) => [
          {
            productId: it.productId, type: "RESERVA_RELEASE", quantity: it.quantity,
            weekId: guide.weekId, schoolId: guide.schoolId, createdBy: userId,
          },
          {
            productId: it.productId, type: "DESPACHO", quantity: it.quantity,
            weekId: guide.weekId, schoolId: guide.schoolId, createdBy: userId,
            note: `Guia ${guide.number} · ${fmtBR(guide.generatedAt)}`,
          },
        ]),
      });
    }
    return { already: false, itens: guide.items.length, weekId: guide.weekId, schoolId: guide.schoolId, number: guide.number };
  }, { timeout: 30000, maxWait: 15000 });
}
