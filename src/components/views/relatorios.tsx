"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, fmtQty, fmtMoney } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { PHASE_ORDER, phaseOf } from "@/lib/phases";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  FileBarChart, LoaderCircle, FileSpreadsheet, Printer, School, LayoutGrid,
  Search, X, TrendingUp, Leaf, Wallet, CalendarDays, UtensilsCrossed, ChevronDown,
} from "lucide-react";

// Relatórios v0.11 — repaginação completa.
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
//   BÔNUS     · % Agricultura Familiar (mínimo legal 30% FNDE) — card + parte verde das barras
//            · custo por semana (mensal) / mês (semestral e anual)
//   Bugs corrigidos: colunas desalinhadas na tabela por semana; preços com
//   semestre errado no anual; "quantidade total" somando kg + un + L.

interface SchoolLite {
  id: string; name: string; phase: string;
  students: number; mealsPerDay: number; isProduction: boolean;
}
interface Row {
  productId: string; name: string; unit: string; category: string;
  origin: string; isStockable: boolean;
  total: number; value: number; avgPrice: number; sem1: number; sem2: number;
  byTime: number[]; bySchool: Record<string, number>;
}
interface SchoolAgg {
  schoolId: string; name: string; phase: string; isProduction: boolean;
  students: number; mealsPerDay: number; dias: number; itens: number;
  custo: number; custoSem1: number; custoSem2: number;
  custoAlunoDia: number | null; custoRefeicao: number | null;
}
interface CatAgg { category: string; value: number; pct: number; af: number; itens: number; top: string | null }
interface ReportData {
  type: "month" | "semester" | "year"; year: number; month: number; semester: number;
  period: {
    label: string; semanas: number; semanasComDados: number; abertas: number;
    diasLetivos: number; de: string | null; ate: string | null;
  };
  schools: SchoolLite[];
  totals: {
    custo: number; custoSem1: number; custoSem2: number; afValor: number; afPct: number;
    alunos: number; refeicoes: number; custoAlunoDia: number | null; custoRefeicao: number | null;
  };
  timeCols: { key: string; label: string; custo: number }[];
  byCategory: CatAgg[];
  bySchool: SchoolAgg[];
  rows: Row[];
  rodape?: string;
}

const MESES = ["", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

// abreviações das unidades (mesma receita do pedido impresso)
const SCHOOL_ABBR: [RegExp, string][] = [
  [/^EMEF /i, ""],
  [/^CMEI /i, ""],
  [/^Escola Municipal /i, "EM "],
  [/^Creche /i, "Cr. "],
  [/^Interior /i, "Int. "],
];
function shortSchool(name: string, max: number): string {
  let n = name.replace(/\s+/g, " ").trim();
  for (const [re, rep] of SCHOOL_ABBR) n = n.replace(re, rep);
  if (n.length <= max) return n;
  return n.slice(0, max - 1).trimEnd() + "…";
}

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

export function RelatoriosView() {
  const now = new Date();
  const [type, setType] = useState<"month" | "semester" | "year">("month");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(() => (now.getMonth() + 1 === 1 ? 2 : now.getMonth() + 1));
  const [semester, setSemester] = useState(() => ((now.getMonth() + 1) >= 8 ? 2 : 1));
  const [sel, setSel] = useState<Set<string>>(new Set()); // vazio = todas as unidades
  const [schools, setSchools] = useState<SchoolLite[]>([]);
  const [years, setYears] = useState<number[]>([now.getFullYear()]);
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");

  // catálogo de unidades (filtro) + anos disponíveis (do calendário real)
  useEffect(() => {
    api<{ schools: Record<string, unknown>[] }>("/api/schools")
      .then((r) => {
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
        const ys = [...new Set((r.weeks ?? []).map((w) => w.year))].sort((a, b) => b - a);
        if (!ys.includes(now.getFullYear())) ys.push(now.getFullYear());
        ys.sort((a, b) => b - a);
        setYears(ys);
      })
      .catch(() => {});
  }, []);

  const selKey = [...sel].sort().join(",");
  const load = async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ type, year: String(year) });
      if (type === "month") q.set("month", String(month));
      if (type === "semester") q.set("semester", String(semester));
      if (sel.size > 0) q.set("schoolIds", selKey);
      const r = await api<ReportData>(`/api/reports?${q.toString()}`);
      setData(r);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [type, year, month, semester, selKey]);

  const toggleSchool = (id: string) => {
    setSel((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const selLabel =
    sel.size === 0 ? `Todas as unidades (${schools.length})` :
    sel.size === 1 ? (schools.find((s) => s.id === [...sel][0])?.name ?? "1 unidade") :
    `${sel.size} unidades`;

  const rows = useMemo(() => {
    if (!data) return [];
    const t = search.trim().toLowerCase();
    return t ? data.rows.filter((r) => r.name.toLowerCase().includes(t)) : data.rows;
  }, [data, search]);

  const t = data?.totals;
  const isYear = type === "year";
  const trendTitle = type === "month" ? "Custo por semana" : "Custo por mês";
  const maxCat = Math.max(1, ...(data?.byCategory ?? []).map((c) => c.value));
  const maxTrend = Math.max(1, ...(data?.timeCols ?? []).map((x) => x.custo));

  // ── XLSX — 4 abas: produto (×tempo), produto × escola, ranking, categoria ──
  const exportXlsx = async () => {
    if (!data) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();

    const ws1 = XLSX.utils.aoa_to_sheet([
      [`Relatório de consumo — ${data.period.label} — ${selLabel}`],
      [`Valores estimados: quantidade × preço licitado · gerado em ${new Date().toLocaleString("pt-BR")}`],
      [],
      ["Produto", "Un", "Categoria", ...data.timeCols.map((x) => x.label), "TOTAL",
        ...(isYear ? ["1º sem", "2º sem"] : []), "Custo est. (R$)", "Preço médio (R$)"],
      ...data.rows.map((r) => [
        r.name, r.unit, r.category, ...r.byTime.map((v) => v), r.total,
        ...(isYear ? [r.sem1, r.sem2] : []), Number(r.value.toFixed(2)), Number(r.avgPrice.toFixed(3)),
      ]),
    ]);
    XLSX.utils.book_append_sheet(wb, ws1, "Por produto");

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
        ["CUSTO ESTIMADO (R$)", "",
          ...data.schools.map((s) => Number((data.bySchool.find((x) => x.schoolId === s.id)?.custo ?? 0).toFixed(2))),
          Number(data.totals.custo.toFixed(2)), ""],
      ]);
      XLSX.utils.book_append_sheet(wb, ws2, "Produto × escola");
    }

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
        s.custoAlunoDia === null ? "—" : Number(s.custoAlunoDia.toFixed(3)),
        s.custoRefeicao === null ? "—" : Number(s.custoRefeicao.toFixed(3)),
        Number(((data.totals.custo > 0 ? s.custo / data.totals.custo : 0) * 100).toFixed(1)),
      ]),
    ]);
    XLSX.utils.book_append_sheet(wb, ws3, "Por escola");

    const ws4 = XLSX.utils.aoa_to_sheet([
      [`Investimento por categoria — ${data.period.label}`],
      [],
      ["Categoria", "Itens usados", "Agricultura Familiar (R$)", "Total (R$)", "% do total"],
      ...data.byCategory.map((c) => [
        c.category, c.itens, Number(c.af.toFixed(2)), Number(c.value.toFixed(2)), Number(c.pct.toFixed(1)),
      ]),
      ["TOTAL", "", Number(data.totals.afValor.toFixed(2)), Number(data.totals.custo.toFixed(2)), 100],
    ]);
    XLSX.utils.book_append_sheet(wb, ws4, "Por categoria");

    const fname = `relatorio-consumo-${data.period.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.xlsx`;
    XLSX.writeFile(wb, fname);
    toast.success("XLSX exportado");
  };

  const doPrint = () => setTimeout(() => window.print(), 100);

  // colunas da tabela de produto (o cabeçalho usa a MESMA lista canônica da API):
  // produto + un + timeCols (+ 1º/2º sem no anual) + TOTAL + custo est. + R$/un
  const prodCols = (data?.timeCols.length ?? 0) + 5 + (isYear ? 2 : 0);

  return (
    <>
      <div className="p-4 sm:p-6 max-w-[1600px] mx-auto space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <h1 className="text-2xl font-bold tracking-tight">Relatórios</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Consumo e custo por item, categoria e escola — mensal, semestral e anual. Valores estimados pelo preço licitado.
            </p>
          </div>
          <Button variant="outline" onClick={exportXlsx} disabled={!data || data.rows.length === 0}>
            <FileSpreadsheet className="w-4 h-4" /> XLSX
          </Button>
          <Button variant="outline" onClick={doPrint} disabled={!data || data.rows.length === 0}>
            <Printer className="w-4 h-4" /> Imprimir
          </Button>
        </div>

        {/* filtros: período + unidades (1, várias ou todas) */}
        <div className="flex flex-wrap gap-2 items-center">
          <Tabs value={type} onValueChange={(v) => setType(v as typeof type)}>
            <TabsList>
              <TabsTrigger value="month">Mensal</TabsTrigger>
              <TabsTrigger value="semester">Semestral</TabsTrigger>
              <TabsTrigger value="year">Anual</TabsTrigger>
            </TabsList>
          </Tabs>
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-24 h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              {years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
            </SelectContent>
          </Select>
          {type === "month" && (
            <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
              <SelectTrigger className="w-36 h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MESES.slice(2).map((m, i) => <SelectItem key={m} value={String(i + 2)}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {type === "semester" && (
            <Select value={String(semester)} onValueChange={(v) => setSemester(Number(v))}>
              <SelectTrigger className="w-40 h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1º semestre (fev–jul)</SelectItem>
                <SelectItem value="2">2º semestre (ago–dez)</SelectItem>
              </SelectContent>
            </Select>
          )}
          <div className="h-6 w-px bg-border mx-1 hidden sm:block" />
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" className="h-9 max-w-[320px]" data-rep="school-select">
                <School className="w-4 h-4 shrink-0" />
                <span className="truncate">{selLabel}</span>
                <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 p-0" align="start">
              <div className="flex items-center justify-between px-3 py-2 border-b">
                <span className="text-sm font-semibold">Unidades</span>
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setSel(new Set())}>
                  todas
                </Button>
              </div>
              <div className="max-h-72 overflow-auto thin-scroll p-1">
                {schools.map((s) => {
                  const meta = phaseOf(s.phase);
                  return (
                    <label
                      key={s.id}
                      className="flex items-center gap-2.5 px-2 py-1.5 rounded hover:bg-accent cursor-pointer text-sm"
                    >
                      <Checkbox
                        checked={sel.has(s.id)}
                        onCheckedChange={() => toggleSchool(s.id)}
                        data-school={s.id}
                      />
                      <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", meta.dot)} />
                      <span className="flex-1 truncate">{s.name}</span>
                      <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                        {s.isProduction ? "produção" : `${s.students} alunos`}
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
              onClick={() => setSel(new Set())}
              className="inline-flex items-center gap-1 h-9 px-2.5 rounded-md border bg-muted/50 text-xs hover:bg-muted"
              title="Remover filtro de unidades"
            >
              <X className="w-3 h-3" /> filtro
            </button>
          )}
        </div>

        {loading && (
          <div className="p-8 grid place-items-center text-muted-foreground">
            <LoaderCircle className="w-6 h-6 animate-spin" />
          </div>
        )}

        {!loading && data && data.rows.length === 0 && (
          <Card>
            <CardContent className="p-10 text-center text-muted-foreground">
              <FileBarChart className="w-8 h-8 mx-auto mb-3 opacity-40" />
              <div className="font-medium text-foreground">Sem lançamentos neste período</div>
              <div className="text-sm mt-1">
                Nenhum pedido foi lançado pelas unidades em {data.period.label}
                {sel.size > 0 ? " para as unidades selecionadas" : ""}.
              </div>
            </CardContent>
          </Card>
        )}

        {!loading && data && data.rows.length > 0 && (
          <>
            {/* ── cards de resumo ─────────────────────────────────────────── */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-rep="cards">
              <Card><CardContent className="p-4">
                <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5" /> custo total estimado
                </div>
                <div className="text-2xl font-bold tabular-nums">{fmtMoney(data.totals.custo)}</div>
                {isYear && (
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    1º sem {fmtMoney(data.totals.custoSem1)} · 2º sem {fmtMoney(data.totals.custoSem2)}
                  </div>
                )}
                <div className="text-[11px] text-muted-foreground">qtd × preço licitado</div>
              </CardContent></Card>
              <Card><CardContent className="p-4">
                <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <CalendarDays className="w-3.5 h-3.5" /> custo por aluno/dia
                </div>
                <div className="text-2xl font-bold tabular-nums">
                  {data.totals.custoAlunoDia === null ? "—" : fmtMoney3(data.totals.custoAlunoDia)}
                </div>
                <div className="text-[11px] text-muted-foreground">custo ÷ (alunos × dias letivos)</div>
              </CardContent></Card>
              <Card><CardContent className="p-4">
                <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <UtensilsCrossed className="w-3.5 h-3.5" /> custo por refeição
                </div>
                <div className="text-2xl font-bold tabular-nums">
                  {data.totals.custoRefeicao === null ? "—" : fmtMoney3(data.totals.custoRefeicao)}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {data.totals.refeicoes.toLocaleString("pt-BR")} refeições no período
                </div>
              </CardContent></Card>
              <Card><CardContent className="p-4">
                <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <Leaf className="w-3.5 h-3.5" /> agricultura familiar
                </div>
                <div className="text-2xl font-bold tabular-nums">
                  {fmtMoney(data.totals.afValor)}
                </div>
                <div className="mt-1.5 relative h-2.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className={cn("h-full rounded-full", data.totals.afPct >= 30 ? "bg-emerald-600" : "bg-amber-500")}
                    style={{ width: `${Math.min(data.totals.afPct, 100)}%` }}
                  />
                </div>
                <div className={cn("text-[11px] mt-1 flex justify-between",
                  data.totals.afPct >= 30 ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400")}>
                  <span>{data.totals.afPct.toFixed(1)}% do total</span>
                  <span>mín. legal 30%</span>
                </div>
              </CardContent></Card>
              <Card><CardContent className="p-4">
                <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <FileBarChart className="w-3.5 h-3.5" /> período
                </div>
                <div className="font-bold">{data.period.label}</div>
                <div className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                  {data.period.semanasComDados} semanas com lançamento
                  {data.period.abertas > 0 && <span className="text-amber-600 dark:text-amber-400"> ({data.period.abertas} aberta(s))</span>}<br />
                  {data.period.diasLetivos} dias letivos · de {data.period.de} a {data.period.ate}
                </div>
              </CardContent></Card>
            </div>

            {/* ── categorias + tendência ──────────────────────────────────── */}
            <div className="grid gap-3 lg:grid-cols-2">
              <Card data-rep="categorias">
                <CardContent className="p-0">
                  <div className="flex items-center gap-2 px-4 py-2.5 border-b bg-muted/40">
                    <LayoutGrid className="w-4 h-4 text-primary" />
                    <span className="text-sm font-semibold">Investimento por categoria</span>
                    <span className="text-xs text-muted-foreground ml-auto">
                      verde = agricultura familiar
                    </span>
                  </div>
                  <div className="p-4 space-y-3">
                    {data.byCategory.map((c) => (
                      <div key={c.category}>
                        <div className="flex items-baseline justify-between gap-2 text-sm mb-1">
                          <span className="font-medium truncate" title={c.category}>
                            {c.category}
                            <span className="text-muted-foreground font-normal"> · {c.itens} itens</span>
                          </span>
                          <span className="tabular-nums shrink-0">
                            <b>{fmtMoney(c.value)}</b>
                            <span className="text-muted-foreground"> · {c.pct.toFixed(1)}%</span>
                          </span>
                        </div>
                        <div className="h-2.5 bg-muted rounded-full overflow-hidden flex">
                          <div
                            className="h-full bg-emerald-600"
                            style={{ width: `${(c.af / maxCat) * 100}%` }}
                            title={`AF: ${fmtMoney(c.af)}`}
                          />
                          <div
                            className="h-full bg-primary/70"
                            style={{ width: `${(Math.max(c.value - c.af, 0) / maxCat) * 100}%` }}
                            title={`Mercado: ${fmtMoney(c.value - c.af)}`}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card data-rep="tendencia">
                <CardContent className="p-0">
                  <div className="flex items-center gap-2 px-4 py-2.5 border-b bg-muted/40">
                    <TrendingUp className="w-4 h-4 text-primary" />
                    <span className="text-sm font-semibold">{trendTitle}</span>
                    <span className="text-xs text-muted-foreground ml-auto">custo estimado (R$)</span>
                  </div>
                  <div className="p-4">
                    <div className="flex items-end gap-2 h-40">
                      {data.timeCols.map((tc) => (
                        <div key={tc.key} className="flex-1 min-w-0 flex flex-col items-center gap-1 h-full justify-end">
                          <span className="text-[10px] font-medium tabular-nums truncate w-full text-center" title={fmtMoney(tc.custo)}>
                            {fmtMoney(tc.custo)}
                          </span>
                          <div
                            className="w-full max-w-16 rounded-t-md bg-primary/80 hover:bg-primary transition-colors"
                            style={{ height: `${Math.max((tc.custo / maxTrend) * 100, 2)}%` }}
                            title={`${tc.label}: ${fmtMoney(tc.custo)}`}
                          />
                          <span className="text-[10px] text-muted-foreground truncate w-full text-center">{tc.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* ── ranking de unidades ─────────────────────────────────────── */}
            <Card data-rep="ranking">
              <CardContent className="p-0">
                <div className="flex items-center gap-2 px-4 py-2.5 border-b bg-muted/40">
                  <School className="w-4 h-4 text-primary" />
                  <span className="text-sm font-semibold">Ranking de unidades por gasto</span>
                  <span className="text-xs text-muted-foreground ml-auto">
                    {data.bySchool.length} unidades · clique numa linha para ver só ela
                  </span>
                </div>
                <div className="overflow-auto thin-scroll max-h-[28rem]">
                  <table className="text-sm tabular-nums w-full" style={{ minWidth: isYear ? 980 : 760 }}>
                    <thead className="sticky top-0 bg-muted z-10">
                      <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                        <th className="text-left px-3 py-2">#</th>
                        <th className="text-left px-3 py-2">Unidade</th>
                        <th className="text-right px-3 py-2">Alunos</th>
                        <th className="text-right px-3 py-2">Dias</th>
                        <th className="text-right px-3 py-2">Itens</th>
                        {isYear && <th className="text-right px-3 py-2">Custo 1º sem</th>}
                        {isYear && <th className="text-right px-3 py-2">Custo 2º sem</th>}
                        <th className="text-right px-3 py-2 bg-primary/10">Custo total</th>
                        <th className="text-right px-3 py-2">R$/aluno-dia</th>
                        <th className="text-right px-3 py-2">R$/refeição</th>
                        <th className="text-right px-3 py-2">%</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.bySchool.map((s, i) => {
                        const meta = phaseOf(s.phase);
                        const pct = data.totals.custo > 0 ? (s.custo / data.totals.custo) * 100 : 0;
                        return (
                          <tr
                            key={s.schoolId}
                            onClick={() => setSel(new Set([s.schoolId]))}
                            className="border-b hover:bg-accent/50 cursor-pointer"
                            title={`Ver relatório detalhado de ${s.name}`}
                          >
                            <td className="px-3 py-1.5 text-xs text-muted-foreground">{i + 1}</td>
                            <td className="px-3 py-1.5 font-medium whitespace-nowrap">
                              <span className={cn("w-1.5 h-1.5 rounded-full inline-block mr-1.5", meta.dot)} />
                              {s.name}
                            </td>
                            <td className="px-3 py-1.5 text-right text-muted-foreground">{s.isProduction ? "—" : s.students}</td>
                            <td className="px-3 py-1.5 text-right text-muted-foreground">{s.dias}</td>
                            <td className="px-3 py-1.5 text-right text-muted-foreground">{s.itens}</td>
                            {isYear && <td className="px-3 py-1.5 text-right text-muted-foreground">{fmtMoney(s.custoSem1)}</td>}
                            {isYear && <td className="px-3 py-1.5 text-right text-muted-foreground">{fmtMoney(s.custoSem2)}</td>}
                            <td className="px-3 py-1.5 text-right font-bold bg-primary/5">{fmtMoney(s.custo)}</td>
                            <td className="px-3 py-1.5 text-right">{s.custoAlunoDia === null ? "—" : fmtMoney3(s.custoAlunoDia)}</td>
                            <td className="px-3 py-1.5 text-right">{s.custoRefeicao === null ? "—" : fmtMoney3(s.custoRefeicao)}</td>
                            <td className="px-3 py-1.5 text-right text-muted-foreground">{pct.toFixed(1)}%</td>
                          </tr>
                        );
                      })}
                      <tr className="border-b bg-muted/40 font-semibold">
                        <td className="px-3 py-1.5" />
                        <td className="px-3 py-1.5">TOTAL ({data.bySchool.length})</td>
                        <td className="px-3 py-1.5 text-right">{data.totals.alunos.toLocaleString("pt-BR")}</td>
                        <td className="px-3 py-1.5 text-right">{data.period.diasLetivos}</td>
                        <td className="px-3 py-1.5 text-right">{data.rows.length}</td>
                        {isYear && <td className="px-3 py-1.5 text-right">{fmtMoney(data.totals.custoSem1)}</td>}
                        {isYear && <td className="px-3 py-1.5 text-right">{fmtMoney(data.totals.custoSem2)}</td>}
                        <td className="px-3 py-1.5 text-right bg-primary/10">{fmtMoney(data.totals.custo)}</td>
                        <td className="px-3 py-1.5 text-right">
                          {data.totals.custoAlunoDia === null ? "—" : fmtMoney3(data.totals.custoAlunoDia)}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          {data.totals.custoRefeicao === null ? "—" : fmtMoney3(data.totals.custoRefeicao)}
                        </td>
                        <td className="px-3 py-1.5 text-right">100%</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>

            {/* ── por produto (× semana no mensal, × mês no semestral/anual) ── */}
            <Card data-rep="produtos">
              <CardContent className="p-0">
                <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b bg-muted/40">
                  <LayoutGrid className="w-4 h-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">
                    Por produto — {type === "month" ? "por semana" : "por mês"}
                  </span>
                  <div className="relative ml-auto">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="buscar produto…"
                      className="h-8 w-52 pl-8 text-sm"
                    />
                  </div>
                </div>
                <div className="overflow-auto thin-scroll max-h-[62vh]">
                  <table className="text-sm tabular-nums" style={{ minWidth: 240 + data.timeCols.length * 84 }}>
                    <thead className="sticky top-0 bg-muted z-10">
                      <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                        <th className="text-left px-3 py-2 sticky left-0 bg-muted z-20 min-w-52">Produto</th>
                        <th className="px-2 py-2">un.</th>
                        {data.timeCols.map((tc) => (
                          <th key={tc.key} className="px-2 py-2 whitespace-nowrap">{tc.label}</th>
                        ))}
                        {isYear && <th className="px-2 py-2 whitespace-nowrap">1º sem</th>}
                        {isYear && <th className="px-2 py-2 whitespace-nowrap">2º sem</th>}
                        <th className="px-3 py-2 text-right bg-primary/10">TOTAL</th>
                        <th className="px-3 py-2 text-right">custo est.</th>
                        <th className="px-3 py-2 text-right">R$/un</th>
                      </tr>
                    </thead>
                    <tbody>
                      {withCatGroups(rows).map((g) => (
                        <Fragment key={g.cat}>
                          <tr className="bg-muted/60">
                            <td className="px-3 py-1.5 sticky left-0 bg-muted z-10 text-xs font-semibold uppercase tracking-wide">
                              {g.cat}
                            </td>
                            <td colSpan={prodCols - 1} className="px-3 py-1.5 text-right text-xs text-muted-foreground">
                              {g.rows.length} itens · {fmtMoney(g.rows.reduce((s, x) => s + x.value, 0))}
                            </td>
                          </tr>
                          {g.rows.map((r) => (
                            <tr key={r.productId} className="border-b">
                              <td className="px-3 py-1.5 sticky left-0 bg-card z-10 font-medium">
                                {r.name}
                                <span className={cn("ml-1.5 text-[10px] rounded px-1 py-px",
                                  r.origin === "AF" ? "bg-emerald-600/10 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground")}>
                                  {r.origin === "AF" ? "AF" : "mercado"}
                                </span>
                              </td>
                              <td className="px-2 py-1.5 text-center text-muted-foreground">{r.unit}</td>
                              {r.byTime.map((v, i) => (
                                <td key={i} className={cn("px-2 py-1.5 text-right", v === 0 && "text-muted-foreground/40")}>
                                  {v > 0 ? fmtQty(v) : "·"}
                                </td>
                              ))}
                              {isYear && <td className="px-2 py-1.5 text-right text-muted-foreground">{r.sem1 > 0 ? fmtQty(r.sem1) : "·"}</td>}
                              {isYear && <td className="px-2 py-1.5 text-right text-muted-foreground">{r.sem2 > 0 ? fmtQty(r.sem2) : "·"}</td>}
                              <td className="px-3 py-1.5 text-right font-bold bg-primary/5">{fmtQty(r.total)}</td>
                              <td className="px-3 py-1.5 text-right text-muted-foreground">{fmtMoney(r.value)}</td>
                              <td className="px-3 py-1.5 text-right text-muted-foreground">{fmtMoney3(r.avgPrice)}</td>
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>

            {/* ── produto × unidade (quantidades) ─────────────────────────── */}
            <Card data-rep="matriz">
              <CardContent className="p-0">
                <div className="flex items-center gap-2 px-4 py-2.5 border-b bg-muted/40">
                  <School className="w-4 h-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">Produto × unidade</span>
                  <span className="text-xs text-muted-foreground ml-auto">
                    quantidades por escola · última linha = custo estimado
                  </span>
                </div>
                <div className="overflow-auto thin-scroll max-h-[62vh]">
                  <table
                    className="text-sm tabular-nums"
                    style={{ minWidth: 220 + data.schools.length * 76 + 190 }}
                  >
                    <thead className="sticky top-0 bg-muted z-10">
                      <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                        <th className="text-left px-3 py-2 sticky left-0 bg-muted z-20 min-w-52">Produto</th>
                        {data.schools.map((s) => (
                          <th key={s.id} className="px-1.5 py-2 max-w-[76px]" title={s.name}>
                            <div className="flex items-center justify-center gap-1">
                              <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", phaseOf(s.phase).dot)} />
                              <span className="truncate">{shortSchool(s.name, 14)}</span>
                            </div>
                          </th>
                        ))}
                        <th className="px-3 py-2 text-right bg-primary/10">TOTAL</th>
                        <th className="px-3 py-2 text-right">custo est.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.productId} className="border-b">
                          <td className="px-3 py-1.5 sticky left-0 bg-card z-10 font-medium whitespace-nowrap">{r.name}</td>
                          {data.schools.map((s) => {
                            const q = r.bySchool[s.id];
                            return (
                              <td key={s.id} className={cn("px-1.5 py-1.5 text-right", !q && "text-muted-foreground/40")}>
                                {q ? fmtQty(q) : "·"}
                              </td>
                            );
                          })}
                          <td className="px-3 py-1.5 text-right font-bold bg-primary/5">{fmtQty(r.total)}</td>
                          <td className="px-3 py-1.5 text-right text-muted-foreground">{fmtMoney(r.value)}</td>
                        </tr>
                      ))}
                      <tr className="border-b bg-muted/40 font-semibold">
                        <td className="px-3 py-2 sticky left-0 bg-muted z-10 text-xs uppercase tracking-wide">Custo estimado</td>
                        {data.schools.map((s) => (
                          <td key={s.id} className="px-1.5 py-2 text-right text-xs">
                            {fmtMoney(data.bySchool.find((x) => x.schoolId === s.id)?.custo ?? 0)}
                          </td>
                        ))}
                        <td className="px-3 py-2 text-right bg-primary/10" colSpan={2}>{fmtMoney(data.totals.custo)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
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
              <th style={{ textAlign: "right" }}>Agricultura Familiar</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="t-strong">{fmtMoney(data.totals.custo)}</td>
              {isYear && <td style={{ textAlign: "right" }}>{fmtMoney(data.totals.custoSem1)}</td>}
              {isYear && <td style={{ textAlign: "right" }}>{fmtMoney(data.totals.custoSem2)}</td>}
              <td style={{ textAlign: "right" }}>{data.totals.custoAlunoDia === null ? "—" : fmtMoney3(data.totals.custoAlunoDia)}</td>
              <td style={{ textAlign: "right" }}>{data.totals.custoRefeicao === null ? "—" : fmtMoney3(data.totals.custoRefeicao)}</td>
              <td style={{ textAlign: "right" }}>{fmtMoney(data.totals.afValor)} ({data.totals.afPct.toFixed(1)}%)</td>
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
              <th style={{ textAlign: "right" }}>Agricultura Familiar</th>
              <th style={{ textAlign: "right" }}>Total</th>
              <th style={{ textAlign: "right" }}>% do total</th>
            </tr>
          </thead>
          <tbody>
            {data.byCategory.map((c) => (
              <tr key={c.category}>
                <td>{c.category}</td>
                <td style={{ textAlign: "right" }}>{c.itens}</td>
                <td style={{ textAlign: "right" }}>{fmtMoney(c.af)}</td>
                <td style={{ textAlign: "right" }} className="t-strong">{fmtMoney(c.value)}</td>
                <td style={{ textAlign: "right" }}>{c.pct.toFixed(1)}%</td>
              </tr>
            ))}
            <tr className="t-total">
              <td>TOTAL</td>
              <td style={{ textAlign: "right" }}>{data.rows.length}</td>
              <td style={{ textAlign: "right" }}>{fmtMoney(data.totals.afValor)}</td>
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
