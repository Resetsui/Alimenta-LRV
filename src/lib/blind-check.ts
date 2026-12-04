export interface CheckDivergentItem {
  productId: string;
  name: string;
  unit: string;
  q1: number;
  q2: number;
}

export interface CheckMissingItem {
  productId: string;
  name: string;
  unit: string;
  q1: number;
}

export interface CheckResult {
  ok: boolean;
  conferidos: number;
  divergentes: CheckDivergentItem[];
  faltaram: CheckMissingItem[];
}

export interface PartitionedCheckResult {
  /** Itens presentes nas duas digitações com quantidades diferentes */
  different: CheckDivergentItem[];
  /** Itens lançados apenas na 2ª digitação (não existiam na 1ª) */
  onlySecond: CheckDivergentItem[];
  /** Itens lançados apenas na 1ª digitação (ficaram de fora da 2ª) */
  onlyFirst: CheckMissingItem[];
  totalPending: number;
}

export function partitionCheckResult(result: CheckResult): PartitionedCheckResult {
  const different: CheckDivergentItem[] = [];
  const onlySecond: CheckDivergentItem[] = [];

  for (const item of result.divergentes) {
    if (item.q1 > 0 && item.q2 > 0) {
      different.push(item);
    } else if (item.q2 > 0) {
      onlySecond.push(item);
    }
  }

  const onlyFirst = result.faltaram.filter((item) => item.q1 > 0);
  const totalPending = different.length + onlySecond.length + onlyFirst.length;

  return { different, onlySecond, onlyFirst, totalPending };
}

/**
 * Gera a pré-seleção padrão para agilizar a conferência:
 * - Valores diferentes: 2ª digitação (leitura mais recente do papel)
 * - Só na 2ª digitação: incluir o valor digitado na 2ª
 * - Só na 1ª digitação: manter o valor da 1ª (evita perda acidental se pulou linha)
 */
export function buildDefaultFixes(result: CheckResult): Record<string, number> {
  const { different, onlySecond, onlyFirst } = partitionCheckResult(result);
  const fixes: Record<string, number> = {};

  for (const item of different) fixes[item.productId] = item.q2;
  for (const item of onlySecond) fixes[item.productId] = item.q2;
  for (const item of onlyFirst) fixes[item.productId] = item.q1;

  return fixes;
}

export function applyBulkChoice(
  fixes: Record<string, number>,
  different: CheckDivergentItem[],
  source: "first" | "second",
): Record<string, number> {
  const next = { ...fixes };
  for (const item of different) {
    next[item.productId] = source === "first" ? item.q1 : item.q2;
  }
  return next;
}

export function getBulkSelectionState(
  fixes: Record<string, number>,
  different: CheckDivergentItem[],
): "first" | "second" | "mixed" {
  if (different.length === 0) return "mixed";
  const allFirst = different.every((item) => fixes[item.productId] === item.q1);
  if (allFirst) return "first";
  const allSecond = different.every((item) => fixes[item.productId] === item.q2);
  if (allSecond) return "second";
  return "mixed";
}

export function formatQtyDelta(q1: number, q2: number): { delta: number; label: string } {
  const delta = Number((q2 - q1).toFixed(3));
  const abs = Math.abs(delta);
  const formatted = Number.isInteger(abs)
    ? String(abs)
    : abs.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 3 });
  const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
  return { delta, label: `${sign}${formatted}` };
}

export interface FixesSummary {
  totalPending: number;
  keptCount: number;
  removedCount: number;
  customCount: number;
}

export function summarizeFixes(
  result: CheckResult,
  fixes: Record<string, number>,
): FixesSummary {
  const { different, onlySecond, onlyFirst, totalPending } = partitionCheckResult(result);
  let removedCount = 0;
  let customCount = 0;

  for (const item of different) {
    const val = fixes[item.productId] ?? item.q2;
    if (val <= 0) removedCount += 1;
    else if (val !== item.q1 && val !== item.q2) customCount += 1;
  }

  for (const item of onlySecond) {
    const val = fixes[item.productId] ?? item.q2;
    if (val <= 0) removedCount += 1;
    else if (val !== item.q2) customCount += 1;
  }

  for (const item of onlyFirst) {
    const val = fixes[item.productId] ?? item.q1;
    if (val <= 0) removedCount += 1;
    else if (val !== item.q1) customCount += 1;
  }

  return {
    totalPending,
    keptCount: totalPending - removedCount,
    removedCount,
    customCount,
  };
}

export type DifferentChoice = "first" | "second" | "custom";
export type OnlySecondChoice = "include" | "discard" | "custom";
export type OnlyFirstChoice = "keep" | "remove" | "custom";

export function resolveDifferentChoice(
  item: Pick<CheckDivergentItem, "q1" | "q2">,
  value: number | undefined,
  customOpen: boolean,
): DifferentChoice {
  if (customOpen) return "custom";
  if (value === item.q1) return "first";
  if (value === item.q2) return "second";
  return "custom";
}

export function resolveOnlySecondChoice(
  item: Pick<CheckDivergentItem, "q2">,
  value: number | undefined,
  customOpen: boolean,
): OnlySecondChoice {
  if (customOpen) return "custom";
  if (value === item.q2) return "include";
  if (value === 0) return "discard";
  return "custom";
}

export function resolveOnlyFirstChoice(
  item: Pick<CheckMissingItem, "q1">,
  value: number | undefined,
  customOpen: boolean,
): OnlyFirstChoice {
  if (customOpen) return "custom";
  if (value === item.q1) return "keep";
  if (value === 0) return "remove";
  return "custom";
}
