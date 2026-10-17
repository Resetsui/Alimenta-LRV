import { db } from "./db";
import { fmtBR } from "./calendar";

// ─────────────────────────────────────────────────────────────────────────────
// LRV Alimenta — Estoque CD: 4 camadas por evento (anti-saldo-fantasma)
//
//   físico       = INVENTARIO + ENTRADA + DEVOLUCAO − PERDA − BAIXA − DESPACHO
//   comprometido = RESERVA − RESERVA_RELEASE   (reserva nasce no fechamento da
//                  semana; release acontece na confirmação do despacho físico)
//   aDespachar   = comprometido (painel "o que o CD deve essa semana")
//   disponível   = físico − comprometido  (o ÚNICO que a nutri vê ao lançar)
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
export async function reserveWeek(weekId: string, userId: string): Promise<number> {
  const entries = await db.weekEntry.findMany({
    where: { weekId, product: { isStockable: true } },
  });
  let n = 0;
  for (const e of entries) {
    await db.stockMovement.create({
      data: { productId: e.productId, type: "RESERVA", quantity: e.quantity, weekId, schoolId: e.schoolId, createdBy: userId },
    });
    n++;
  }
  return n;
}

// Reabertura de semana fechada (ainda sem despacho físico): devolve a reserva
export async function releaseWeekReservations(weekId: string, userId: string): Promise<number> {
  const entries = await db.weekEntry.findMany({
    where: { weekId, product: { isStockable: true } },
  });
  let n = 0;
  for (const e of entries) {
    await db.stockMovement.create({
      data: { productId: e.productId, type: "RESERVA_RELEASE", quantity: e.quantity, weekId, schoolId: e.schoolId, createdBy: userId, note: "Reabertura" },
    });
    n++;
  }
  return n;
}

// ─── Confirmação de despacho físico (guia por escola) ────────────────────────
// RESERVA_RELEASE (a reserva vira realidade) + DESPACHO (baixa o físico)
export async function confirmGuideStock(guideId: string, userId: string): Promise<void> {
  const guide = await db.dispatchGuide.findUnique({ where: { id: guideId }, include: { items: true } });
  if (!guide) throw new Error("Guia inexistente");
  for (const it of guide.items) {
    await db.stockMovement.create({
      data: { productId: it.productId, type: "RESERVA_RELEASE", quantity: it.quantity, weekId: guide.weekId, schoolId: guide.schoolId, createdBy: userId },
    });
    await db.stockMovement.create({
      data: { productId: it.productId, type: "DESPACHO", quantity: it.quantity, weekId: guide.weekId, schoolId: guide.schoolId, createdBy: userId, note: `Guia ${guide.number} · ${fmtBR(guide.generatedAt)}` },
    });
  }
}

// Guia suplementar pós-despacho: baixa direto do físico (sem reserva — a semana
// já consumiu a dela). Nunca toca no que já saiu.
export async function supplementStock(weekId: string, schoolId: string, items: { productId: string; quantity: number }[], userId: string, reason: string): Promise<void> {
  for (const it of items) {
    await db.stockMovement.create({
      data: { productId: it.productId, type: "DESPACHO", quantity: it.quantity, weekId, schoolId, createdBy: userId, note: `Suplemento: ${reason}` },
    });
  }
}
