import { normalizeSearch } from "@/lib/dashboard-pulse";

export type FuelTier = "idle" | "healthy" | "warning" | "critical";

export interface FuelGaugeState {
  ratio: number;
  fillPct: number;
  tier: FuelTier;
  remaining: number;
  excess: number;
}

/**
 * Calcula o estado do medidor de saldo ("fuel gauge") em tempo real:
 * - idle: nenhum pedido na linha (total <= 0)
 * - healthy: abaixo de 75% do saldo disponível
 * - warning: entre 75% e 100% do saldo (perto do limite)
 * - critical: ultrapassou o saldo (total > balance)
 */
export function computeFuelGauge(total: number, balance: number): FuelGaugeState {
  const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;
  const safeBalance = Number.isFinite(balance) ? balance : 0;

  if (safeTotal <= 0) {
    return {
      ratio: 0,
      fillPct: 0,
      tier: "idle",
      remaining: safeBalance,
      excess: 0,
    };
  }

  if (safeBalance <= 0) {
    return {
      ratio: Infinity,
      fillPct: 100,
      tier: "critical",
      remaining: 0,
      excess: safeTotal - Math.max(0, safeBalance),
    };
  }

  const ratio = safeTotal / safeBalance;
  const fillPct = Math.min(100, Math.round(ratio * 100));
  const excess = Math.max(0, safeTotal - safeBalance);
  const remaining = Math.max(0, safeBalance - safeTotal);

  let tier: FuelTier = "healthy";
  if (safeTotal > safeBalance) tier = "critical";
  else if (ratio >= 0.75) tier = "warning";

  return { ratio, fillPct, tier, remaining, excess };
}

export interface LancamentoProductLike {
  id: string;
  name: string;
  category: string;
  licitName: string | null;
  price: number;
  balance: number;
}

export interface GradeLiveSummary {
  filledCells: number;
  activeProducts: number;
  estimatedValue: number;
  overBalanceCount: number;
}

export function summarizeGradeLive<P extends LancamentoProductLike>(
  products: P[],
  schoolIds: string[],
  getLiveQty: (schoolId: string, productId: string) => number,
): GradeLiveSummary {
  let filledCells = 0;
  let activeProducts = 0;
  let estimatedValue = 0;
  let overBalanceCount = 0;

  for (const p of products) {
    let rowTotal = 0;
    for (const sid of schoolIds) {
      const q = getLiveQty(sid, p.id);
      if (q > 0) {
        filledCells++;
        rowTotal += q;
      }
    }
    if (rowTotal > 0) {
      activeProducts++;
      estimatedValue += rowTotal * (p.price > 0 ? p.price : 0);
      if (rowTotal > p.balance) overBalanceCount++;
    }
  }

  return {
    filledCells,
    activeProducts,
    estimatedValue: Math.round(estimatedValue * 100) / 100,
    overBalanceCount,
  };
}

export function filterLancamentoProducts<P extends LancamentoProductLike>(
  products: P[],
  opts: {
    search: string;
    category: string;
    onlyFilled: boolean;
    schoolIds: string[];
    getLiveQty: (schoolId: string, productId: string) => number;
  },
): P[] {
  const term = normalizeSearch(opts.search.trim());
  const hasTerm = term.length > 0;
  const filterCat = opts.category && opts.category !== "TODAS" ? opts.category : null;

  return products.filter((p) => {
    if (filterCat && p.category !== filterCat) return false;
    if (hasTerm) {
      const hitName = normalizeSearch(p.name).includes(term);
      const hitLicit = p.licitName ? normalizeSearch(p.licitName).includes(term) : false;
      if (!hitName && !hitLicit) return false;
    }
    if (opts.onlyFilled) {
      const rowTotal = opts.schoolIds.reduce((s, sid) => s + opts.getLiveQty(sid, p.id), 0);
      if (rowTotal <= 0) return false;
    }
    return true;
  });
}
