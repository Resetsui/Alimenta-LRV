// LRV Alimenta — Fases das unidades escolares (v0.4)
//
// Grupos pedidos pelo gestor: Creche · Infantil · Regular · Integral · Interior
// (+ Produção = padaria, unidade sem alunos).
// A fase é cadastrada em Cadastros › Escolas e aparece:
//   • nos "balões" de seleção de escolas do Lançamento (cor por fase)
//   • na coluna da escola na grade (barra de cor no topo do cabeçalho)
//   • na Conferência (todas as escolas) — colunas agrupadas por fase
//   • no Cadastros › Escolas (seletor e lista)
//
// Cores: tons médios da paleta padrão, mesmas famílias que o sistema já usa
// (âmbar/aberta, esmeralda/enviada, céu/CD) — nada gritante, light & dark.
// REGULAR fica esmeralda (a cor-mãe do sistema); as demais se distinguem sem
// brigar com o verde LRV.

export interface PhaseMeta {
  key: string;
  label: string;
  order: number;
  hex: string;
  dot: string; // bolinha
  text: string; // texto colorido
  chip: string; // balão inativo (fundo suave)
  chipOn: string; // balão ativo (fundo cheio)
  bar: string; // barra fina no topo da coluna
  soft: string; // fundo suave (cabeçalhos de grupo)
}

export const PHASES: Record<string, PhaseMeta> = {
  CRECHE: {
    key: "CRECHE", label: "Creche", order: 1, hex: "#db2777",
    dot: "bg-pink-600", text: "text-pink-700 dark:text-pink-300",
    chip: "bg-pink-600/10 text-pink-700 dark:text-pink-300 border-pink-600/25",
    chipOn: "bg-pink-600 text-white border-pink-600",
    bar: "bg-pink-600", soft: "bg-pink-600/[0.06]",
  },
  INFANTIL: {
    key: "INFANTIL", label: "Infantil", order: 2, hex: "#7c3aed",
    dot: "bg-violet-600", text: "text-violet-700 dark:text-violet-300",
    chip: "bg-violet-600/10 text-violet-700 dark:text-violet-300 border-violet-600/25",
    chipOn: "bg-violet-600 text-white border-violet-600",
    bar: "bg-violet-600", soft: "bg-violet-600/[0.06]",
  },
  REGULAR: {
    key: "REGULAR", label: "Regular", order: 3, hex: "#059669",
    dot: "bg-emerald-600", text: "text-emerald-700 dark:text-emerald-300",
    chip: "bg-emerald-600/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25",
    chipOn: "bg-emerald-600 text-white border-emerald-600",
    bar: "bg-emerald-600", soft: "bg-emerald-600/[0.06]",
  },
  INTEGRAL: {
    key: "INTEGRAL", label: "Integral", order: 4, hex: "#0284c7",
    dot: "bg-sky-600", text: "text-sky-700 dark:text-sky-300",
    chip: "bg-sky-600/10 text-sky-700 dark:text-sky-300 border-sky-600/25",
    chipOn: "bg-sky-600 text-white border-sky-600",
    bar: "bg-sky-600", soft: "bg-sky-600/[0.06]",
  },
  INTERIOR: {
    key: "INTERIOR", label: "Interior", order: 5, hex: "#d97706",
    dot: "bg-amber-600", text: "text-amber-700 dark:text-amber-300",
    chip: "bg-amber-600/10 text-amber-700 dark:text-amber-300 border-amber-600/25",
    chipOn: "bg-amber-600 text-white border-amber-600",
    bar: "bg-amber-600", soft: "bg-amber-600/[0.06]",
  },
  PRODUCAO: {
    key: "PRODUCAO", label: "Produção (padaria)", order: 6, hex: "#64748b",
    dot: "bg-slate-500", text: "text-slate-600 dark:text-slate-300",
    chip: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25",
    chipOn: "bg-slate-500 text-white border-slate-500",
    bar: "bg-slate-500", soft: "bg-slate-500/[0.06]",
  },
};

export const PHASE_ORDER = ["CRECHE", "INFANTIL", "REGULAR", "INTEGRAL", "INTERIOR", "PRODUCAO"];

// legado: FUNDAMENTAL (v0.1–v0.3) → exibe como Regular
export function phaseOf(key: string | null | undefined): PhaseMeta {
  if (key && PHASES[key]) return PHASES[key];
  return PHASES.REGULAR;
}

// estado de conferência de uma escola (1ª × 2ª digitação)
export type CheckState = "vazia" | "rascunho" | "conferindo" | "conferida" | "divergente";

export const CHECK_META: Record<CheckState, { label: string; dot: string; text: string }> = {
  vazia: { label: "sem lançamento", dot: "bg-muted-foreground/30", text: "text-muted-foreground" },
  rascunho: { label: "lançada", dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" },
  conferindo: { label: "conferindo", dot: "bg-sky-500", text: "text-sky-700 dark:text-sky-400" },
  conferida: { label: "conferida", dot: "bg-emerald-600", text: "text-emerald-700 dark:text-emerald-400" },
  divergente: { label: "divergência", dot: "bg-destructive", text: "text-destructive" },
};

export function checkStateOf(itens: number, conferidos: number, divergentes: number): CheckState {
  if (itens === 0) return "vazia";
  if (divergentes > 0) return "divergente";
  if (conferidos >= itens) return "conferida";
  if (conferidos > 0) return "conferindo";
  return "rascunho";
}
