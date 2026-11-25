import { cn } from "@/lib/utils";

// ─── v0.39 — cor estável por categoria ───────────────────────────────────────
// Cada categoria de produto ganha um tom pastel FIXO (hash do nome): a mesma
// categoria tem a mesma cor em TODO o sistema — detalhe do preview no painel,
// faixas sticky da grade de lançamento e linha do estoque. Tons baixos e
// neutros: orientam o olhar sem virar carnaval.
const CAT_TONES = [
  { chip: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-600/15", dot: "bg-emerald-500" },
  { chip: "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-600/15", dot: "bg-amber-500" },
  { chip: "bg-sky-500/10 text-sky-800 dark:text-sky-300 border-sky-600/15", dot: "bg-sky-500" },
  { chip: "bg-violet-500/10 text-violet-800 dark:text-violet-300 border-violet-600/15", dot: "bg-violet-500" },
  { chip: "bg-rose-500/10 text-rose-800 dark:text-rose-300 border-rose-600/15", dot: "bg-rose-500" },
  { chip: "bg-teal-500/10 text-teal-800 dark:text-teal-300 border-teal-600/15", dot: "bg-teal-500" },
  { chip: "bg-orange-500/10 text-orange-800 dark:text-orange-300 border-orange-600/15", dot: "bg-orange-500" },
  { chip: "bg-indigo-500/10 text-indigo-800 dark:text-indigo-300 border-indigo-600/15", dot: "bg-indigo-500" },
] as const;

// hash simples e estável (soma dos códigos) — mesma entrada, mesma cor, sempre
export function catTone(name: string): (typeof CAT_TONES)[number] {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return CAT_TONES[h % CAT_TONES.length];
}

// chip pill de categoria (usado nas listas de itens do painel e da grade)
export function CatChip({ cat, count, className }: { cat: string; count?: number; className?: string }) {
  const t = catTone(cat);
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-[3px] text-[10px] font-bold uppercase tracking-wider", t.chip, className)}>
      <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", t.dot)} />
      {cat}
      {count !== undefined && <span className="font-medium normal-case opacity-60 tracking-normal">{count}</span>}
    </span>
  );
}

// só a bolinha — para lugares apertados (subtítulo de produto no estoque)
export function CatDot({ cat, className }: { cat: string; className?: string }) {
  return <span className={cn("inline-block w-1.5 h-1.5 rounded-full shrink-0 align-middle", catTone(cat).dot, className)} />;
}
