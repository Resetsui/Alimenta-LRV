"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, fmtQty, fmtMoney } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FileBarChart, LoaderCircle, FileSpreadsheet, Printer, School, LayoutGrid } from "lucide-react";

interface Row {
  productId: string; name: string; unit: string; category: string; origin: string;
  licitName: string | null; isStockable: boolean;
  byWeek: { weekId: string; label: string; qty: number }[];
  total: number; value: number;
}
interface SchoolRow { schoolId: string; name: string; phase: string; itens: number; qty: number; value: number }
interface ReportData {
  type: string; year: number; month: number; semester: number;
  period: { label: string; semanas: number };
  includeValue: boolean;
  rows: Row[];
  bySchool: SchoolRow[];
  resumo: { entradas: number; quantidade: number };
  valorTotal: number | null;
}

const MESES = ["", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const ALL = "__all__";

export function RelatoriosView() {
  const [type, setType] = useState<"month" | "semester" | "year">("month");
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [semester, setSemester] = useState(1);
  const [schoolId, setSchoolId] = useState(ALL);
  const [schools, setSchools] = useState<{ id: string; name: string }[]>([]);
  const [value, setValue] = useState(false);
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api<{ schools: { id: string; name: string }[] }>("/api/schools").then((r) => setSchools(r.schools)).catch(() => {});
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ type: schoolId === ALL ? type : "school", year: String(year), value: value ? "1" : "0" });
      if (schoolId === ALL && type === "month") q.set("month", String(month));
      if (schoolId === ALL && type === "semester") q.set("semester", String(semester));
      if (schoolId !== ALL) q.set("schoolId", schoolId);
      const r = await api<ReportData>(`/api/reports?${q}`);
      setData(r);
    } catch (e) { toast.error((e as Error).message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [type, year, month, semester, schoolId, value]);

  const exportXlsx = async () => {
    if (!data) return;
    const XLSX = await import("xlsx");
    const aoa: (string | number)[][] = [
      [`Relatório ${data.period.label} — LRV Alimenta (quantidades)`],
      [],
      ["Produto", "Unidade", ...data.rows[0]?.byWeek.map((b) => b.label) ?? [], "TOTAL", ...(value ? ["Valor estimado"] : [])],
      ...data.rows.map((r) => [
        r.name, r.unit, ...r.byWeek.map((b) => b.qty), r.total, ...(value ? [Number(r.value.toFixed(2))] : []),
      ]),
      [],
      ["TOTAL", "", ...(data.rows[0]?.byWeek.map(() => "") ?? []),
        data.rows.reduce((s, r) => s + r.total, 0),
        ...(value ? [Number((data.valorTotal ?? 0).toFixed(2))] : [])],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Por produto");
    if (data.bySchool.length > 0) {
      const ws2 = XLSX.utils.aoa_to_sheet([
        [`Consumo por escola — ${data.period.label}`],
        [],
        ["Escola", "Itens lançados", "Quantidade total", ...(value ? ["Valor estimado"] : [])],
        ...data.bySchool.map((s) => [s.name, s.itens, s.qty, ...(value ? [Number(s.value.toFixed(2))] : [])]),
      ]);
      XLSX.utils.book_append_sheet(wb, ws2, "Por escola");
    }
    XLSX.writeFile(wb, `lrv-alimenta-${data.period.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.xlsx`);
    toast.success("XLSX exportado");
  };

  const doPrint = () => {
    setTimeout(() => window.print(), 100);
  };

  const years = [year - 1, year, year + 1].filter((v, i, a) => a.indexOf(v) === i);

  return (
    <>
      <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <h1 className="text-2xl font-bold tracking-tight">Relatórios</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Quanto cada escola consumiu — por mês, semestre, ano ou escola específica. XLSX e A4.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="val" checked={value} onCheckedChange={setValue} />
            <Label htmlFor="val" className="text-sm">valor estimado</Label>
          </div>
          <Button variant="outline" onClick={exportXlsx} disabled={!data}>
            <FileSpreadsheet className="w-4 h-4" /> XLSX
          </Button>
          <Button variant="outline" onClick={doPrint} disabled={!data}>
            <Printer className="w-4 h-4" /> Imprimir
          </Button>
        </div>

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
          <Select value={schoolId} onValueChange={setSchoolId}>
            <SelectTrigger className="w-60 h-9"><SelectValue /></SelectTrigger>
            <SelectContent className="max-h-72">
              <SelectItem value={ALL}>
                <span className="flex items-center gap-1.5"><LayoutGrid className="w-3.5 h-3.5" /> Todas as escolas (comparativo)</span>
              </SelectItem>
              {schools.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {loading && <div className="p-8 grid place-items-center text-muted-foreground"><LoaderCircle className="w-6 h-6 animate-spin" /></div>}

        {!loading && data && (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <Card><CardContent className="p-4">
                <div className="text-xs text-muted-foreground">período</div>
                <div className="font-bold">{data.period.label}</div>
                <div className="text-xs text-muted-foreground">{data.period.semanas} semanas</div>
              </CardContent></Card>
              <Card><CardContent className="p-4">
                <div className="text-xs text-muted-foreground">itens lançados</div>
                <div className="text-xl font-bold tabular-nums">{data.resumo.entradas}</div>
              </CardContent></Card>
              <Card><CardContent className="p-4">
                <div className="text-xs text-muted-foreground">quantidade total</div>
                <div className="text-xl font-bold tabular-nums">{fmtQty(data.resumo.quantidade)}</div>
              </CardContent></Card>
              {value && (
                <Card><CardContent className="p-4">
                  <div className="text-xs text-muted-foreground">valor estimado</div>
                  <div className="text-xl font-bold tabular-nums">{fmtMoney(data.valorTotal ?? 0)}</div>
                  <div className="text-[11px] text-muted-foreground">qtd × preço licitado (referência)</div>
                </CardContent></Card>
              )}
            </div>

            {/* comparativo por escola — modo "todas" */}
            {schoolId === ALL && data.bySchool.length > 0 && (
              <Card>
                <CardContent className="p-0">
                  <div className="flex items-center gap-2 px-4 py-2.5 border-b bg-muted/40">
                    <School className="w-4 h-4 text-primary" />
                    <span className="text-sm font-semibold">Consumo por escola</span>
                    <span className="text-xs text-muted-foreground ml-auto">
                      {data.bySchool.length} escolas · clique numa linha para ver só ela
                    </span>
                  </div>
                  <div className="overflow-auto thin-scroll max-h-80">
                    <table className="text-sm tabular-nums w-full" style={{ minWidth: 480 }}>
                      <thead className="sticky top-0 bg-muted">
                        <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                          <th className="text-left px-3 py-2">#</th>
                          <th className="text-left px-3 py-2">Escola</th>
                          <th className="text-right px-3 py-2">Itens</th>
                          <th className="text-right px-3 py-2">Quantidade</th>
                          {value && <th className="text-right px-3 py-2">Valor est.</th>}
                          <th className="text-right px-3 py-2 bg-primary/10">%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.bySchool.map((s, i) => {
                          const pct = data.resumo.quantidade > 0 ? (s.qty / data.resumo.quantidade) * 100 : 0;
                          return (
                            <tr
                              key={s.schoolId}
                              onClick={() => setSchoolId(s.schoolId)}
                              className="border-b hover:bg-accent/50 cursor-pointer"
                              title={`Ver relatório detalhado de ${s.name}`}
                            >
                              <td className="px-3 py-1.5 text-xs text-muted-foreground">{i + 1}</td>
                              <td className="px-3 py-1.5 font-medium">
                                {s.name}
                                {s.phase === "PRODUCAO" && <Badge className="ml-1.5 h-4 px-1 text-[9px] bg-muted text-muted-foreground" variant="secondary">produção</Badge>}
                              </td>
                              <td className="px-3 py-1.5 text-right text-muted-foreground">{s.itens}</td>
                              <td className="px-3 py-1.5 text-right font-semibold">{fmtQty(s.qty)}</td>
                              {value && <td className="px-3 py-1.5 text-right text-muted-foreground">{fmtMoney(s.value)}</td>}
                              <td className="px-3 py-1.5 text-right bg-primary/5 font-semibold">{pct.toFixed(1)}%</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* por produto × semana */}
            <Card>
              <CardContent className="p-0">
                <div className="flex items-center gap-2 px-4 py-2.5 border-b bg-muted/40">
                  <LayoutGrid className="w-4 h-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">
                    Por produto — {schoolId === ALL ? "todas as escolas" : "escola selecionada"}
                  </span>
                  {schoolId !== ALL && (
                    <Button size="sm" variant="ghost" className="h-7 ml-auto text-xs" onClick={() => setSchoolId(ALL)}>
                      ← voltar para todas
                    </Button>
                  )}
                </div>
                <div className="overflow-auto thin-scroll max-h-[62vh]">
                  <table className="text-sm tabular-nums" style={{ minWidth: 240 + (data.rows[0]?.byWeek.length ?? 0) * 90 }}>
                    <thead className="sticky top-0 bg-muted z-10">
                      <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                        <th className="text-left px-3 py-2 sticky left-0 bg-muted z-20 min-w-52">Produto</th>
                        <th className="px-2 py-2">un.</th>
                        {data.rows[0]?.byWeek.map((b) => (
                          <th key={b.weekId} className="px-2 py-2 whitespace-nowrap">{b.label.replace("Semana ", "")}</th>
                        ))}
                        <th className="px-3 py-2 text-right bg-primary/10">TOTAL</th>
                        {value && <th className="px-3 py-2 text-right">valor est.</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((r, i) => (
                        <tr key={r.productId} className={cn("border-b", i % 2 === 1 && "bg-muted/20")}>
                          <td className="px-3 py-1.5 sticky left-0 bg-card z-10 font-medium">
                            {r.name}
                            <span className={cn("ml-1.5 text-[10px] rounded px-1 py-px",
                              r.origin === "AF" ? "bg-emerald-600/10 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground")}>
                              {r.origin === "AF" ? "AF" : "mercado"}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-center text-muted-foreground">{r.unit}</td>
                          {r.byWeek.map((b) => (
                            <td key={b.weekId} className={cn("px-2 py-1.5 text-right", b.qty === 0 && "text-muted-foreground/40")}>
                              {b.qty > 0 ? fmtQty(b.qty) : "·"}
                            </td>
                          ))}
                          <td className="px-3 py-1.5 text-right font-bold bg-primary/5">{fmtQty(r.total)}</td>
                          {value && <td className="px-3 py-1.5 text-right text-muted-foreground">{fmtMoney(r.value)}</td>}
                        </tr>
                      ))}
                      {data.rows.length === 0 && (
                        <tr><td colSpan={9} className="p-8 text-center text-muted-foreground text-sm">
                          Sem lançamentos neste período. (2026 começa em outubro no seed.)
                        </td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {/* print doc — portal no body (o CSS de impressão esconde o app inteiro) */}
      {data && createPortal(
        <div className="print-doc">
          <div style={{ padding: "2mm 1mm" }}>
            <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "2px solid #000", paddingBottom: 6, marginBottom: 8 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: "13pt" }}>PREFEITURA DE LUCAS DO RIO VERDE</div>
                <div style={{ fontSize: "10pt" }}>Alimentação Escolar — Relatório de quantidades</div>
              </div>
              <div style={{ textAlign: "right", fontWeight: 700, fontSize: "13pt" }}>{data.period.label}</div>
            </div>
            {schoolId === ALL && data.bySchool.length > 0 && (
              <>
                <div style={{ fontWeight: 700, fontSize: "10pt", margin: "4mm 0 2mm" }}>Consumo por escola</div>
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Escola</th>
                      <th style={{ textAlign: "right" }}>Itens</th>
                      <th style={{ textAlign: "right" }}>Quantidade</th>
                      {value && <th style={{ textAlign: "right" }}>Valor est.</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.bySchool.map((s) => (
                      <tr key={s.schoolId}>
                        <td>{s.name}</td>
                        <td style={{ textAlign: "right" }}>{s.itens}</td>
                        <td style={{ textAlign: "right" }}>{fmtQty(s.qty)}</td>
                        {value && <td style={{ textAlign: "right" }}>{fmtMoney(s.value)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <div style={{ fontWeight: 700, fontSize: "10pt", margin: "5mm 0 2mm" }}>Por produto</div>
            <table className="print-table">
              <thead>
                <tr>
                  <th>Produto</th>
                  <th>un.</th>
                  {data.rows[0]?.byWeek.map((b) => <th key={b.weekId} style={{ textAlign: "right" }}>{b.label.replace("Semana ", "")}</th>)}
                  <th style={{ textAlign: "right" }}>TOTAL</th>
                  {value && <th style={{ textAlign: "right" }}>Valor est.</th>}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.productId}>
                    <td>{r.name}</td>
                    <td style={{ textAlign: "center" }}>{r.unit}</td>
                    {r.byWeek.map((b) => <td key={b.weekId} style={{ textAlign: "right" }}>{b.qty > 0 ? fmtQty(b.qty) : "—"}</td>)}
                    <td style={{ textAlign: "right", fontWeight: 700 }}>{fmtQty(r.total)}</td>
                    {value && <td style={{ textAlign: "right" }}>{fmtMoney(r.value)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: "6mm", fontSize: "9pt", display: "flex", justifyContent: "space-between" }}>
              <div>{data.resumo.entradas} itens · {data.period.semanas} semanas{value ? ` · valor estimado total ${fmtMoney(data.valorTotal ?? 0)}` : ""}</div>
              <div>LRV Alimenta — {new Date().toLocaleString("pt-BR")}</div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
