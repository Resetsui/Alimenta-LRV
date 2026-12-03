"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, fmtQty, fmtMoney } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { PHASE_ORDER, phaseOf } from "@/lib/phases";
import { shortSchool } from "@/lib/school-format";
import { semesterOf, fmtBR } from "@/lib/calendar";
import { toast } from "sonner";
import { LayoutGroup, motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  FileBarChart, LoaderCircle, FileSpreadsheet, Printer, School, LayoutGrid,
  Search, X, TrendingUp, Activity, Wallet, CalendarDays, UtensilsCrossed, ChevronDown,
  ArrowUp, ArrowDown, ChevronsUpDown, Landmark,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { AnimatedNumber } from "@/components/animated-number";
import { CatDot, catRowWash, catTone } from "@/lib/cat-tone";

// Relatórios v0.12 — repaginação v0.11 + ajustes pedidos pelo gestor.
// O que o gestor pediu, e onde está nesta tela:
//   MENSAL    · quantitativo de cada item (geral) ........ tabela "Por produto"
//            · quantitativo + custo por item × escola .... matriz "Produto × unidade"
//            · custo/aluno/dia por escola ................ ranking (coluna R$/aluno-dia)
//   SEMESTRAL · total de cada item no semestre ........... "Por produto" (colunas por mês)
//            · por escola, todas juntas ou separada ...... filtro de unidades (1, várias, todas)
//            · % de uso por categoria .................... "Investimento por categoria"
//   ANUAL     · custo financeiro estimado ................ card "Custo estimado" (+ 1º/2º sem)
//            · investimento por categoria ............... barras de categoria
//            · quantidade de cada item no ano ........... "Por produto" (sem1/sem2)
//            · consumo por escola por item .............. matriz + ranking
//            · ranking de escolas com custo por refeição
//              e custo total por semestre e anual ....... ranking (colunas por semestre)
//   v0.12     · TODAS as tabelas ordenáveis por coluna — clique no título
//              (números: maior→menor, nomes: A→Z; clique de novo inverte;
//              "—" fica sempre no fim; nas tabelas de produto, um chip "✕
//              ordenação" devolve o agrupamento por categoria)
//            · gasto com Agricultura Familiar REMOVIDO (card, barras, XLSX e
//              impressão) — a fonte de recurso e a dotação reais só existem
//              no sistema de contratos; o selo AF/mercado junto ao nome do
//              produto continua (é origem do cadastro, não é gasto)
//            · card novo no lugar do AF: custo médio por semana (mensal)
//              ou por mês (semestral/anual) · categorias mostram o principal
//              item de cada uma
//            · XLSX: + aba Resumo, larguras de coluna, autofiltro na aba
//              "Por produto", rodapé de custo por semana/mês e principal
//              item por categoria
//   Bugs corrigidos na v0.11: colunas desalinhadas na tabela por semana; preços com
//   semestre errado no anual; "quantidade total" somando kg + un + L.

interface SchoolLite {
  id: string; name: string; phase: string;
  students: number; mealsPerDay: number; isProduction: boolean;
}
interface Row {
  productId: string; name: string; unit: string; category: string;
  origin: string; isStockable: boolean; brand: string | null;
  total: number; value: number; avgPrice: number; sem1: number; sem2: number;
  byTime: number[]; bySchool: Record<string, number>;
}
interface SchoolAgg {
  schoolId: string; name: string; phase: string; isProduction: boolean;
  students: number; mealsPerDay: number; dias: number; itens: number;
  custo: number; custoSem1: number; custoSem2: number;
  custoAlunoDia: number | null; custoRefeicao: number | null;
}
interface CatAgg { category: string; value: number; pct: number; itens: number; top: string | null }
interface ReportData {
  type: "month" | "semester" | "year"; year: number; month: number; semester: number;
  period: {
    label: string; semanas: number; semanasComDados: number; abertas: number;
    diasLetivos: number; de: string | null; ate: string | null;
  };
  schools: SchoolLite[];
  totals: {
    custo: number; custoSem1: number; custoSem2: number;
    alunos: number; refeicoes: number; custoAlunoDia: number | null; custoRefeicao: number | null;
  };
  timeCols: { key: string; label: string; custo: number }[];
  byCategory: CatAgg[];
  bySchool: SchoolAgg[];
  rows: Row[];
  rodape?: string;
}

// v0.64 — resposta do /api/reports/betha (baixa da prefeitura: semana ou mês)
interface BethaRow {
  productId: string; name: string; unit: string; category: string;
  brand: string | null; codigo: string | null; total: number;
  bySchool: Record<string, number>;
}
interface BethaData {
  year: number; month: number; weekId: string | null;
  period: { label: string; semanas: number; de: string | null; ate: string | null };
  schools: { id: string; name: string; isProduction: boolean }[];
  rows: BethaRow[];
  semCodigo: { id: string; name: string; unit: string; category: string; brand: string | null }[];
}

const MESES = ["", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

// v0.44 — shortSchool agora vem do school-format.ts (receita ÚNICA de
// abreviação): a cópia daqui divergia do pedido impresso e a mesma escola
// abreviava diferente no relatório e no impresso.

// ordem da rede: Creche → Infantil → Regular → Integral → Interior → Produção
const phaseRank = (p: string) => {
  const k = p === "FUNDAMENTAL" ? "REGULAR" : p;
  const i = PHASE_ORDER.indexOf(k);
  return i < 0 ? 99 : i;
};
const netOrder = (a: SchoolLite, b: SchoolLite) =>
  phaseRank(a.phase) - phaseRank(b.phase) || a.name.localeCompare(b.name, "pt-BR");

// agrupa as linhas por categoria preservando a ordem (função PURA fora do
// componente — sem mutação de variável de render, que o lint proíbe)
function withCatGroups(rs: Row[]): { cat: string; rows: Row[] }[] {
  const groups: { cat: string; rows: Row[] }[] = [];
  for (const r of rs) {
    const g = groups[groups.length - 1];
    if (g && g.cat === r.category) g.rows.push(r);
    else groups.push({ cat: r.category, rows: [r] });
  }
  return groups;
}

// valores por unidade (R$/aluno-dia, R$/refeição) pedem mais casas que money comum
const fmtMoney3 = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 3 });
// v0.50 — este helper local de 3 casas é DELIBERADO: custo por aluno/dia é
// centavo pequeno e o fmtMoney do store (2 casas) arredondava a régua

// ── ordenação por coluna (v0.12) ─────────────────────────────────────────────
// clique no título: 1º clique ordena (números = maior primeiro, nomes = A→Z),
// 2º clique inverte. "—" (sem valor: padaria sem aluno/dia etc.) fica SEMPRE
// no fim, independente da direção.
type Dir = 1 | -1;
interface SortState { key: string; dir: Dir }

function SortBtn({ sortKey, label, active, dir, onClick, className }: {
  sortKey: string; label: ReactNode; active: boolean; dir?: Dir; onClick: () => void; className?: string;
}) {
  const Icon = !active ? ChevronsUpDown : dir === 1 ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      data-sortkey={sortKey}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      title="Clique para ordenar — clique de novo para inverter"
      className={cn("inline-flex items-center gap-1 hover:text-foreground transition-colors cursor-pointer", className)}
    >
      {label}
      <Icon className={cn("w-3 h-3 shrink-0", active ? "opacity-100" : "opacity-30")} />
    </button>
  );
}

// compara dois valores de ordenação: nomes por localeCompare, números pela
// direção e null ("—") sempre por último
type SortVal = number | string | null;
function cmpVals(av: SortVal, bv: SortVal, dir: Dir): number {
  if (av === null && bv === null) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  if (typeof av === "string" || typeof bv === "string") {
    const as = String(av), bs = String(bv);
    return dir === 1 ? as.localeCompare(bs, "pt-BR") : bs.localeCompare(as, "pt-BR");
  }
  return dir === 1 ? av - bv : bv - av;
}

// valor de ordenação de uma linha do ranking (chave = campo de SchoolAgg)
function schoolVal(s: SchoolAgg, key: string): SortVal {
  if (key === "name") return s.name;
  return s[key as keyof SchoolAgg] as number | null;
}

// valor de ordenação na tabela "Por produto" ("t<i>" = i-ésima coluna de
// semana/mês — as colunas de tempo também ordenam)
function prodVal(r: Row, key: string): SortVal {
  if (key === "name") return r.name;
  if (key === "total") return r.total;
  if (key === "value") return r.value;
  if (key === "avgPrice") return r.avgPrice;
  if (key === "sem1") return r.sem1;
  if (key === "sem2") return r.sem2;
  if (key.startsWith("t")) return r.byTime[Number(key.slice(1))] ?? 0;
  return 0;
}

// valor de ordenação na matriz Produto × unidade (qualquer schoolId também é
// chave — ordena pelo consumo daquela escola)
function matVal(r: Row, key: string): SortVal {
  if (key === "name") return r.name;
  if (key === "total") return r.total;
  if (key === "value") return r.value;
  return r.bySchool[key] ?? 0;
}

export function RelatoriosView() {
  const now = new Date();
  const [type, setType] = useState<"month" | "semester" | "year">("month");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(() => (now.getMonth() + 1 === 1 ? 2 : now.getMonth() + 1));
  // v0.44 — semestre default pela regra única (fev–jul = 1º, ago–jan = 2º):
  // o "mês ≥ 8" local dizia 1º semestre em JANEIRO, o servidor classificava
  // a semana como 2º — o filtro abria num semestre sem dados
  const [semester, setSemester] = useState(() => semesterOf(now.getMonth() + 1));
  const [sel, setSel] = useState<Set<string>>(new Set()); // vazio = todas as unidades
  const [schools, setSchools] = useState<SchoolLite[]>([]);
  const [years, setYears] = useState<number[]>([now.getFullYear()]);
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  // ordenação por coluna (v0.12): o ranking sempre tem uma (padrão = custo ↓);
  // nas tabelas de produto/matriz, chave null = ordem padrão (agrupada por
  // categoria / ordem da API)
  const [rankSort, setRankSort] = useState<SortState>({ key: "custo", dir: -1 });
  const [prodSort, setProdSort] = useState<SortState | null>(null);
  const [matSort, setMatSort] = useState<SortState | null>(null);

  // ── v0.64 — export Betha (baixa da prefeitura) ─────────────────────────────
  // O auxiliar administrativo/estoquista pega aqui a planilha e dá baixa lá:
  // nome do produto, código do cadastro e a quantidade pedida POR ESCOLA no
  // período — uma SEMANA ou o MÊS COMPLETO (as duas opções do popover).
  const [bethaOpen, setBethaOpen] = useState(false);
  const [bethaMode, setBethaMode] = useState<"week" | "month">("month");
  const [bethaMonth, setBethaMonth] = useState(month);
  const [bethaWeek, setBethaWeek] = useState("");
  const [bethaWeeks, setBethaWeeks] = useState<{ id: string; startDate: string; endDate: string; monthIndex: number }[]>([]);
  const [bethaBusy, setBethaBusy] = useState(false);

  // semanas do ano escolhido — só carrega quando o popover abre
  useEffect(() => {
    if (!bethaOpen) return;
    let alive = true;
    api<{ weeks: { id: string; startDate: string; endDate: string; monthIndex: number }[] }>(`/api/weeks?year=${year}`)
      .then((r) => {
        if (!alive) return;
        setBethaWeeks(r.weeks ?? []);
        setBethaWeek("");
      })
      .catch(() => {
        if (!alive) return;
        setBethaWeeks([]);
        setBethaWeek("");
      });
    return () => { alive = false; };
  }, [bethaOpen, year]);

  const semanasDoMes = bethaWeeks
    .filter((w) => w.monthIndex === bethaMonth)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  // catálogo de unidades (filtro) + anos disponíveis (do calendário real)
  useEffect(() => {
    let alive = true;
    const currentYear = new Date().getFullYear();
    api<{ schools: Record<string, unknown>[] }>("/api/schools")
      .then((r) => {
        if (!alive) return;
        const list = (r.schools ?? [])
          .filter((s) => s.active)
          .map((s) => ({
            id: s.id as string, name: s.name as string, phase: s.phase as string,
            students: s.totalStudents as number, mealsPerDay: s.mealsPerDay as number,
            isProduction: s.isProduction as boolean,
          }));
        list.sort(netOrder);
        setSchools(list);
      })
      .catch(() => {});
    api<{ weeks: { year: number }[] }>("/api/weeks")
      .then((r) => {
        if (!alive) return;
        const ys = [...new Set((r.weeks ?? []).map((w) => w.year))].sort((a, b) => b - a);
        if (!ys.includes(currentYear)) ys.push(currentYear);
        ys.sort((a, b) => b - a);
        setYears(ys);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const selKey = [...sel].sort().join(",");
  const loadSeq = useRef(0);

  const resetSorts = () => {
    setRankSort({ key: "custo", dir: -1 });
    setProdSort(null);
    setMatSort(null);
  };

  useEffect(() => {
    let alive = true;
    const mySeq = ++loadSeq.current;
    (async () => {
      setLoading(true);
      try {
        const q = new URLSearchParams({ type, year: String(year) });
        if (type === "month") q.set("month", String(month));
        if (type === "semester") q.set("semester", String(semester));
        if (selKey) q.set("schoolIds", selKey);
        const r = await api<ReportData>(`/api/reports?${q.toString()}`);
        if (!alive || mySeq !== loadSeq.current) return;
        setData(r);
      } catch (e) {
        if (!alive || mySeq !== loadSeq.current) return;
        toast.error((e as Error).message);
      } finally {
        if (alive && mySeq === loadSeq.current) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [type, year, month, semester, selKey]);

  const toggleSchool = (id: string) => {
    resetSorts();
    setSel((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  // clique no título da coluna: 1º clique ordena (números ↓, nomes ↑),
  // clique de novo inverte
  const clickRank = (key: string, first: Dir = -1) =>
    setRankSort((p) => (p.key === key ? { key, dir: p.dir === 1 ? -1 : 1 } : { key, dir: first }));
  const clickProd = (key: string, first: Dir = -1) =>
    setProdSort((p) => (!p || p.key !== key ? { key, dir: first } : { key, dir: p.dir === 1 ? -1 : 1 }));
  const clickMat = (key: string, first: Dir = -1) =>
    setMatSort((p) => (!p || p.key !== key ? { key, dir: first } : { key, dir: p.dir === 1 ? -1 : 1 }));

  const selLabel =
    sel.size === 0 ? `Todas as unidades (${schools.length})` :
    sel.size === 1 ? (schools.find((s) => s.id === [...sel][0])?.name ?? "1 unidade") :
    `${sel.size} unidades`;

  const rows = useMemo(() => {
    if (!data) return [];
    const t = search.trim().toLowerCase();
    return t ? data.rows.filter((r) => r.name.toLowerCase().includes(t)) : data.rows;
  }, [data, search]);

  // ranking ordenado pela coluna ativa (padrão custo ↓)
  const schoolsSorted = useMemo(() => {
    if (!data) return [];
    const arr = [...data.bySchool];
    arr.sort((a, b) => cmpVals(schoolVal(a, rankSort.key), schoolVal(b, rankSort.key), rankSort.dir));
    return arr;
  }, [data, rankSort]);

  // linhas de produto ordenadas (null = manter o agrupamento por categoria)
  const prodRows = useMemo(() => {
    if (!prodSort) return null;
    const arr = [...rows];
    arr.sort((a, b) => cmpVals(prodVal(a, prodSort.key), prodVal(b, prodSort.key), prodSort.dir));
    return arr;
  }, [rows, prodSort]);

  // linhas da matriz ordenadas (null = ordem da API: categoria → valor ↓)
  const matRows = useMemo(() => {
    if (!matSort) return null;
    const arr = [...rows];
    arr.sort((a, b) => cmpVals(matVal(a, matSort.key), matVal(b, matSort.key), matSort.dir));
    return arr;
  }, [rows, matSort]);

  const t = data?.totals;
  const isYear = type === "year";
  const trendTitle = type === "month" ? "Custo por semana" : "Custo por mês";
  const maxCat = Math.max(1, ...(data?.byCategory ?? []).map((c) => c.value));
  const maxTrend = Math.max(1, ...(data?.timeCols ?? []).map((x) => x.custo));
  // custo médio por coluna de tempo (semana no mensal, mês no semestral/anual)
  const mediaLabel = type === "month" ? "semana" : "mês";
  const custoMedio = data && data.timeCols.length > 0 ? data.totals.custo / data.timeCols.length : 0;

  // ── XLSX — 5 abas: Resumo, Por produto (×tempo, com autofiltro),
  // Produto × escola, Por escola (ranking) e Por categoria ────────────────
  const exportXlsx = async () => {
    if (!data) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();

    // aba 1 — Resumo (os cards da tela, para quem só abre a planilha)
    const ws0 = XLSX.utils.aoa_to_sheet([
      ["Relatório de consumo — LRV Alimenta"],
      [],
      ["Período", data.period.label],
      ["Unidades", selLabel],
      ["Gerado em", new Date().toLocaleString("pt-BR")],
      [],
      ["Custo total estimado (R$)", Number(data.totals.custo.toFixed(2))],
      ...(isYear ? [
        ["Custo 1º semestre (R$)", Number(data.totals.custoSem1.toFixed(2))],
        ["Custo 2º semestre (R$)", Number(data.totals.custoSem2.toFixed(2))],
      ] : []),
      [`Custo médio por ${mediaLabel} (R$)`, Number(custoMedio.toFixed(2))],
      ["Custo por aluno/dia (R$)", data.totals.custoAlunoDia === null ? null : Number(data.totals.custoAlunoDia.toFixed(3))],
      ["Custo por refeição (R$)", data.totals.custoRefeicao === null ? null : Number(data.totals.custoRefeicao.toFixed(3))],
      ["Refeições no período", data.totals.refeicoes],
      ["Alunos (unidades com lançamento)", data.totals.alunos],
      ["Semanas com lançamento", data.period.semanasComDados],
      ["Dias letivos", data.period.diasLetivos],
      [],
      ["Como o custo é calculado", "quantidade pedida × preço licitado (média das licitações ativas; preço de referência do cadastro quando não licitado)"],
    ]);
    ws0["!cols"] = [{ wch: 36 }, { wch: 64 }];
    XLSX.utils.book_append_sheet(wb, ws0, "Resumo");

    // aba 2 — por produto (× semana/mês) com autofiltro e rodapé de custo.
    // v0.64 — coluna "Marca" (informação secundária do cadastro): ajuda a
    // conferir item por item sem mudar nada na tela
    const head1 = ["Produto", "Un", "Categoria", "Marca", ...data.timeCols.map((x) => x.label), "TOTAL",
      ...(isYear ? ["1º sem", "2º sem"] : []), "Custo est. (R$)", "Preço médio (R$)"];
    const ws1 = XLSX.utils.aoa_to_sheet([
      [`Relatório de consumo — ${data.period.label} — ${selLabel}`],
      [`Valores estimados: quantidade × preço licitado · gerado em ${new Date().toLocaleString("pt-BR")}`],
      [],
      head1,
      ...data.rows.map((r) => [
        r.name, r.unit, r.category, r.brand ?? "", ...r.byTime.map((v) => v), r.total,
        ...(isYear ? [r.sem1, r.sem2] : []), Number(r.value.toFixed(2)), Number(r.avgPrice.toFixed(3)),
      ]),
      // rodapé: só o R$ soma (quantidades não somam kg com un — mesma regra
      // do Estoque CD); uma célula de custo por coluna de tempo. v0.43: a
      // célula do TOTAL entra como vazia ANTES dos semestres — sem ela o R$
      // geral caía na coluna "1º sem" e tudo deslocava uma coluna à esquerda.
      // v0.64: uma vazia a mais pela coluna Marca
      ["CUSTO ESTIMADO (R$)", "", "", "",
        ...data.timeCols.map((tc) => Number(tc.custo.toFixed(2))),
        "",
        ...(isYear ? [Number(data.totals.custoSem1.toFixed(2)), Number(data.totals.custoSem2.toFixed(2))] : []),
        Number(data.totals.custo.toFixed(2)), ""],
    ]);
    ws1["!cols"] = [
      { wch: 32 }, { wch: 5 }, { wch: 24 }, { wch: 18 },
      ...data.timeCols.map(() => ({ wch: 10 })), { wch: 10 },
      ...(isYear ? [{ wch: 9 }, { wch: 9 }] : []),
      { wch: 15 }, { wch: 14 },
    ];
    // autofiltro do cabeçalho (linha 4 do Excel) até a última linha de produto
    ws1["!autofilter"] = {
      ref: `A4:${XLSX.utils.encode_cell({ r: 3 + data.rows.length, c: head1.length - 1 })}`,
    };
    XLSX.utils.book_append_sheet(wb, ws1, "Por produto");

    // aba 3 — produto × escola (quantidades + custo por escola no rodapé)
    if (data.schools.length > 0) {
      const ws2 = XLSX.utils.aoa_to_sheet([
        [`Produto × unidade (quantidades) — ${data.period.label}`],
        [],
        ["Produto", "Un", ...data.schools.map((s) => s.name), "TOTAL", "Custo est. (R$)"],
        ...data.rows.map((r) => [
          r.name, r.unit,
          ...data.schools.map((s) => r.bySchool[s.id] ?? 0),
          r.total, Number(r.value.toFixed(2)),
        ]),
        // v0.43: célula vazia na coluna TOTAL antes do R$ geral — o custo
        // caía na coluna TOTAL e o rodapé ficava deslocado uma coluna
        ["CUSTO ESTIMADO (R$)", "",
          ...data.schools.map((s) => Number((data.bySchool.find((x) => x.schoolId === s.id)?.custo ?? 0).toFixed(2))),
          "", Number(data.totals.custo.toFixed(2))],
      ]);
      ws2["!cols"] = [{ wch: 32 }, { wch: 5 }, ...data.schools.map(() => ({ wch: 14 })), { wch: 11 }, { wch: 15 }];
      XLSX.utils.book_append_sheet(wb, ws2, "Produto × escola");
    }

    // aba 4 — ranking de unidades por gasto
    const ws3 = XLSX.utils.aoa_to_sheet([
      [`Ranking de unidades por gasto — ${data.period.label}`],
      [],
      ["#", "Unidade", "Fase", "Alunos", "Ref./dia", "Dias letivos", "Itens usados",
        ...(isYear ? ["Custo 1º sem (R$)", "Custo 2º sem (R$)"] : []), "Custo total (R$)",
        "R$/aluno-dia", "R$/refeição", "% do total"],
      ...data.bySchool.map((s, i) => [
        i + 1, s.name, s.phase, s.students, s.mealsPerDay, s.dias, s.itens,
        ...(isYear ? [Number(s.custoSem1.toFixed(2)), Number(s.custoSem2.toFixed(2))] : []),
        Number(s.custo.toFixed(2)),
        s.custoAlunoDia === null ? null : Number(s.custoAlunoDia.toFixed(3)),
        s.custoRefeicao === null ? null : Number(s.custoRefeicao.toFixed(3)),
        Number(((data.totals.custo > 0 ? s.custo / data.totals.custo : 0) * 100).toFixed(1)),
      ]),
    ]);
    ws3["!cols"] = [
      { wch: 4 }, { wch: 36 }, { wch: 14 }, { wch: 8 }, { wch: 9 }, { wch: 11 }, { wch: 11 },
      ...(isYear ? [{ wch: 16 }, { wch: 16 }] : []),
      { wch: 15 }, { wch: 13 }, { wch: 13 }, { wch: 11 },
    ];
    XLSX.utils.book_append_sheet(wb, ws3, "Por escola");

    // aba 5 — investimento por categoria (com o principal item de cada uma)
    const ws4 = XLSX.utils.aoa_to_sheet([
      [`Investimento por categoria — ${data.period.label}`],
      [],
      ["Categoria", "Itens usados", "Principal item", "Total (R$)", "% do total"],
      ...data.byCategory.map((c) => [
        c.category, c.itens, c.top ?? "—", Number(c.value.toFixed(2)), Number(c.pct.toFixed(1)),
      ]),
      ["TOTAL", data.rows.length, "", Number(data.totals.custo.toFixed(2)), 100],
    ]);
    ws4["!cols"] = [{ wch: 26 }, { wch: 12 }, { wch: 32 }, { wch: 15 }, { wch: 11 }];
    XLSX.utils.book_append_sheet(wb, ws4, "Por categoria");

    const fname = `relatorio-consumo-${data.period.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.xlsx`;
    XLSX.writeFile(wb, fname);
    toast.success("XLSX exportado");
  };

  const doPrint = () => setTimeout(() => window.print(), 100);

  // ── v0.6.5 — XLSX da baixa no Betha em MATRIZ ──────────────────────────────
  // O gestor usou a v0.6.4 e pediu um formato "fácil de ler e condensado":
  // coluna A = produto, B = código e da C em diante UMA COLUNA POR ESCOLA
  // com a quantidade pedida no período. Zero fica em branco para o
  // olho achar o que tem pedido. Uma aba de dados ("Baixa Betha") + "Sem
  // código" quando falta código — as abas de lista da v0.6.4 saíram. PERÍODO
  // SEM PEDIDO não exporta planilha vazia: avisa e deixa tentar outro recorte.
  // SEMPRE todas as unidades com pedido no período: a baixa é da rede inteira,
  // independente do filtro de unidades da tela (uma marcação esquecida aqui
  // não pode encolher a baixa lá).
  const exportBetha = async () => {
    setBethaBusy(true);
    try {
      const q = new URLSearchParams({ year: String(year), month: String(bethaMonth) });
      if (bethaMode === "week" && bethaWeek) q.set("weekId", bethaWeek);
      const r = await api<BethaData>(`/api/reports/betha?${q.toString()}`);
      if (r.rows.length === 0 || r.schools.length === 0) {
        toast.error(`Nenhum pedido lançado em ${r.period.label} — nada para dar baixa`);
        return;
      }
      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();
      const gerado = new Date().toLocaleString("pt-BR");
      const codigoOuVazio = (c: string | null) => c ?? ""; // vazio = sem código (fica na aba "Sem código")

      // aba 1 — a matriz da baixa: linha = produto, coluna = escola.
      // Quantidade 0 entra em BRANCO (planilha de leitura, não de zeros);
      // nomes das escolas abreviados pela MESMA régua da tela (EM/Cr./Int.)
      const wsA = XLSX.utils.aoa_to_sheet([
        [`Baixa no Betha — ${r.period.label}`],
        [`Quantidade pedida por escola · gerado em ${gerado}`],
        ["Produto", "Código", ...r.schools.map((s) => shortSchool(s.name, 20)), "TOTAL"],
        ...r.rows.map((row) => [
          row.name, codigoOuVazio(row.codigo),
          ...r.schools.map((s) => row.bySchool[s.id] ?? ""),
          row.total,
        ]),
      ]);
      wsA["!cols"] = [{ wch: 34 }, { wch: 12 }, ...r.schools.map(() => ({ wch: 14 })), { wch: 10 }];
      XLSX.utils.book_append_sheet(wb, wsA, "Baixa Betha");

      // aba 2 — pendências: itens usados no período que estão sem código
      if (r.semCodigo.length > 0) {
        const wsB = XLSX.utils.aoa_to_sheet([
          ["Itens SEM código — cadastrar antes de fechar a baixa no Betha"],
          ["O código fica no Cadastros › Produtos › campo “Código (CD / Betha)” — vale para todo item, estocável ou não."],
          [],
          ["Produto", "Categoria", "Un", "Marca"],
          ...r.semCodigo.map((p) => [p.name, p.category, p.unit, p.brand ?? ""]),
        ]);
        wsB["!cols"] = [{ wch: 36 }, { wch: 26 }, { wch: 6 }, { wch: 18 }];
        XLSX.utils.book_append_sheet(wb, wsB, "Sem código");
      }

      const fname = `baixa-betha-${r.period.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.xlsx`;
      XLSX.writeFile(wb, fname);
      if (r.semCodigo.length > 0) {
        toast.warning(`XLSX exportado — ${r.semCodigo.length} item(ns) sem código (aba “Sem código”)`);
      } else {
        toast.success("XLSX exportado");
      }
      setBethaOpen(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBethaBusy(false);
    }
  };

  // colunas da tabela de produto (o cabeçalho usa a MESMA lista canônica da API):
  // produto + un + timeCols (+ 1º/2º sem no anual) + TOTAL + custo est. + R$/un
  const prodCols = (data?.timeCols.length ?? 0) + 5 + (isYear ? 2 : 0);

  return (
    <>
      <div className="p-4 sm:p-6 max-w-[1600px] mx-auto space-y-4">
        <PageHeader icon={FileBarChart} title="Relatórios" desc="Consumo e custo estimado por período, categoria e unidade" className="w-full">
          <Button variant="outline" onClick={exportXlsx} disabled={!data || data.rows.length === 0}>
            <FileSpreadsheet className="w-4 h-4" /> XLSX
          </Button>
          {/* v0.64 — baixa no Betha: semana ou mês completo, quantidade por escola */}
          <Popover open={bethaOpen} onOpenChange={setBethaOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" data-rep="betha">
                <Landmark className="w-4 h-4" /> Betha
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80" align="end">
              <div className="space-y-3">
                <div>
                  <div className="text-sm font-semibold">Baixa no Betha</div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Planilha para o auxiliar/estoquista dar baixa lá: nome, código e quantidade pedida por escola.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button size="sm" variant={bethaMode === "week" ? "default" : "outline"} onClick={() => setBethaMode("week")}>
                    Por semana
                  </Button>
                  <Button size="sm" variant={bethaMode === "month" ? "default" : "outline"} onClick={() => setBethaMode("month")}>
                    Mês completo
                  </Button>
                </div>
                <Select
                  value={String(bethaMonth)}
                  onValueChange={(v) => { setBethaMonth(Number(v)); setBethaWeek(""); }}
                >
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MESES.slice(2).map((m, i) => <SelectItem key={m} value={String(i + 2)}>{m} de {year}</SelectItem>)}
                  </SelectContent>
                </Select>
                {bethaMode === "week" && (
                  <Select value={bethaWeek} onValueChange={setBethaWeek}>
                    <SelectTrigger className="h-9"><SelectValue placeholder="escolha a semana" /></SelectTrigger>
                    <SelectContent>
                      {semanasDoMes.length === 0 && (
                        <div className="px-3 py-2 text-xs text-muted-foreground">Nenhuma semana deste mês no calendário.</div>
                      )}
                      {semanasDoMes.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          Semana de {fmtBR(new Date(w.startDate))}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Button className="w-full" onClick={exportBetha} disabled={bethaBusy || (bethaMode === "week" && !bethaWeek)}>
                  {bethaBusy
                    ? <LoaderCircle className="w-4 h-4 animate-spin" />
                    : <FileSpreadsheet className="w-4 h-4" />}
                  Exportar planilha da baixa
                </Button>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Sempre todas as unidades com pedido no período. Itens sem código saem com a célula vazia e numa aba “Sem código”.
                </p>
              </div>
            </PopoverContent>
          </Popover>
          <Button variant="outline" onClick={doPrint} disabled={!data || data.rows.length === 0}>
            <Printer className="w-4 h-4" /> Imprimir
          </Button>
        </PageHeader>

        {/* Barra de filtros: período com abas de mola + unidades */}
        <div className="surface-panel rounded-2xl px-3.5 py-2.5 flex flex-wrap gap-2 items-center">
          <LayoutGroup id="relatorios-period-tabs">
            <div className="inline-flex items-center gap-1 rounded-xl bg-muted/85 p-1 border border-border/75">
              {([
                ["month", "Mensal"],
                ["semester", "Semestral"],
                ["year", "Anual"],
              ] as const).map(([val, label]) => {
                const active = type === val;
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => { resetSorts(); setType(val); }}
                    className={cn(
                      "relative px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap",
                      active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="relatorios-period-tab"
                        transition={{ type: "spring", stiffness: 460, damping: 36 }}
                        className="absolute inset-0 rounded-lg bg-card shadow-xs border border-border/70"
                      />
                    )}
                    <span className="relative z-10">{label}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          <Select value={String(year)} onValueChange={(v) => { resetSorts(); setYear(Number(v)); }}>
            <SelectTrigger className="w-24 h-9 bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              {years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
            </SelectContent>
          </Select>

          {type === "month" && (
            <Select value={String(month)} onValueChange={(v) => { resetSorts(); setMonth(Number(v)); }}>
              <SelectTrigger className="w-36 h-9 bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MESES.slice(2).map((m, i) => <SelectItem key={m} value={String(i + 2)}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
          )}

          {type === "semester" && (
            <Select value={String(semester)} onValueChange={(v) => { resetSorts(); setSemester(Number(v) === 2 ? 2 : 1); }}>
              <SelectTrigger className="w-44 h-9 bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1º semestre (fev–jul)</SelectItem>
                <SelectItem value="2">2º semestre (ago–dez)</SelectItem>
              </SelectContent>
            </Select>
          )}

          <div className="h-6 w-px bg-border mx-1 hidden sm:block" />

          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" className="h-9 max-w-[320px] bg-background" data-rep="school-select">
                <School className="w-4 h-4 shrink-0 text-primary" />
                <span className="truncate">{selLabel}</span>
                <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 p-0" align="start">
              <div className="flex items-center justify-between px-3 py-2 border-b">
                <span className="text-sm font-semibold">Unidades</span>
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => { resetSorts(); setSel(new Set()); }}>
                  todas
                </Button>
              </div>
              <div className="max-h-72 overflow-auto thin-scroll p-1">
                {schools.map((s) => {
                  const meta = phaseOf(s.phase);
                  return (
                    <label
                      key={s.id}
                      className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-accent cursor-pointer text-sm"
                    >
                      <Checkbox
                        checked={sel.has(s.id)}
                        onCheckedChange={() => toggleSchool(s.id)}
                        data-school={s.id}
                      />
                      <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", meta.dot)} />
                      <span className="flex-1 truncate">{s.name}</span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
                        {s.isProduction ? "produção" : `${s.students} al.`}
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="px-3 py-2 border-t text-[11px] text-muted-foreground">
                {sel.size === 0
                  ? "Mostrando todas as unidades — marque para comparar só algumas."
                  : `${sel.size} selecionada(s) — clique em “todas” para voltar.`}
              </div>
            </PopoverContent>
          </Popover>

          {sel.size > 0 && (
            <button
              type="button"
              onClick={() => { resetSorts(); setSel(new Set()); }}
              className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg border bg-muted/60 text-xs font-medium hover:bg-muted transition-colors"
              title="Remover filtro de unidades"
            >
              <X className="w-3 h-3" /> limpar unidades
            </button>
          )}
        </div>

        {loading && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-2xl bg-accent animate-pulse" />)}
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="h-64 rounded-2xl bg-accent animate-pulse" />
              <div className="h-64 rounded-2xl bg-accent animate-pulse" />
            </div>
          </div>
        )}

        {!loading && data && data.rows.length === 0 && (
          <div className="surface-panel rounded-2xl p-12 text-center text-muted-foreground space-y-2">
            <span className="w-12 h-12 rounded-2xl bg-muted grid place-items-center mx-auto">
              <FileBarChart className="w-6 h-6 opacity-50" />
            </span>
            <div className="font-semibold text-base text-foreground">Sem lançamentos neste período</div>
            <div className="text-sm max-w-md mx-auto">
              Nenhum pedido foi lançado pelas unidades em {data.period.label}
              {sel.size > 0 ? " para as unidades selecionadas" : ""}. Experimente trocar o mês ou abrir a visão Semestral / Anual.
            </div>
          </div>
        )}

        {!loading && data && data.rows.length > 0 && (
          <>
            {/* ── 4 KPIs animados ─────────────────────────────────────────── */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-rep="cards">
              <div className="surface-panel rounded-2xl p-4 space-y-1">
                <div className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-primary" /> Custo total estimado
                </div>
                <div className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
                  <AnimatedNumber value={data.totals.custo} format={(n) => fmtMoney(Math.round(n * 100) / 100)} />
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {data.period.semanasComDados} sem. · {data.period.diasLetivos} dias letivos
                  {data.period.abertas > 0 && (
                    <span className="text-amber-700 dark:text-amber-400 font-medium"> ({data.period.abertas} aberta)</span>
                  )}
                </div>
              </div>

              <div className="surface-panel rounded-2xl p-4 space-y-1">
                <div className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <CalendarDays className="w-3.5 h-3.5 text-primary" /> Custo por aluno/dia
                </div>
                <div className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
                  {data.totals.custoAlunoDia === null
                    ? "—"
                    : <AnimatedNumber value={data.totals.custoAlunoDia} format={(n) => fmtMoney3(n)} />}
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {data.totals.alunos.toLocaleString("pt-BR")} alunos atendidos
                </div>
              </div>

              <div className="surface-panel rounded-2xl p-4 space-y-1">
                <div className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <UtensilsCrossed className="w-3.5 h-3.5 text-primary" /> Custo por refeição
                </div>
                <div className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
                  {data.totals.custoRefeicao === null
                    ? "—"
                    : <AnimatedNumber value={data.totals.custoRefeicao} format={(n) => fmtMoney3(n)} />}
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {data.totals.refeicoes.toLocaleString("pt-BR")} refeições no período
                </div>
              </div>

              <div className="surface-panel rounded-2xl p-4 space-y-1">
                <div className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-primary" /> Média por {mediaLabel}
                </div>
                <div className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
                  <AnimatedNumber value={custoMedio} format={(n) => fmtMoney(Math.round(n * 100) / 100)} />
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {data.timeCols.length} {data.timeCols.length === 1 ? (type === "month" ? "semana" : "mês") : (type === "month" ? "semanas" : "meses")} com dados
                </div>
              </div>
            </div>

            {/* ── Categorias (cor estável + animação) + Tendência ────────── */}
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="surface-panel rounded-2xl overflow-hidden flex flex-col" data-rep="categorias">
                <div className="flex items-center gap-2 px-5 py-3.5 border-b border-border/80 bg-muted/20">
                  <LayoutGrid className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-bold tracking-tight">Investimento por categoria</h3>
                  <span className="text-xs text-muted-foreground ml-auto">
                    % do custo total
                  </span>
                </div>
                <div className="p-5 space-y-3.5 flex-1">
                  {data.byCategory.map((c, idx) => {
                    const tone = catTone(c.category);
                    const pctWidth = Math.max(2, (c.value / maxCat) * 100);
                    return (
                      <div key={c.category} data-rep="catbar" className="group">
                        <div className="flex items-baseline justify-between gap-2 text-xs mb-1.5">
                          <span className="font-semibold min-w-0 truncate" title={`${c.category}${c.top ? ` — principal item: ${c.top}` : ""}`}>
                            <CatDot cat={c.category} className="mr-1.5" />
                            {c.category}
                            <span className="text-muted-foreground font-normal"> · {c.itens} it.</span>
                            {c.top && (
                              <span className="text-muted-foreground font-normal hidden sm:inline"> · {c.top}</span>
                            )}
                          </span>
                          <span className="font-mono tabular-nums shrink-0">
                            <strong className="text-foreground">{fmtMoney(c.value)}</strong>
                            <span className="text-muted-foreground"> · {c.pct.toFixed(1)}%</span>
                          </span>
                        </div>
                        <div className="h-2 bg-muted rounded-full overflow-hidden">
                          <motion.div
                            initial={{ scaleX: 0 }}
                            animate={{ scaleX: pctWidth / 100 }}
                            transition={{ duration: 0.45, delay: Math.min(idx * 0.04, 0.25), ease: [0.16, 1, 0.3, 1] }}
                            style={{ transformOrigin: "left" }}
                            className={cn("h-full w-full rounded-full opacity-85 group-hover:opacity-100 transition-opacity", tone.dot)}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="surface-panel rounded-2xl overflow-hidden flex flex-col" data-rep="tendencia">
                <div className="flex items-center gap-2 px-5 py-3.5 border-b border-border/80 bg-muted/20">
                  <TrendingUp className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-bold tracking-tight">{trendTitle}</h3>
                  <span className="text-xs text-muted-foreground ml-auto">custo estimado (R$)</span>
                </div>
                <div className="p-5 flex-1 flex flex-col justify-end">
                  <div className="relative flex items-end gap-3 h-48 pt-6">
                    {/* Linhas-guia sutis */}
                    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-6 bottom-6 flex flex-col justify-between">
                      <div className="border-t border-dashed border-border/70" />
                      <div className="border-t border-dashed border-border/50" />
                      <div className="border-t border-border/80" />
                    </div>

                    {data.timeCols.map((tc, idx) => {
                      const heightPct = Math.max((tc.custo / maxTrend) * 100, 3);
                      return (
                        <div key={tc.key} className="group relative z-10 flex-1 min-w-0 flex flex-col items-center gap-1.5 h-full justify-end">
                          <span className="font-mono text-[10px] font-semibold text-muted-foreground group-hover:text-foreground tabular-nums truncate w-full text-center transition-colors" title={fmtMoney(tc.custo)}>
                            {fmtMoney(tc.custo)}
                          </span>
                          <div className="w-full flex-1 flex items-end justify-center">
                            <motion.div
                              initial={{ scaleY: 0 }}
                              animate={{ scaleY: 1 }}
                              transition={{ duration: 0.45, delay: Math.min(idx * 0.05, 0.3), ease: [0.16, 1, 0.3, 1] }}
                              style={{ height: `${heightPct}%`, transformOrigin: "bottom" }}
                              className="w-full max-w-14 rounded-t-lg bg-primary/80 group-hover:bg-primary transition-colors shadow-xs"
                              title={`${tc.label}: ${fmtMoney(tc.custo)}`}
                            />
                          </div>
                          <span className="font-mono text-[11px] font-medium text-muted-foreground truncate w-full text-center">
                            {tc.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            </div>

            {/* ── Ranking de unidades ─────────────────────────────────────── */}
            <section className="surface-panel rounded-2xl overflow-hidden" data-rep="ranking">
              <div className="flex flex-wrap items-center gap-2 px-5 py-3.5 border-b border-border/80 bg-muted/20">
                <School className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-bold tracking-tight">Ranking de unidades por gasto</h3>
                <span className="text-xs text-muted-foreground ml-auto font-mono">
                  {data.bySchool.length} unidades
                </span>
              </div>
              <div className="overflow-auto thin-scroll max-h-[28rem]">
                <table className="text-sm tabular-nums w-full border-collapse" style={{ minWidth: isYear ? 980 : 760 }}>
                  <thead className="sticky top-0 bg-muted z-10">
                    <tr className="text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
                      <th className="text-left px-3.5 py-2.5">#</th>
                      <th className="text-left px-3 py-2.5">
                        <SortBtn label="Unidade" sortKey="name" active={rankSort.key === "name"} dir={rankSort.dir} onClick={() => clickRank("name", 1)} />
                      </th>
                      <th className="text-right px-3 py-2.5">
                        <SortBtn label="Alunos" sortKey="students" active={rankSort.key === "students"} dir={rankSort.dir} onClick={() => clickRank("students")} />
                      </th>
                      <th className="text-right px-3 py-2.5">
                        <SortBtn label="Dias" sortKey="dias" active={rankSort.key === "dias"} dir={rankSort.dir} onClick={() => clickRank("dias")} />
                      </th>
                      <th className="text-right px-3 py-2.5">
                        <SortBtn label="Itens" sortKey="itens" active={rankSort.key === "itens"} dir={rankSort.dir} onClick={() => clickRank("itens")} />
                      </th>
                      {isYear && (
                        <th className="text-right px-3 py-2.5">
                          <SortBtn label="Custo 1º sem" sortKey="custoSem1" active={rankSort.key === "custoSem1"} dir={rankSort.dir} onClick={() => clickRank("custoSem1")} />
                        </th>
                      )}
                      {isYear && (
                        <th className="text-right px-3 py-2.5">
                          <SortBtn label="Custo 2º sem" sortKey="custoSem2" active={rankSort.key === "custoSem2"} dir={rankSort.dir} onClick={() => clickRank("custoSem2")} />
                        </th>
                      )}
                      <th className="text-right px-3 py-2.5 bg-primary/10 text-primary">
                        <SortBtn label="Custo total" sortKey="custo" active={rankSort.key === "custo"} dir={rankSort.dir} onClick={() => clickRank("custo")} />
                      </th>
                      <th className="text-right px-3 py-2.5">
                        <SortBtn label="R$/aluno-dia" sortKey="custoAlunoDia" active={rankSort.key === "custoAlunoDia"} dir={rankSort.dir} onClick={() => clickRank("custoAlunoDia")} />
                      </th>
                      <th className="text-right px-3 py-2.5">
                        <SortBtn label="R$/refeição" sortKey="custoRefeicao" active={rankSort.key === "custoRefeicao"} dir={rankSort.dir} onClick={() => clickRank("custoRefeicao")} />
                      </th>
                      <th className="text-right px-3.5 py-2.5">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schoolsSorted.map((s, i) => {
                      const meta = phaseOf(s.phase);
                      const pct = data.totals.custo > 0 ? (s.custo / data.totals.custo) * 100 : 0;
                      return (
                        <tr
                          key={s.schoolId}
                          onClick={() => { resetSorts(); setSel(new Set([s.schoolId])); }}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); resetSorts(); setSel(new Set([s.schoolId])); } }}
                          tabIndex={0}
                          role="button"
                          className="border-b border-border/60 hover:bg-accent/50 cursor-pointer transition-colors"
                          title={`Ver relatório detalhado de ${s.name}`}
                        >
                          <td className="px-3.5 py-2 font-mono text-xs text-muted-foreground">{i + 1}</td>
                          <td className="px-3 py-2 font-medium text-xs whitespace-nowrap">
                            <span className={cn("w-2 h-2 rounded-full inline-block mr-2 align-middle", meta.dot)} />
                            {s.name}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-xs text-muted-foreground">{s.isProduction ? "—" : s.students}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs text-muted-foreground">{s.dias}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs text-muted-foreground">{s.itens}</td>
                          {isYear && <td className="px-3 py-2 text-right font-mono text-xs text-muted-foreground">{fmtMoney(s.custoSem1)}</td>}
                          {isYear && <td className="px-3 py-2 text-right font-mono text-xs text-muted-foreground">{fmtMoney(s.custoSem2)}</td>}
                          <td className="px-3 py-2 text-right font-mono text-xs font-bold bg-primary/[0.05]">{fmtMoney(s.custo)}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs">{s.custoAlunoDia === null ? "—" : fmtMoney3(s.custoAlunoDia)}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs">{s.custoRefeicao === null ? "—" : fmtMoney3(s.custoRefeicao)}</td>
                          <td className="px-3.5 py-2 text-right font-mono text-xs text-muted-foreground">{pct.toFixed(1)}%</td>
                        </tr>
                      );
                    })}
                    <tr className="bg-muted/50 font-semibold border-t border-border">
                      <td className="px-3.5 py-2" />
                      <td className="px-3 py-2 text-xs">TOTAL ({data.bySchool.length})</td>
                      <td className="px-3 py-2 text-right font-mono text-xs">{data.totals.alunos.toLocaleString("pt-BR")}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs">{data.period.diasLetivos}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs">{data.rows.length}</td>
                      {isYear && <td className="px-3 py-2 text-right font-mono text-xs">{fmtMoney(data.totals.custoSem1)}</td>}
                      {isYear && <td className="px-3 py-2 text-right font-mono text-xs">{fmtMoney(data.totals.custoSem2)}</td>}
                      <td className="px-3 py-2 text-right font-mono text-xs text-primary bg-primary/10">{fmtMoney(data.totals.custo)}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs">
                        {data.totals.custoAlunoDia === null ? "—" : fmtMoney3(data.totals.custoAlunoDia)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs">
                        {data.totals.custoRefeicao === null ? "—" : fmtMoney3(data.totals.custoRefeicao)}
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono text-xs">100%</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            {/* ── Por produto (× semana no mensal, × mês no semestral/anual) ── */}
            <section className="surface-panel rounded-2xl overflow-hidden" data-rep="produtos">
              <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-b border-border/80 bg-muted/20">
                <LayoutGrid className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-bold tracking-tight">
                  Por produto — {type === "month" ? "por semana" : "por mês"}
                </h3>
                <span className="text-[11px] text-muted-foreground hidden lg:inline ml-auto">
                  clique no título da coluna para ordenar
                </span>
                {prodSort && (
                  <button
                    type="button"
                    data-rep="prod-reset"
                    onClick={() => setProdSort(null)}
                    title="Voltar à ordem padrão (agrupada por categoria)"
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border bg-background text-xs font-medium hover:bg-accent"
                  >
                    <X className="w-3 h-3" /> ordenação
                  </button>
                )}
                <div className={cn("relative", !prodSort && "ml-auto")}>
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar produto…"
                    className="h-8 w-52 pl-8 text-xs bg-background"
                  />
                </div>
              </div>
              <div className="overflow-auto thin-scroll max-h-[62vh]">
                <table className="text-sm tabular-nums w-full border-separate border-spacing-0" style={{ minWidth: 240 + data.timeCols.length * 84 }}>
                  <thead className="sticky top-0 bg-muted z-20">
                    <tr className="text-[11px] uppercase tracking-wider text-muted-foreground">
                      <th className="text-left px-3.5 py-2.5 sticky left-0 bg-muted z-30 min-w-52 border-b border-r border-border">
                        <SortBtn label="Produto" sortKey="name" active={prodSort?.key === "name"} dir={prodSort?.dir} onClick={() => clickProd("name", 1)} />
                      </th>
                      <th className="px-2 py-2.5 border-b border-border">un.</th>
                      {data.timeCols.map((tc, i) => (
                        <th key={tc.key} className="px-2 py-2.5 whitespace-nowrap border-b border-border">
                          <SortBtn
                            label={tc.label}
                            sortKey={`t${i}`}
                            active={prodSort?.key === `t${i}`}
                            dir={prodSort?.dir}
                            onClick={() => clickProd(`t${i}`)}
                          />
                        </th>
                      ))}
                      {isYear && (
                        <th className="px-2 py-2.5 whitespace-nowrap border-b border-border">
                          <SortBtn label="1º sem" sortKey="sem1" active={prodSort?.key === "sem1"} dir={prodSort?.dir} onClick={() => clickProd("sem1")} />
                        </th>
                      )}
                      {isYear && (
                        <th className="px-2 py-2.5 whitespace-nowrap border-b border-border">
                          <SortBtn label="2º sem" sortKey="sem2" active={prodSort?.key === "sem2"} dir={prodSort?.dir} onClick={() => clickProd("sem2")} />
                        </th>
                      )}
                      <th className="px-3 py-2.5 text-right bg-primary/10 text-primary border-b border-border">
                        <SortBtn label="TOTAL" sortKey="total" active={prodSort?.key === "total"} dir={prodSort?.dir} onClick={() => clickProd("total")} />
                      </th>
                      <th className="px-3 py-2.5 text-right border-b border-border">
                        <SortBtn label="custo est." sortKey="value" active={prodSort?.key === "value"} dir={prodSort?.dir} onClick={() => clickProd("value")} />
                      </th>
                      <th className="px-3.5 py-2.5 text-right border-b border-border">
                        <SortBtn label="R$/un" sortKey="avgPrice" active={prodSort?.key === "avgPrice"} dir={prodSort?.dir} onClick={() => clickProd("avgPrice")} />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {prodRows
                      ? prodRows.map((r) => (
                        <tr key={r.productId} className="hover:bg-muted/30 transition-colors">
                          <td className="px-3.5 py-2 sticky left-0 bg-card z-10 font-medium text-xs border-b border-r border-border/60">
                            {r.name}
                            <span className={cn("ml-1.5 text-[10px] rounded px-1 py-px",
                              r.origin === "AF" ? "bg-emerald-600/12 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground")}>
                              {r.origin === "AF" ? "AF" : "mercado"}
                            </span>
                            <span className="ml-1.5 text-[10px] text-muted-foreground">{r.category}</span>
                          </td>
                          <td className="px-2 py-2 text-center font-mono text-xs text-muted-foreground border-b border-border/60">{r.unit}</td>
                          {r.byTime.map((v, i) => (
                            <td key={i} className={cn("px-2 py-2 text-right font-mono text-xs border-b border-border/60", v === 0 && "text-muted-foreground/35")}>
                              {v > 0 ? fmtQty(v) : "·"}
                            </td>
                          ))}
                          {isYear && <td className="px-2 py-2 text-right font-mono text-xs text-muted-foreground border-b border-border/60">{r.sem1 > 0 ? fmtQty(r.sem1) : "·"}</td>}
                          {isYear && <td className="px-2 py-2 text-right font-mono text-xs text-muted-foreground border-b border-border/60">{r.sem2 > 0 ? fmtQty(r.sem2) : "·"}</td>}
                          <td className="px-3 py-2 text-right font-mono text-xs font-bold bg-primary/[0.05] border-b border-border/60">{fmtQty(r.total)}</td>
                          <td className="px-3 py-2 text-right font-mono text-xs text-muted-foreground border-b border-border/60">{fmtMoney(r.value)}</td>
                          <td className="px-3.5 py-2 text-right font-mono text-xs text-muted-foreground border-b border-border/60">{fmtMoney3(r.avgPrice)}</td>
                        </tr>
                      ))
                      : withCatGroups(rows).map((g) => (
                        <Fragment key={g.cat}>
                          <tr className={catRowWash(g.cat)}>
                            <td className={cn("px-3.5 py-1.5 sticky left-0 z-10 text-xs font-bold uppercase tracking-wide border-b border-r border-border/70 bg-card")}>
                              <span className="inline-flex items-center gap-1.5">
                                <CatDot cat={g.cat} /> {g.cat}
                              </span>
                            </td>
                            <td colSpan={prodCols - 1} className="px-3.5 py-1.5 text-right font-mono text-xs text-muted-foreground border-b border-border/70">
                              {g.rows.length} itens · {fmtMoney(g.rows.reduce((s, x) => s + x.value, 0))}
                            </td>
                          </tr>
                          {g.rows.map((r) => (
                            <tr key={r.productId} className="hover:bg-muted/30 transition-colors">
                              <td className="px-3.5 py-2 sticky left-0 bg-card z-10 font-medium text-xs border-b border-r border-border/60">
                                {r.name}
                                <span className={cn("ml-1.5 text-[10px] rounded px-1 py-px",
                                  r.origin === "AF" ? "bg-emerald-600/12 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground")}>
                                  {r.origin === "AF" ? "AF" : "mercado"}
                                </span>
                              </td>
                              <td className="px-2 py-2 text-center font-mono text-xs text-muted-foreground border-b border-border/60">{r.unit}</td>
                              {r.byTime.map((v, i) => (
                                <td key={i} className={cn("px-2 py-2 text-right font-mono text-xs border-b border-border/60", v === 0 && "text-muted-foreground/35")}>
                                  {v > 0 ? fmtQty(v) : "·"}
                                </td>
                              ))}
                              {isYear && <td className="px-2 py-2 text-right font-mono text-xs text-muted-foreground border-b border-border/60">{r.sem1 > 0 ? fmtQty(r.sem1) : "·"}</td>}
                              {isYear && <td className="px-2 py-2 text-right font-mono text-xs text-muted-foreground border-b border-border/60">{r.sem2 > 0 ? fmtQty(r.sem2) : "·"}</td>}
                              <td className="px-3 py-2 text-right font-mono text-xs font-bold bg-primary/[0.05] border-b border-border/60">{fmtQty(r.total)}</td>
                              <td className="px-3 py-2 text-right font-mono text-xs text-muted-foreground border-b border-border/60">{fmtMoney(r.value)}</td>
                              <td className="px-3.5 py-2 text-right font-mono text-xs text-muted-foreground border-b border-border/60">{fmtMoney3(r.avgPrice)}</td>
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* ── Produto × unidade (quantidades) ─────────────────────────── */}
            <section className="surface-panel rounded-2xl overflow-hidden" data-rep="matriz">
              <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-b border-border/80 bg-muted/20">
                <School className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-bold tracking-tight">Produto × unidade</h3>
                <span className="text-xs text-muted-foreground ml-auto">
                  quantidades por escola · última linha = custo estimado
                </span>
                {matSort && (
                  <button
                    type="button"
                    data-rep="mat-reset"
                    onClick={() => setMatSort(null)}
                    title="Voltar à ordem padrão (categoria → valor)"
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border bg-background text-xs font-medium hover:bg-accent"
                  >
                    <X className="w-3 h-3" /> ordenação
                  </button>
                )}
              </div>
              <div className="overflow-auto thin-scroll max-h-[62vh]">
                <table
                  className="text-sm tabular-nums w-full border-separate border-spacing-0"
                  style={{ minWidth: 220 + data.schools.length * 76 + 190 }}
                >
                  <thead className="sticky top-0 bg-muted z-20">
                    <tr className="text-[11px] uppercase tracking-wider text-muted-foreground">
                      <th className="text-left px-3.5 py-2.5 sticky left-0 bg-muted z-30 min-w-52 border-b border-r border-border">
                        <SortBtn label="Produto" sortKey="name" active={matSort?.key === "name"} dir={matSort?.dir} onClick={() => clickMat("name", 1)} />
                      </th>
                      {data.schools.map((s) => (
                        <th key={s.id} className="px-1.5 py-2.5 max-w-[76px] border-b border-border" title={s.name}>
                          <div className="flex items-center justify-center gap-1">
                            <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", phaseOf(s.phase).dot)} />
                            <SortBtn
                              label={shortSchool(s.name, 14)}
                              sortKey={s.id}
                              active={matSort?.key === s.id}
                              dir={matSort?.dir}
                              onClick={() => clickMat(s.id)}
                            />
                          </div>
                        </th>
                      ))}
                      <th className="px-3 py-2.5 text-right bg-primary/10 text-primary border-b border-border">
                        <SortBtn label="TOTAL" sortKey="total" active={matSort?.key === "total"} dir={matSort?.dir} onClick={() => clickMat("total")} />
                      </th>
                      <th className="px-3.5 py-2.5 text-right border-b border-border">
                        <SortBtn label="custo est." sortKey="value" active={matSort?.key === "value"} dir={matSort?.dir} onClick={() => clickMat("value")} />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(matRows ?? rows).map((r) => (
                      <tr key={r.productId} className="hover:bg-muted/30 transition-colors">
                        <td className="px-3.5 py-2 sticky left-0 bg-card z-10 font-medium text-xs whitespace-nowrap border-b border-r border-border/60">
                          {r.name}
                        </td>
                        {data.schools.map((s) => {
                          const q = r.bySchool[s.id];
                          return (
                            <td key={s.id} className={cn("px-1.5 py-2 text-right font-mono text-xs border-b border-border/60", !q && "text-muted-foreground/35")}>
                              {q ? fmtQty(q) : "·"}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-right font-mono text-xs font-bold bg-primary/[0.05] border-b border-border/60">{fmtQty(r.total)}</td>
                        <td className="px-3.5 py-2 text-right font-mono text-xs text-muted-foreground border-b border-border/60">{fmtMoney(r.value)}</td>
                      </tr>
                    ))}
                    <tr className="bg-muted/50 font-semibold">
                      <td className="px-3.5 py-2.5 sticky left-0 bg-muted z-10 text-xs uppercase tracking-wider border-t border-r border-border">
                        Custo estimado
                      </td>
                      {data.schools.map((s) => (
                        <td key={s.id} className="px-1.5 py-2.5 text-right font-mono text-xs border-t border-border">
                          {fmtMoney(data.bySchool.find((x) => x.schoolId === s.id)?.custo ?? 0)}
                        </td>
                      ))}
                      <td className="px-3.5 py-2.5 text-right font-mono text-xs text-primary bg-primary/10 border-t border-border" colSpan={2}>
                        {fmtMoney(data.totals.custo)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>

      {/* documento de impressão — A4 paisagem (mesma identidade do pedido) */}
      {data && createPortal(
        <PrintDoc data={data} selLabel={selLabel} />,
        document.body,
      )}
    </>
  );
}

// ─── documento de impressão (A4 PAISAGEM) ────────────────────────────────────
// Mesma identidade do pedido do fornecedor: brasão + po-head. Pode virar
// várias folhas (é um relatório) — as tabelas quebram naturalmente; a matriz
// produto × escola começa em folha nova para não nascer cortada ao meio.
function PrintDoc({ data, selLabel }: { data: ReportData; selLabel: string }) {
  const isYear = data.type === "year";
  const short = (n: string) => shortSchool(n, 34);
  // nº de colunas da tabela "por produto" (cabeçalho de categoria usa colspan)
  const nCols = 2 + data.timeCols.length + (isYear ? 2 : 0) + 2;
  // custo médio por coluna de tempo (semana no mensal, mês no semestral/anual)
  const custoMedio = data.timeCols.length > 0 ? data.totals.custo / data.timeCols.length : 0;
  const mediaLabel = data.type === "month" ? "por semana" : "por mês";

  // larguras da matriz (mesma régua do pedido: 283mm úteis em paisagem)
  const avail = 283 - 34 - 8 - 12 - 16; // produto + un + TOTAL + custo
  const colW = data.schools.length ? Math.min(18, avail / data.schools.length) : 8;
  const tblW = 34 + 8 + 12 + 16 + colW * data.schools.length;

  return (
    <div className="print-doc">
      {/* o relatório é mais largo que longo — paisagem, como o pedido */}
      <style>{`@media print { @page { size: A4 landscape; margin: 6mm 7mm; } }`}</style>
      <div style={{ padding: "1mm 0" }}>
        <div className="po-head">
          <img src="/brasao-lrv.png" alt="" className="po-brasao" />
          <div>
            <div className="po-pref">PREFEITURA MUNICIPAL DE LUCAS DO RIO VERDE</div>
            <div className="po-secret">Secretaria Municipal de Educação · Alimentação Escolar — MT</div>
            <div style={{ fontWeight: 700, fontSize: "12pt", marginTop: "1mm", letterSpacing: "0.3px" }}>
              RELATÓRIO DE CONSUMO — {data.period.label.toUpperCase()}
            </div>
          </div>
          <div className="po-right">
            <div style={{ fontWeight: 700 }}>{selLabel}</div>
            <div>{data.period.semanasComDados} semanas · {data.period.diasLetivos} dias letivos</div>
            {data.period.de && data.period.ate && <div>de {data.period.de} a {data.period.ate}</div>}
            <div>{data.totals.alunos.toLocaleString("pt-BR")} alunos · {data.totals.refeicoes.toLocaleString("pt-BR")} refeições</div>
          </div>
        </div>

        {/* resumo financeiro */}
        <table className="print-table" style={{ margin: "2mm 0 0" }}>
          <thead>
            <tr>
              <th>Custo estimado</th>
              {isYear && <th style={{ textAlign: "right" }}>1º semestre</th>}
              {isYear && <th style={{ textAlign: "right" }}>2º semestre</th>}
              <th style={{ textAlign: "right" }}>R$ / aluno-dia</th>
              <th style={{ textAlign: "right" }}>R$ / refeição</th>
              <th style={{ textAlign: "right" }}>Custo médio {mediaLabel}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="t-strong">{fmtMoney(data.totals.custo)}</td>
              {isYear && <td style={{ textAlign: "right" }}>{fmtMoney(data.totals.custoSem1)}</td>}
              {isYear && <td style={{ textAlign: "right" }}>{fmtMoney(data.totals.custoSem2)}</td>}
              <td style={{ textAlign: "right" }}>{data.totals.custoAlunoDia === null ? "—" : fmtMoney3(data.totals.custoAlunoDia)}</td>
              <td style={{ textAlign: "right" }}>{data.totals.custoRefeicao === null ? "—" : fmtMoney3(data.totals.custoRefeicao)}</td>
              <td style={{ textAlign: "right" }}>{fmtMoney(custoMedio)}</td>
            </tr>
          </tbody>
        </table>

        {/* 1. categorias */}
        <div style={{ fontWeight: 700, fontSize: "10pt", margin: "5mm 0 2mm" }}>1 · Investimento por categoria</div>
        <table className="print-table">
          <thead>
            <tr>
              <th>Categoria</th>
              <th style={{ textAlign: "right" }}>Itens usados</th>
              <th>Principal item</th>
              <th style={{ textAlign: "right" }}>Total</th>
              <th style={{ textAlign: "right" }}>% do total</th>
            </tr>
          </thead>
          <tbody>
            {data.byCategory.map((c) => (
              <tr key={c.category}>
                <td>{c.category}</td>
                <td style={{ textAlign: "right" }}>{c.itens}</td>
                <td>{c.top ?? "—"}</td>
                <td style={{ textAlign: "right" }} className="t-strong">{fmtMoney(c.value)}</td>
                <td style={{ textAlign: "right" }}>{c.pct.toFixed(1)}%</td>
              </tr>
            ))}
            <tr className="t-total">
              <td>TOTAL</td>
              <td style={{ textAlign: "right" }}>{data.rows.length}</td>
              <td />
              <td style={{ textAlign: "right" }}>{fmtMoney(data.totals.custo)}</td>
              <td style={{ textAlign: "right" }}>100%</td>
            </tr>
          </tbody>
        </table>

        {/* 2. ranking por escola */}
        <div style={{ fontWeight: 700, fontSize: "10pt", margin: "5mm 0 2mm" }}>2 · Ranking de unidades por gasto</div>
        <table className="print-table">
          <thead>
            <tr>
              <th style={{ width: "8mm" }}>#</th>
              <th>Unidade</th>
              <th style={{ textAlign: "right" }}>Alunos</th>
              <th style={{ textAlign: "right" }}>Dias</th>
              <th style={{ textAlign: "right" }}>Itens</th>
              {isYear && <th style={{ textAlign: "right" }}>Custo 1º sem</th>}
              {isYear && <th style={{ textAlign: "right" }}>Custo 2º sem</th>}
              <th style={{ textAlign: "right" }}>Custo total</th>
              <th style={{ textAlign: "right" }}>R$/aluno-dia</th>
              <th style={{ textAlign: "right" }}>R$/refeição</th>
              <th style={{ textAlign: "right" }}>%</th>
            </tr>
          </thead>
          <tbody>
            {data.bySchool.map((s, i) => (
              <tr key={s.schoolId}>
                <td>{i + 1}</td>
                <td>{s.name}</td>
                <td style={{ textAlign: "right" }}>{s.isProduction ? "—" : s.students}</td>
                <td style={{ textAlign: "right" }}>{s.dias}</td>
                <td style={{ textAlign: "right" }}>{s.itens}</td>
                {isYear && <td style={{ textAlign: "right" }}>{fmtMoney(s.custoSem1)}</td>}
                {isYear && <td style={{ textAlign: "right" }}>{fmtMoney(s.custoSem2)}</td>}
                <td style={{ textAlign: "right" }} className="t-strong">{fmtMoney(s.custo)}</td>
                <td style={{ textAlign: "right" }}>{s.custoAlunoDia === null ? "—" : fmtMoney3(s.custoAlunoDia)}</td>
                <td style={{ textAlign: "right" }}>{s.custoRefeicao === null ? "—" : fmtMoney3(s.custoRefeicao)}</td>
                <td style={{ textAlign: "right" }}>
                  {data.totals.custo > 0 ? ((s.custo / data.totals.custo) * 100).toFixed(1) : "0,0"}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* 3. por produto */}
        <div style={{ fontWeight: 700, fontSize: "10pt", margin: "5mm 0 2mm" }}>
          3 · Consumo por produto — {data.type === "month" ? "por semana" : "por mês"}
        </div>
        <table className="print-table">
          <thead>
            <tr>
              <th>Produto</th>
              <th style={{ textAlign: "center" }}>un.</th>
              {data.timeCols.map((tc) => (
                <th key={tc.key} style={{ textAlign: "right" }}>{tc.label}</th>
              ))}
              {isYear && <th style={{ textAlign: "right" }}>1º sem</th>}
              {isYear && <th style={{ textAlign: "right" }}>2º sem</th>}
              <th style={{ textAlign: "right" }}>TOTAL</th>
              <th style={{ textAlign: "right" }}>Custo est.</th>
            </tr>
          </thead>
          <tbody>
            {withCatGroups(data.rows).map((g) => (
              <Fragment key={g.cat}>
                <tr className="t-total">
                  <td colSpan={nCols}>{g.cat}</td>
                </tr>
                {g.rows.map((r) => (
                  <tr key={r.productId}>
                    <td>{r.name}</td>
                    <td style={{ textAlign: "center" }}>{r.unit}</td>
                    {r.byTime.map((v, i) => (
                      <td key={i} style={{ textAlign: "right" }}>{v > 0 ? fmtQty(v) : "—"}</td>
                    ))}
                    {isYear && <td style={{ textAlign: "right" }}>{r.sem1 > 0 ? fmtQty(r.sem1) : "—"}</td>}
                    {isYear && <td style={{ textAlign: "right" }}>{r.sem2 > 0 ? fmtQty(r.sem2) : "—"}</td>}
                    <td style={{ textAlign: "right" }} className="t-strong">{fmtQty(r.total)}</td>
                    <td style={{ textAlign: "right" }}>{fmtMoney(r.value)}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>

        {/* 4. matriz produto × escola — folga nova para nascer inteira */}
        <div className="page-break" />
        <div style={{ fontWeight: 700, fontSize: "10pt", margin: "0 0 2mm" }}>
          4 · Consumo por produto × unidade (quantidades)
        </div>
        <table className="po-matrix" style={{ width: `${tblW}mm` }}>
          <colgroup>
            <col style={{ width: "34mm" }} />
            <col style={{ width: "8mm" }} />
            {data.schools.map((s) => <col key={s.id} style={{ width: `${colW}mm` }} />)}
            <col style={{ width: "12mm" }} />
            <col style={{ width: "16mm" }} />
          </colgroup>
          <thead>
            <tr>
              <th className="po-th-left">Produto</th>
              <th style={{ textAlign: "center" }}>un.</th>
              {data.schools.map((s) => (
                <th key={s.id} className="po-vname" title={s.name}>{short(s.name)}</th>
              ))}
              <th style={{ textAlign: "right" }}>TOTAL</th>
              <th style={{ textAlign: "right" }}>Custo est.</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.productId}>
                <td className="po-td-left">{r.name}</td>
                <td style={{ textAlign: "center" }}>{r.unit}</td>
                {data.schools.map((s) => {
                  const q = r.bySchool[s.id];
                  return <td key={s.id} style={{ textAlign: "center" }}>{q ? fmtQty(q) : ""}</td>;
                })}
                <td className="po-col-total">{fmtQty(r.total)}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{fmtMoney(r.value)}</td>
              </tr>
            ))}
            <tr className="po-tr-total">
              <td className="po-td-left">CUSTO ESTIMADO (R$)</td>
              <td />
              {data.schools.map((s) => (
                <td key={s.id} style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                  {fmtMoney(data.bySchool.find((x) => x.schoolId === s.id)?.custo ?? 0)}
                </td>
              ))}
              <td colSpan={2} style={{ textAlign: "right", whiteSpace: "nowrap" }}>{fmtMoney(data.totals.custo)}</td>
            </tr>
          </tbody>
        </table>

        <div className="page-foot">
          <span>{data.rodape ?? "Valores estimados: quantidade × preço licitado."}</span>
          <span>LRV Alimenta — gerado em {new Date().toLocaleString("pt-BR")}</span>
        </div>
      </div>
    </div>
  );
}
