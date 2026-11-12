import { db } from "./db";
import { fmtBR } from "./calendar";
import type { Prisma } from "@prisma/client";

// ─────────────────────────────────────────────────────────────────────────────
// LRV Alimenta — Estoque CD: 4 camadas por evento (anti-saldo-fantasma)
//
//   físico       = INVENTARIO + ENTRADA + DEVOLUCAO − PERDA − BAIXA − DESPACHO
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

const POS_PHYS = new Set(["INVENTARIO", "ENTRADA", "DEVOLUCAO"]);
const NEG_PHYS = new Set(["PERDA", "BAIXA", "DESPACHO"]);

export async function stockLayers(productIds?: string[]): Promise<Map<string, StockLayer>> {
  const movs = await db.stockMovement.findMany(
    productIds?.length
      ? { where: { productId: { in: productIds } } }
      : undefined
  );
  const map = new Map<string, StockLayer>();
  for (const m of movs) {
    let l = map.get(m.productId);
    if (!l) { l = { productId: m.productId, physical: 0, committed: 0, available: 0 }; map.set(m.productId, l); }
    if (POS_PHYS.has(m.type)) l.physical += m.quantity;
    else if (NEG_PHYS.has(m.type)) l.physical -= m.quantity;
    else if (m.type === "RESERVA") l.committed += m.quantity;
    else if (m.type === "RESERVA_RELEASE") l.committed -= m.quantity;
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
  itens: number;
  weekId?: string;
  schoolId?: string;
  number?: number;
}

export async function confirmGuideStock(guideId: string, userId: string): Promise<ConfirmGuideResult> {
  return db.$transaction(async (tx) => {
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
