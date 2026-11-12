import { PHASE_ORDER } from "@/lib/phases";

// ─── Formatação de nomes de escola (compartilhado) · v0.42 ───────────────────
// Tirado de impressos.tsx (era local): o mesmo código agora serve ao diálogo
// de pedido extra (Impressos e Lançamento), ao motor de impressão e, desde a
// v0.44, também aos Relatórios — uma receita só, para o mesmo nome abreviar
// SEMPRE igual (antes o Relatórios tinha uma cópia própria e divergente: a
// mesma escola abreviava de um jeito no impresso e de outro no relatório).

// nome curto p/ coluna vertical e grade de assinatura (prefixos abreviados)
const SCHOOL_ABBR: [RegExp, string][] = [
  [/^EMEF /i, ""], // EMEF/CMEI: a sigla já é curta — o nome que importa
  [/^CMEI /i, ""],
  [/^Escola Municipal /i, "EM "],
  [/^Fund\. Integral /i, "F.Int. "],
  [/^Fund\. Regular /i, "F.Reg. "],
  [/^Pré[- ]Escola /i, "Pré-Esc. "],
  [/^Creche /i, "Cr. "],
  [/^Interior /i, "Int. "],
];

export function shortSchool(name: string, max: number): string {
  let n = name.replace(/\s+/g, " ").trim();
  for (const [re, rep] of SCHOOL_ABBR) n = n.replace(re, rep);
  if (n.length <= max) return n;
  return n.slice(0, max - 1).trimEnd() + "…";
}

// Ordem das escolas nos documentos da rede: Creches → Infantil → Regular →
// Integral → Interior → Produção (a ordem que o gestor pediu). O NOME manda
// quando o padrão é inequívoco (mesma regra do seed) — protege contra fase
// desatualizada no cadastro; se o nome não diz nada, usa a fase do cadastro.
export function phaseSeqOf(school: string, phase: string | null | undefined): number {
  const n = school.trim();
  if (/^padaria/i.test(n)) return 5;
  if (/^creche/i.test(n)) return 0;
  if (/^(cei|pr[eé][- ]?escola|apae)\b/i.test(n)) return 1; // v0.50 — "pré" exigia escola: "Prefeitura…" não é Infantil
  if (/integral/i.test(n)) return 3;
  if (/interior/i.test(n)) return 4;
  const i = PHASE_ORDER.indexOf((phase ?? "").toUpperCase());
  return i >= 0 ? i : 2; // legado FUNDAMENTAL entra como Regular
}
