"use client";

import { useEffect, useMemo, useState } from "react";
import { api, useApp, fmtBR, fmtQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Printer, LoaderCircle, Truck, CheckCircle2, PackagePlus, Leaf, RotateCcw, Route,
} from "lucide-react";

interface OrderRow { productId: string; product: string; licitName: string | null; unit: string; total: number; perSchool: { schoolId: string; school: string; quantity: number }[] }
interface OrderData {
  week: { id: string; label: string; delivery: string; status: string };
  orders: { supplier: { id: string; name: string; isAF: boolean; email: string | null; phone: string | null }; version: number; generatedAt: string; rows: OrderRow[] }[];
  schools: { id: string; name: string }[];
}
interface GuideItem { productId: string; product: string; licitCode: string | null; approvedBrand: string | null; quantity: number; unit: string }
interface Guide {
  id: string; number: number; school: string; schoolId: string; route: string | null;
  isSupplement: boolean; reason: string | null; generatedAt: string; confirmedAt: string | null; confirmedBy: string | null;
  contactName: string | null; items: GuideItem[];
}
interface GuideData { week: { id: string; label: string; status: string; dispatchFrom: string | null; dispatchTo: string | null }; guides: Guide[] }

type PrintMode =
  | { kind: "order"; supplierId: string }
  | { kind: "orders-all" }
  | { kind: "guide"; guideId: string }
  | { kind: "guides-all" }
  | { kind: "guides-route"; route: string }
  | null;

export function ImpressosView() {
  const me = useApp((s) => s.me);
  const activeWeekId = useApp((s) => s.activeWeekId);
  const weekLabel = useApp((s) => s.weekLabel);

  const [orders, setOrders] = useState<OrderData | null>(null);
  const [guides, setGuides] = useState<GuideData | null>(null);
  const [stockProducts, setStockProducts] = useState<{ id: string; name: string; unit: string; approvedBrand: string | null }[]>([]);
  const [printMode, setPrintMode] = useState<PrintMode>(null);
  const [busy, setBusy] = useState("");
  const [supOpen, setSupOpen] = useState(false);
  const [supSchool, setSupSchool] = useState("");
  const [supItems, setSupItems] = useState<Record<string, number>>({});
  const [supReason, setSupReason] = useState("");

  const load = async () => {
    if (!activeWeekId) return;
    try {
      const [o, g, prods] = await Promise.all([
        api<OrderData>(`/api/orders?weekId=${activeWeekId}`),
        api<GuideData>(`/api/guides?weekId=${activeWeekId}`),
        api<{ products: { id: string; name: string; unit: string; approvedBrand: string | null; isStockable: boolean; active: boolean }[] }>("/api/products"),
      ]);
      setOrders(o);
      setGuides(g);
      setStockProducts(prods.products.filter((p) => p.isStockable && p.active).map((p) => ({ id: p.id, name: p.name, unit: p.unit, approvedBrand: p.approvedBrand })));
    } catch (e) { toast.error((e as Error).message); }
  };
  useEffect(() => { load(); }, [activeWeekId]);

  const doPrint = (mode: PrintMode) => {
    setPrintMode(mode);
    setTimeout(() => { window.print(); }, 120);
  };
  useEffect(() => {
    const after = () => setPrintMode(null);
    window.addEventListener("afterprint", after);
    return () => window.removeEventListener("afterprint", after);
  }, []);

  const confirmGuide = async (id: string) => {
    setBusy(id);
    try {
      await api("/api/guides", { method: "POST", body: JSON.stringify({ action: "confirm", guideId: id }) });
      toast.success("Despacho confirmado — estoque físico baixado");
      load();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(""); }
  };

  const submitSupplement = async () => {
    if (!supSchool) return toast.error("Escolha a escola");
    const items = Object.entries(supItems)
      .filter(([, q]) => q > 0)
      .map(([productId, quantity]) => ({ productId, quantity }));
    if (items.length === 0) return toast.error("Acrescente pelo menos 1 item");
    if (supReason.trim().length < 3) return toast.error("Descreva o motivo (mínimo 3 letras)");
    setBusy("sup");
    try {
      await api("/api/guides", {
        method: "POST",
        body: JSON.stringify({ action: "supplement", weekId: activeWeekId, schoolId: supSchool, items, reason: supReason.trim() }),
      });
      toast.success("Guia suplementar gerada — baixa direto do estoque");
      setSupOpen(false);
      setSupItems({});
      setSupReason("");
      load();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(""); }
  };

  const guidesByRoute = useMemo(() => {
    if (!guides) return [] as { route: string; list: Guide[] }[];
    const map = new Map<string, Guide[]>();
    for (const g of guides.guides) {
      const key = g.route ?? "—";
      map.set(key, [...(map.get(key) ?? []), g]);
    }
    return [...map.entries()].map(([route, list]) => ({ route, list: list.sort((a, b) => a.number - b.number) })).sort((a, b) => a.route.localeCompare(b.route));
  }, [guides]);

  if (!activeWeekId) {
    return <div className="p-8 max-w-3xl mx-auto"><div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">Escolha uma semana no topo.</div></div>;
  }
  if (!orders || !guides) {
    return <div className="p-8 grid place-items-center text-muted-foreground"><LoaderCircle className="w-6 h-6 animate-spin" /></div>;
  }

  const totalPend = guides.guides.filter((g) => !g.confirmedAt && !g.isSupplement).length;

  return (
    <>
      <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <h1 className="text-2xl font-bold tracking-tight">Impressos</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {weekLabel} · pedidos por fornecedor (A4) e guias de despacho do CD (2 vias na mesma página)
            </p>
          </div>
          {me?.role === "ADMIN" && guides.week.status === "ENVIADA" && (
            <Button variant="outline" onClick={() => setSupOpen(true)}>
              <PackagePlus className="w-4 h-4" /> Lançamento extra
            </Button>
          )}
        </div>

        <Tabs defaultValue="pedidos">
          <TabsList>
            <TabsTrigger value="pedidos">Pedidos por fornecedor</TabsTrigger>
            <TabsTrigger value="guias">
              Guias de despacho
              {totalPend > 0 && <Badge className="ml-1.5 h-4 px-1.5 text-[10px] bg-amber-500 text-white">{totalPend}</Badge>}
            </TabsTrigger>
          </TabsList>

          {/* ── PEDIDOS ───────────────────────────────────────────────── */}
          <TabsContent value="pedidos" className="mt-3 space-y-3">
            {orders.orders.length === 0 && (
              <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">
                Nenhum pedido gerado — distribua a semana primeiro.
              </CardContent></Card>
            )}
            {orders.orders.length > 1 && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => doPrint({ kind: "orders-all" })}>
                  <Printer className="w-3.5 h-3.5" /> Imprimir todos ({orders.orders.length})
                </Button>
              </div>
            )}
            {orders.orders.map((o) => (
              <Card key={o.supplier.id}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="font-bold tracking-tight">{o.supplier.name}</div>
                    {o.supplier.isAF && <Badge className="bg-emerald-600 text-white h-5"><Leaf className="w-3 h-3" /> agricultura familiar</Badge>}
                    {o.version > 1 && <Badge variant="outline" className="text-amber-600 border-amber-400/60"><RotateCcw className="w-3 h-3" /> REV {o.version}</Badge>}
                    <span className="text-xs text-muted-foreground ml-auto tabular-nums">
                      {o.rows.length} produtos · {o.rows[0]?.perSchool.length ?? 0} escolas · entrega {fmtBR(orders.week.delivery)}
                    </span>
                    <Button size="sm" onClick={() => doPrint({ kind: "order", supplierId: o.supplier.id })}>
                      <Printer className="w-3.5 h-3.5" /> Imprimir
                    </Button>
                  </div>
                  <div className="overflow-x-auto thin-scroll rounded-lg border max-h-64">
                    <table className="text-xs tabular-nums">
                      <thead className="bg-muted sticky top-0">
                        <tr>
                          <th className="text-left px-3 py-1.5 border-r min-w-40">Produto</th>
                          <th className="px-2 py-1.5 border-r">un.</th>
                          {o.rows[0]?.perSchool.map((ps) => (
                            <th key={ps.schoolId} className="px-2 py-1.5 border-r whitespace-nowrap">
                              <span className="inline-block max-w-[70px] truncate align-bottom" title={ps.school}>{ps.school}</span>
                            </th>
                          ))}
                          <th className="px-3 py-1.5 text-right bg-primary/10">TOTAL</th>
                        </tr>
                      </thead>
                      <tbody>
                        {o.rows.map((r) => (
                          <tr key={r.productId} className="border-t">
                            <td className="px-3 py-1 border-r font-medium">{r.licitName ?? r.product}</td>
                            <td className="px-2 py-1 border-r text-muted-foreground">{r.unit}</td>
                            {r.perSchool.map((ps) => (
                              <td key={ps.schoolId} className="px-2 py-1 border-r text-right">
                                {ps.quantity > 0 ? fmtQty(ps.quantity) : "·"}
                              </td>
                            ))}
                            <td className="px-3 py-1 text-right font-bold bg-primary/5">{fmtQty(r.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            ))}
          </TabsContent>

          {/* ── GUIAS ─────────────────────────────────────────────────── */}
          <TabsContent value="guias" className="mt-3 space-y-4">
            {guides.guides.length === 0 && (
              <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">
                Nenhuma guia gerada — distribua a semana primeiro (os estocáveis geram guias por escola).
              </CardContent></Card>
            )}

            {guidesByRoute.map(({ route, list }) => (
              <div key={route} className="space-y-2">
                <div className="flex items-center gap-2">
                  <Route className="w-4 h-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">Rota {route}</span>
                  <span className="text-xs text-muted-foreground">{list.length} guias</span>
                  <Button size="sm" variant="outline" className="ml-auto" onClick={() => doPrint(route === "—" ? { kind: "guides-all" } : { kind: "guides-route", route })}>
                    <Printer className="w-3.5 h-3.5" /> Imprimir rota {route}
                  </Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {list.map((g) => (
                    <Card key={g.id} className={cn(g.isSupplement && "border-dashed")}>
                      <CardContent className="p-3.5 space-y-2">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="font-bold">#{String(g.number).padStart(2, "0")}</span>
                          <span className="flex-1 truncate font-medium">{g.school}</span>
                          {g.isSupplement ? (
                            <Badge variant="outline" className="text-amber-600 border-amber-400/60 h-5 text-[10px]">extra</Badge>
                          ) : g.confirmedAt ? (
                            <Badge className="bg-emerald-600 text-white h-5 text-[10px]"><CheckCircle2 className="w-3 h-3" /> despachada</Badge>
                          ) : (
                            <Badge variant="outline" className="text-amber-600 border-amber-400/60 h-5 text-[10px]">a confirmar</Badge>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {g.items.length} itens · rota {g.route ?? "—"}{g.isSupplement && ` · motivo: ${g.reason}`}
                          {g.confirmedBy && ` · por ${g.confirmedBy}`}
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" variant="outline" className="flex-1" onClick={() => doPrint({ kind: "guide", guideId: g.id })}>
                            <Printer className="w-3.5 h-3.5" /> Guia (2 vias)
                          </Button>
                          {!g.confirmedAt && (me?.role === "ADMIN" || me?.role === "ESTOQUE") && (
                            <Button size="sm" className="flex-1" disabled={busy === g.id} onClick={() => confirmGuide(g.id)}>
                              {busy === g.id ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Truck className="w-3.5 h-3.5" />}
                              Confirmar despacho
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            ))}

            {guides.guides.length > 1 && (
              <Button variant="outline" onClick={() => doPrint({ kind: "guides-all" })}>
                <Printer className="w-4 h-4" /> Imprimir lote completo (todas as escolas)
              </Button>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* ── Diálogo: lançamento extra (suplemento) ─────────────────────── */}
      <Dialog open={supOpen} onOpenChange={setSupOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><PackagePlus className="w-4 h-4" /> Lançamento extra pós-despacho</DialogTitle>
            <DialogDescription>
              Acréscimo em guia suplementar separada — nunca mexe no que já foi despachado. Baixa direto do estoque físico.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 max-h-[52vh] overflow-y-auto thin-scroll pr-1">
            <div className="space-y-1.5">
              <Label>Escola</Label>
              <Select value={supSchool} onValueChange={setSupSchool}>
                <SelectTrigger className="h-10"><SelectValue placeholder="Escolher escola" /></SelectTrigger>
                <SelectContent>
                  {guides.guides.map((g) => (
                    <SelectItem key={g.schoolId} value={g.schoolId}>{g.school}</SelectItem>
                  ))}
                  {guides.guides.length === 0 && (
                    orders.schools.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Itens estocáveis</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {stockProducts.slice(0, 40).map((p) => (
                  <div key={p.id} className="flex items-center gap-2 rounded-lg border px-2 h-9">
                    <span className="text-xs truncate flex-1">{p.name}</span>
                    <Input
                      type="number" min={0} step="any" placeholder="0"
                      className="qty-input h-7 w-16 text-xs"
                      value={supItems[p.id] ?? ""}
                      onChange={(e) => setSupItems((s) => ({ ...s, [p.id]: Number(e.target.value) || 0 }))}
                    />
                    <span className="text-[10px] text-muted-foreground w-6">{p.unit}</span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {Object.values(supItems).filter((v) => v > 0).length} itens selecionados
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sup-reason">Motivo (obrigatório — vai para a auditoria)</Label>
              <Textarea
                id="sup-reason" rows={2} value={supReason}
                onChange={(e) => setSupReason(e.target.value)}
                placeholder="Ex.: compra extra despachada, faltou no lote original…"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSupOpen(false)}>Cancelar</Button>
            <Button onClick={submitSupplement} disabled={busy === "sup"}>
              {busy === "sup" ? <LoaderCircle className="w-4 h-4 animate-spin" /> : "Gerar guia suplementar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── DOCUMENTO DE IMPRESSÃO (A4) ───────────────────────────────── */}
      {printMode && (
        <div className="print-doc">
          {printMode.kind === "order" && <PrintOrder orders={orders} filterId={printMode.supplierId} />}
          {printMode.kind === "orders-all" && <PrintOrder orders={orders} filterId={null} />}
          {printMode.kind === "guide" && <PrintGuide guides={guides.guides} onlyId={printMode.guideId} weekLabel={guides.week.label} />}
          {printMode.kind === "guides-all" && <PrintGuide guides={guides.guides} onlyId={null} weekLabel={guides.week.label} />}
          {printMode.kind === "guides-route" && <PrintGuide guides={guides.guides} onlyId={null} route={printMode.route} weekLabel={guides.week.label} />}
        </div>
      )}
    </>
  );
}

// ─── Impressão: pedido por fornecedor ────────────────────────────────────────
function PrintOrder({ orders, filterId }: { orders: OrderData; filterId: string | null }) {
  const list = filterId ? orders.orders.filter((o) => o.supplier.id === filterId) : orders.orders;
  const perPage = 14; // escolas por página (colunas)
  return (
    <div>
      {list.map((o) => {
        const schoolCols = o.rows[0]?.perSchool ?? [];
        const pages: typeof schoolCols[] = [];
        for (let i = 0; i < schoolCols.length; i += perPage) pages.push(schoolCols.slice(i, i + perPage));
        if (pages.length === 0) pages.push([]);
        return pages.map((cols, pageIdx) => (
          <div key={`${o.supplier.id}-${pageIdx}`} className={pageIdx > 0 ? "page-break" : ""}>
            <div className="brand-bar" style={{ paddingTop: 6, display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div>
                <span className="brand-mark">LRV ALIMENTA</span>
                <div style={{ fontWeight: 700, fontSize: "12pt", marginTop: 4 }}>
                  PREFEITURA DE LUCAS DO RIO VERDE · Secretaria de Educação
                </div>
                <div style={{ fontSize: "9.5pt" }}>Alimentação Escolar — Pedido semanal de insumos</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 700, fontSize: "13pt" }}>PEDIDO SEMANAL</div>
                <div style={{ fontSize: "9.5pt" }}>{orders.week.label} · entrega {fmtBR(orders.week.delivery)}</div>
                {pages.length > 1 && <div style={{ fontSize: "8pt" }}>folha {pageIdx + 1} de {pages.length}</div>}
              </div>
            </div>
            <div style={{ display: "flex", gap: 14, fontSize: "9.5pt", margin: "3mm 0 2.5mm", alignItems: "baseline" }}>
              <div style={{ fontSize: "11pt" }}><b>Fornecedor:</b> {o.supplier.name}{o.supplier.isAF ? " · AGRICULTURA FAMILIAR" : ""}</div>
              {o.supplier.phone && <div><b>Fone:</b> {o.supplier.phone}</div>}
              <div style={{ marginLeft: "auto" }}>
                {o.version > 1 && <b>*** REV {o.version} — substitui a versão anterior ***</b>}
              </div>
            </div>
            <table className="print-table">
              <thead>
                <tr>
                  <th style={{ minWidth: 120 }}>Produto</th>
                  <th>un.</th>
                  {cols.map((c, i) => (
                    <th key={c.schoolId} style={{ textAlign: "right" }} title={c.school}>
                      {String(i + 1).padStart(2, "0")} {c.school.split(" ")[0].slice(0, 10)}
                    </th>
                  ))}
                  <th style={{ textAlign: "right" }}>TOTAL</th>
                </tr>
              </thead>
              <tbody>
                {o.rows.map((r) => (
                  <tr key={r.productId}>
                    <td>{r.licitName ?? r.product}</td>
                    <td style={{ textAlign: "center" }}>{r.unit}</td>
                    {cols.map((c) => {
                      const hit = r.perSchool.find((x) => x.schoolId === c.schoolId);
                      return <td key={c.schoolId} style={{ textAlign: "right" }}>{hit && hit.quantity > 0 ? fmtQty(hit.quantity) : "—"}</td>;
                    })}
                    <td className="t-strong" style={{ textAlign: "right" }}>
                      {cols.reduce((s, c) => s + (r.perSchool.find((x) => x.schoolId === c.schoolId)?.quantity ?? 0), 0)}
                    </td>
                  </tr>
                ))}
                <tr className="t-total">
                  <td colSpan={2}>TOTAL GERAL</td>
                  {cols.map((c) => {
                    const tot = o.rows.reduce((s, r) => s + (r.perSchool.find((x) => x.schoolId === c.schoolId)?.quantity ?? 0), 0);
                    return <td key={c.schoolId} style={{ textAlign: "right" }}>{fmtQty(tot)}</td>;
                  })}
                  <td style={{ textAlign: "right" }}>
                    {fmtQty(o.rows.reduce((s, r) => s + (cols.length ? cols.reduce((a, c) => a + (r.perSchool.find((x) => x.schoolId === c.schoolId)?.quantity ?? 0), 0) : r.total), 0))}
                  </td>
                </tr>
              </tbody>
            </table>
            <div style={{ marginTop: "7mm", fontSize: "9pt", display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
              <div style={{ maxWidth: "60%" }}>Entrega direta na escola · conferir com a merendeira na chegada · duvidas: Secretaria de Educação</div>
              <div style={{ textAlign: "center" }}>___________________________________<br />Assinatura do recebedor</div>
            </div>
            <div className="page-foot">
              <span>LRV Alimenta — documento gerado {new Date().toLocaleString("pt-BR")}</span>
              <span>Prefeitura de Lucas do Rio Verde · MT</span>
            </div>
          </div>
        ));
      })}
    </div>
  );
}

// ─── Impressão: guia de despacho (2 vias na mesma página) ────────────────────
function PrintGuide({ guides, onlyId, route, weekLabel }: { guides: Guide[]; onlyId: string | null; route?: string; weekLabel?: string }) {
  let list = onlyId ? guides.filter((g) => g.id === onlyId) : guides;
  if (route) list = list.filter((g) => (g.route ?? "—") === route);
  return (
    <div>
      {list.map((g, gi) => (
        <div key={g.id} className={cn(gi > 0 && "page-break", g.items.length > 18 && "dense")}>
          {(["1ª VIA — ESCOLA", "2ª VIA — CONFERENTE"] as const).map((via, vi) => (
            <div key={vi}>
              {vi === 1 && <div className="cut-line" />}
              <div className={vi === 0 ? "brand-bar" : undefined} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", borderBottom: "2px solid #000", paddingBottom: 4 }}>
                <div>
                  {vi === 0 && <span className="brand-mark">LRV ALIMENTA</span>}
                  <div style={{ fontWeight: 700, fontSize: "12pt", marginTop: vi === 0 ? 3 : 0 }}>
                    GUIA DE DESPACHO {String(g.number).padStart(2, "0")}
                    <span style={{ fontSize: "9pt", fontWeight: 400 }}>{weekLabel ? ` · ${weekLabel}` : ""}</span>
                  </div>
                  <div style={{ fontSize: "9.5pt" }}>
                    Escola: <b>{g.school}</b> · Rota {g.route ?? "—"} {g.isSupplement ? "· SUPLEMENTAR" : ""}
                  </div>
                </div>
                <div style={{ textAlign: "right", fontSize: "9pt" }}>
                  <div>Prefeitura de Lucas do Rio Verde</div>
                  <div>Alimentação Escolar · MT</div>
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "8.5pt", margin: "1.5mm 0" }}>
                <div><b>{via}</b>{vi === 1 ? " — marcar cada item na conferência" : " — fica na escola"}</div>
                <div>Despacho do CD · {new Date().toLocaleDateString("pt-BR")}</div>
              </div>
              <table className="print-table">
                <thead>
                  <tr>
                    <th style={{ width: 26, textAlign: "center" }}>OK</th>
                    <th style={{ width: 64 }}>Código</th>
                    <th>Produto</th>
                    <th>Marca aprovada</th>
                    <th style={{ width: 74, textAlign: "right" }}>Qtd</th>
                    <th style={{ width: 34 }}>un.</th>
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((it) => (
                    <tr key={it.productId}>
                      <td style={{ textAlign: "center" }}>☐</td>
                      <td className="t-strong">{it.licitCode ?? "—"}</td>
                      <td>{it.product}</td>
                      <td>{it.approvedBrand ?? "—"}</td>
                      <td className="t-strong" style={{ textAlign: "right" }}>{fmtQty(it.quantity)}</td>
                      <td style={{ textAlign: "center" }}>{it.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ display: "flex", gap: "10mm", marginTop: "5mm", fontSize: "8.5pt" }}>
                <div style={{ flex: 1, borderTop: "1px solid #000", paddingTop: 2 }}>
                  Merendeira / recebedora da escola{g.contactName ? ` (${g.contactName})` : ""}
                </div>
                <div style={{ flex: 1, borderTop: "1px solid #000", paddingTop: 2 }}>
                  Conferente do CD
                </div>
                <div style={{ flex: 1, borderTop: "1px solid #000", paddingTop: 2 }}>
                  Data / hora
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
