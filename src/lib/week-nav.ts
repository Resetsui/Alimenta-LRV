// Pure helpers for the weekly cycle navigation bar (Método 1):
// month grouping, 1-click previous/next week stepping, and cycle stage status.

export interface WeekNavItem {
  id: string;
  label: string;
  status: string;
  startDate: string;
  closeDue: string;
  deliveryDate: string | null;
  semester: number;
  monthIndex: number;
  year: number;
}

export type CycleStageKey = "lancamento" | "distribuicao" | "impressos";
export type CycleStageState = "done" | "ready" | "pending";

const MONTH_NAMES_PT = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const;

export function monthNamePt(monthIndex: number): string {
  // monthIndex in DB is 1..12 (or fallback 0..11 if ever passed); handle 1-based standard
  if (monthIndex >= 1 && monthIndex <= 12) return MONTH_NAMES_PT[monthIndex - 1];
  return "Outros";
}

/**
 * Groups weeks into ordered month buckets preserving chronological week order.
 */
export function groupWeeksByMonth<T extends Pick<WeekNavItem, "id" | "startDate" | "monthIndex">>(
  weeks: T[],
): { monthIndex: number; monthLabel: string; weeks: T[] }[] {
  const buckets = new Map<number, { monthIndex: number; monthLabel: string; weeks: T[] }>();
  for (const w of weeks) {
    // Prefer DB monthIndex (1..12); fallback to UTC month from ISO startDate
    const parsedMonth = w.monthIndex >= 1 && w.monthIndex <= 12
      ? w.monthIndex
      : Number(w.startDate.slice(5, 7)) || 0;
    const existing = buckets.get(parsedMonth);
    if (existing) {
      existing.weeks.push(w);
    } else {
      buckets.set(parsedMonth, {
        monthIndex: parsedMonth,
        monthLabel: monthNamePt(parsedMonth),
        weeks: [w],
      });
    }
  }
  return [...buckets.values()];
}

/**
 * Computes previous and next week around activeWeekId for 1-click stepping.
 */
export function adjacentWeeks<T extends Pick<WeekNavItem, "id">>(
  weeks: T[],
  activeWeekId: string | null,
): { prev: T | null; next: T | null; index: number; total: number } {
  if (!activeWeekId || weeks.length === 0) {
    return { prev: null, next: null, index: -1, total: weeks.length };
  }
  const index = weeks.findIndex((w) => w.id === activeWeekId);
  if (index === -1) {
    return { prev: null, next: null, index: -1, total: weeks.length };
  }
  return {
    prev: index > 0 ? weeks[index - 1] : null,
    next: index < weeks.length - 1 ? weeks[index + 1] : null,
    index,
    total: weeks.length,
  };
}

/**
 * Maps a week's lifecycle status to visual progress state for each stage
 * of the weekly cycle stepper: Lançamento → Distribuição → Impressos.
 */
export function cycleStageState(stage: CycleStageKey, weekStatus: string | undefined): CycleStageState {
  if (weekStatus === "ENVIADA") return "done";
  if (weekStatus === "FECHADA") {
    if (stage === "lancamento") return "done";
    if (stage === "distribuicao") return "ready";
    return "pending";
  }
  // ABERTA (or unknown)
  if (stage === "lancamento") return "ready";
  return "pending";
}
