"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, useApp, fmtQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Card, CardContent } from "@/components/ui/card";
import {
  LoaderCircle, Star, AlertTriangle, ChevronRight, Search, Package,
  TrendingUp, Lock, Info,
} from "lucide-react";

interface ProductCol {
  id: string; name: string; unit: string; category: string; origin: string;
  isStockable: boolean; approvedBrand: string | null; licitName: string | null;
  suppliers: string[]; price: number; balance: number;
}
interface MatrixData {
  week: { id: string; label: string; status: string };
  products: ProductCol[];
  schools: { id: string; name: string; phase: string; isProduction: boolean; totalStudents: number; mealsPerDay: number }[];
  cells: Record<string, Record<string, number>>;
}

export function LancamentoView() {
  const me = useApp((s) => s.me);
  const activeWeekId = useApp((s) => s.activeWeekId);
  const activeSchoolId = useApp((s) => s.activeSchoolId);
  const setSchool = useApp((s) => s.setSchool);
  const weekLabel = useApp((s) => s.weekLabel);

  const [data, setData] = useState<MatrixData | null>(null);
  const [mySchoolIds, setMySchoolIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({}); // productId -> valor digitado
  const [savedFlash, setSavedFlash] = useState<Record<string, boolean>>({});
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const aboveIds = useRef<Set<string>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);

  // dados + atribuição
  useEffect(() => {
    (async () => {
      if (!activeWeekId) return;
      try {
        const r = await api<MatrixData>(`/api/entries?weekId=${activeWeekId}&matrix=1`);
        setData(r);
        if (!activeSchoolId && r.schools.length) setSchool(r.schools[0].id);
        const a = await api<{ assignments: { userId: string; schoolId: string }[] }>("/api/assignments");
        setMySchoolIds(new Set(a.assignments.filter((x) => x.userId === me?.id).map((x) => x.schoolId)));
      } catch (e) { toast.error((e as Error).message); }
    })();
  }, [activeWeekId, me?.id, activeSchoolId, setSchool, reloadKey]);

  const school = useMemo(() => data?.schools.find((s) => s.id === activeSchoolId) ?? null, [data, activeSchoolId]);

  // escolas ordenadas: minhas primeiro, depois alfabético
  const schoolsOrdered = useMemo(() => {
    if (!data) return [];
    return [...data.schools].sort((a, b) => {
      const am = mySchoolIds.has(a.id) ? 0 : 1;
      const bm = mySchoolIds.has(b.id) ? 0 : 1;
      return am - bm || a.name.localeCompare(b.name);
    });
  }, [data, mySchoolIds]);

  // produtos visíveis (busca) agrupados por categoria
  const visibleProducts = useMemo(() => {
    if (!data) return [];
    const term = search.trim().toLowerCase();
    return data.products.filter((p) => !term || p.name.toLowerCase().includes(term) || (p.licitName ?? "").toLowerCase().includes(term));
  }, [data, search]);

  const groups = useMemo(() => {
    const g = new Map<string, ProductCol[]>();
    for (const p of visibleProducts) {
      const arr = g.get(p.category) ?? [];
      arr.push(p);
      g.set(p.category, arr);
    }
    return [...g.entries()];
  }, [visibleProducts]);

  // carregar quantidades da escola ativa
  useEffect(() => {
    if (!data || !activeSchoolId) return;
    const cells = data.cells[activeSchoolId] ?? {};
    const raf = requestAnimationFrame(() => {
      setQty(Object.fromEntries(Object.entries(cells).map(([pid, q]) => [pid, q])));
      aboveIds.current = new Set();
      // foco automático no primeiro produto
      inputRefs.current.get(visibleProducts[0]?.id ?? "")?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [activeSchoolId, data, visibleProducts]);

  // salvar um item (auto-save ao sair do campo)
  const saveItem = useCallback(async (productId: number | string, value: number, prev: number) => {
    if (!activeWeekId || !activeSchoolId) return;
    if (value === prev) return;
    try {
      await api("/api/entries", {
        method: "POST",
        body: JSON.stringify({ weekId: activeWeekId, schoolId: activeSchoolId, productId, quantity: value }),
      });
      // atualiza matrix local
      setData((d) => {
        if (!d) return d;
        const cells = { ...d.cells };
        const row = { ...(cells[activeSchoolId] ?? {}) };
        if (value > 0) row[productId as string] = value; else delete row[productId as string];
        cells[activeSchoolId] = row;
        return { ...d, cells };
      });
      setSavedFlash((f) => ({ ...f, [productId as string]: true }));
      setTimeout(() => setSavedFlash((f) => ({ ...f, [productId as string]: false })), 900);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [activeWeekId, activeSchoolId]);

  const handleKey = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    const inputs = visibleProducts;
    if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = inputs[idx + 1];
      if (next) inputRefs.current.get(next.id)?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = inputs[idx - 1];
      if (prev) inputRefs.current.get(prev.id)?.focus();
    }
  };

  // itens acima do saldo na escola ativa
  const aboveList = useMemo(() => {
    if (!data) return [] as { id: string; name: string; qty: number; balance: number }[];
    return visibleProducts
      .filter((p) => (qty[p.id] ?? 0) > p.balance && p.balance >= 0)
      .map((p) => ({ id: p.id, name: p.name, qty: qty[p.id] ?? 0, balance: p.balance }));
  }, [visibleProducts, qty, data]);

  const toastAbove = (n: number) => {
    toast.warning(`${n} ${n === 1 ? "item acima do saldo" : "itens acima do saldo"}`, {
      description: "Lançado mesmo assim — o déficit aparece no fechamento.",
      action: { label: "Ver", onClick: () => document.getElementById("above-bar")?.scrollIntoView({ behavior: "smooth" }) },
      duration: 3200,
    });
  };

  const nextSchool = () => {
    const idx = schoolsOrdered.findIndex((s) => s.id === activeSchoolId);
    const next = schoolsOrdered[idx + 1] ?? schoolsOrdered[0];
    if (next) setSchool(next.id);
  };

  if (!activeWeekId) {
    return <Empty hint="Escolha uma semana no topo para lançar pedidos." />;
  }
  if (!data) {
    return <div className="p-8 grid place-items-center text-muted-foreground"><LoaderCircle className="w-6 h-6 animate-spin" /></div>;
  }
  if (data.week.status !== "ABERTA") {
    return (
      <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
        <Header title="Lançamento" sub={`${data.week.label} — ${data.week.status === "FECHADA" ? "fechada" : "enviada aos fornecedores"}`} />
        <Card>
          <CardContent className="p-8 flex flex-col items-center gap-3 text-center">
            <Lock className="w-8 h-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground max-w-md leading-relaxed">
              Esta semana está <b>{data.week.status === "FECHADA" ? "fechada" : "enviada"}</b>.
              {me?.role === "ADMIN"
                ? " Reabra (Cadastros › Calendário, com motivo) ou use lançamento extra em Impressos › Guias."
                : " Peça ao gestor para reabrir ou lançar extra."}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
      <Header title="Lançamento" sub={`${data.week.label} — digitação contínua: Enter e setas navegam; salva ao sair do campo`} />

      <Tabs defaultValue="escola">
        <div className="flex flex-wrap items-center gap-3">
          <TabsList>
            <TabsTrigger value="escola">Por escola</TabsTrigger>
            <TabsTrigger value="grade">Grade de conferência</TabsTrigger>
          </TabsList>
          <div className="relative ml-auto">
            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar produto…" className="pl-8 h-9 w-44 sm:w-56"
            />
          </div>
        </div>

        {/* ── MODO POR ESCOLA ─────────────────────────────────────────── */}
        <TabsContent value="escola" className="space-y-3 mt-3">
          {/* chips de escolas */}
          <div className="flex gap-2 overflow-x-auto thin-scroll pb-1 -mx-1 px-1">
            {schoolsOrdered.map((s) => {
              const count = Object.keys(data.cells[s.id] ?? {}).length;
              const mine = mySchoolIds.has(s.id);
              const active = s.id === activeSchoolId;
              return (
                <button
                  key={s.id}
                  onClick={() => setSchool(s.id)}
                  className={cn(
                    "shrink-0 h-9 pl-3 pr-2 rounded-full border flex items-center gap-1.5 text-sm transition-colors",
                    active ? "bg-primary text-primary-foreground border-primary font-semibold" : "hover:bg-accent"
                  )}
                >
                  {mine && <Star className="w-3 h-3 fill-current" />}
                  <span className="max-w-[11rem] truncate">{s.name}</span>
                  <span className={cn(
                    "text-[10px] font-bold rounded-full px-1.5 py-0.5 min-w-5",
                    active ? "bg-white/20" : count > 0 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
                  )}>{count}</span>
                </button>
              );
            })}
          </div>

          {school && (
            <Card>
              <CardContent className="p-0">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3 border-b">
                  <div className="font-bold tracking-tight text-lg">{school.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {school.phase === "PRODUCAO" ? "unidade de produção" : school.phase === "INFANTIL" ? "educação infantil" : "fundamental"}
                    {school.mealsPerDay > 0 && ` · ${school.mealsPerDay.toLocaleString("pt-BR")} refeições/dia`}
                  </div>
                  <div className="ml-auto text-xs text-muted-foreground">
                    {Object.keys(qty).filter((k) => (qty[k] ?? 0) > 0).length} itens lançados
                  </div>
                </div>

                <div className="max-h-[62vh] overflow-y-auto thin-scroll">
                  {groups.map(([cat, prods]) => (
                    <div key={cat}>
                      <div className="sticky top-0 z-10 bg-muted/80 backdrop-blur px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b">
                        {cat}
                      </div>
                      {prods.map((p) => {
                        const v = qty[p.id] ?? 0;
                        const above = v > p.balance;
                        const balanceStr = p.isStockable ? "estoque CD" : "licitado";
                        return (
                          <div
                            key={p.id}
                            id={`row-${p.id}`}
                            className={cn(
                              "flex items-center gap-3 px-4 py-1.5 border-b border-border/60",
                              above && "bg-destructive/10"
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium truncate" title={p.licitName ?? undefined}>
                                {p.name}
                                {p.licitName && p.licitName !== p.name && (
                                  <span className="ml-1.5 text-[11px] text-muted-foreground font-normal">({p.licitName})</span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                                <span>{p.unit}</span>
                                {p.suppliers.length > 0 && <span className="truncate max-w-[12rem]">{p.suppliers.join(" · ")}</span>}
                                {p.price > 0 && <span>ref. {p.price.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</span>}
                                {p.approvedBrand && <Badge variant="outline" className="h-4 px-1 text-[10px]">marca: {p.approvedBrand}</Badge>}
                              </div>
                            </div>
                            <div className={cn(
                              "text-right text-xs tabular-nums leading-tight shrink-0",
                              above ? "text-destructive font-semibold" : "text-muted-foreground"
                            )}>
                              <div>{p.isStockable ? "disp." : "saldo"}</div>
                              <div>{fmtQty(p.balance)} {p.unit} <span className="opacity-60">({balanceStr})</span></div>
                            </div>
                            <div className="w-28 shrink-0 relative">
                              <Input
                                ref={(el) => { if (el) inputRefs.current.set(p.id, el); else inputRefs.current.delete(p.id); }}
                                type="number" inputMode="decimal" min={0} step="any"
                                className={cn(
                                  "qty-input h-9 text-base font-semibold",
                                  above && "border-destructive bg-destructive text-destructive-foreground",
                                  savedFlash[p.id] && "border-primary"
                                )}
                                value={v === 0 ? "" : String(v)}
                                placeholder="—"
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => setQty((q) => ({ ...q, [p.id]: Number(e.target.value) || 0 }))}
                                onBlur={(e) => {
                                  const val = Math.max(0, Number(e.target.value) || 0);
                                  const prev = data.cells[activeSchoolId ?? ""]?.[p.id] ?? 0;
                                  if (val !== prev) {
                                    saveItem(p.id, val, prev);
                                    if (val > p.balance) {
                                      aboveIds.current.add(p.id);
                                      toastAbove(aboveList.length + 1);
                                    }
                                  }
                                }}
                                onKeyDown={(e) => handleKey(visibleProducts.indexOf(p), e)}
                              />
                              {savedFlash[p.id] && (
                                <span className="absolute -right-7 top-1/2 -translate-y-1/2 text-[10px] text-primary font-bold">✓</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  {visibleProducts.length === 0 && (
                    <div className="p-8 text-center text-sm text-muted-foreground">Nenhum produto encontrado.</div>
                  )}
                </div>

                {/* barra inferior */}
                <div id="above-bar" className={cn(
                  "flex flex-wrap items-center gap-3 px-4 py-2.5 border-t text-sm",
                  aboveList.length > 0 ? "bg-destructive/10" : "bg-muted/40"
                )}>
                  {aboveList.length > 0 ? (
                    <span className="flex items-center gap-2 text-destructive font-medium">
                      <AlertTriangle className="w-4 h-4" />
                      {aboveList.length} {aboveList.length === 1 ? "item acima do saldo" : "itens acima do saldo"}:
                      <span className="font-normal truncate max-w-[50%]">
                        {aboveList.slice(0, 3).map((a) => `${a.name} (${fmtQty(a.qty)}/${fmtQty(a.balance)})`).join("; ")}
                        {aboveList.length > 3 && ` +${aboveList.length - 3}`}
                      </span>
                    </span>
                  ) : (
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Package className="w-4 h-4" /> tudo dentro do saldo
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-2">
                    <span className="text-xs text-muted-foreground hidden sm:flex items-center gap-1">
                      <Info className="w-3.5 h-3.5" /> Enter/setas navegam
                    </span>
                    <Button size="sm" variant="outline" onClick={nextSchool}>
                      Próxima escola <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ── GRADE DE CONFERÊNCIA ────────────────────────────────────── */}
        <TabsContent value="grade" className="mt-3">
          <Card>
            <CardContent className="p-0">
              <div className="overflow-auto thin-scroll max-h-[72vh]">
                <table className="text-sm tabular-nums" style={{ minWidth: Math.max(680, 140 + data.schools.length * 92) }}>
                  <thead className="sticky top-0 z-10 bg-muted">
                    <tr>
                      <th className="text-left font-semibold px-3 py-2 border-r sticky left-0 bg-muted z-20 min-w-[140px]">
                        Produto
                      </th>
                      {data.schools.map((s) => (
                        <th key={s.id} className="px-2 py-2 border-r font-semibold text-xs whitespace-nowrap">
                          <span className="inline-block max-w-[80px] truncate align-bottom" title={s.name}>{s.name}</span>
                        </th>
                      ))}
                      <th className="px-3 py-2 text-right font-bold bg-primary/10 whitespace-nowrap">TOTAL</th>
                      <th className="px-2 py-2 text-right font-semibold text-xs whitespace-nowrap">saldo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.products.filter((p) =>
                      Object.values(data.cells).some((row) => (row[p.id] ?? 0) > 0)
                    ).map((p) => {
                      const total = data.schools.reduce((s, sc) => s + (data.cells[sc.id]?.[p.id] ?? 0), 0);
                      const over = total > p.balance;
                      return (
                        <tr key={p.id} className={cn("border-b", over && "bg-destructive/10")}>
                          <td className="px-3 py-1.5 border-r sticky left-0 bg-card z-10 min-w-[140px]">
                            <div className="text-xs font-medium truncate" title={p.name}>{p.name}</div>
                            <div className="text-[10px] text-muted-foreground">{p.unit} · {p.category}</div>
                          </td>
                          {data.schools.map((sc) => {
                            const v = data.cells[sc.id]?.[p.id] ?? 0;
                            return (
                              <td key={sc.id} className={cn("px-2 py-1.5 border-r text-right", v > 0 ? "" : "text-muted-foreground/40")}>
                                {v > 0 ? fmtQty(v) : "·"}
                              </td>
                            );
                          })}
                          <td className={cn("px-3 py-1.5 text-right font-bold bg-primary/5", over && "text-destructive")}>
                            {fmtQty(total)}
                          </td>
                          <td className={cn("px-2 py-1.5 text-right text-xs", over ? "text-destructive font-semibold" : "text-muted-foreground")}>
                            {fmtQty(p.balance)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="sticky bottom-0 bg-muted">
                    <tr>
                      <td className="px-3 py-2 font-semibold text-xs sticky left-0 bg-muted z-10 flex items-center gap-1.5">
                        <TrendingUp className="w-3.5 h-3.5" /> itens/escola
                      </td>
                      {data.schools.map((sc) => (
                        <td key={sc.id} className="px-2 py-2 text-right text-xs font-semibold border-r">
                          {Object.keys(data.cells[sc.id] ?? {}).length || "—"}
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right font-bold text-primary" colSpan={2}>
                        {Object.values(data.cells).reduce((s, row) => s + Object.values(row).reduce((a, b) => a + (b > 0 ? 1 : 0), 0), 0)} itens
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="px-4 py-2.5 border-t text-xs text-muted-foreground">
                Célula vermelha: total pedidos acima do saldo (estoque CD ou licitado). A conferência substitui a checagem dupla da planilha do fornecedor.
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Header({ title, sub }: { title: string; sub: string }) {
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      <p className="text-sm text-muted-foreground mt-0.5">{sub}</p>
    </div>
  );
}

function Empty({ hint }: { hint: string }) {
  return (
    <div className="p-8 max-w-6xl mx-auto">
      <div className="rounded-xl border border-dashed p-10 text-center text-muted-foreground text-sm">{hint}</div>
    </div>
  );
}
