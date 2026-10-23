"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { api, useApp, fmtBR, fmtQty, fmtMoney } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { PHASE_ORDER } from "@/lib/phases";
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
  Printer, LoaderCircle, Truck, CheckCircle2, PackagePlus, Leaf, RotateCcw, Route, FilePlus2,
} from "lucide-react";

interface OrderRow { productId: string; product: string; licitName: string | null; unit: string; total: number; price: number; value: number; perSchool: { schoolId: string; school: string; phase: string | null; quantity: number }[] }
interface ExtraOrder {
  id: string; reason: string | null; destination: string | null; generatedAt: string;
  supplier: { id: string; name: string; isAF: boolean; phone: string | null; contractNumber: string | null };
  items: { productId: string; product: string; licitName: string | null; licitCode: string | null; unit: string; quantity: number; price: number; value: number }[];
  totalValue: number;
}
interface OrderData {
  week: { id: string; label: string; delivery: string; status: string };
  orders: { supplier: { id: string; name: string; isAF: boolean; email: string | null; phone: string | null; contractNumber: string | null }; version: number; generatedAt: string; rows: OrderRow[]; totalValue: number }[];
  extras: ExtraOrder[];
  schools: { id: string; name: string; phase: string | null }[];
}
interface SupplierWithLicits {
  id: string; name: string; isAF: boolean; phone: string | null; contractNumber: string | null; active: boolean;
  licitations: { productId: string; product: string; unit: string; licitName: string | null; balance: number; active: boolean }[];
}
interface GuideItem { productId: string; product: string; licitCode: string | null; approvedBrand: string | null; quantity: number; unit: string }
interface Guide {
  id: string; number: number; school: string; schoolId: string; route: string | null;
  isSupplement: boolean; reason: string | null; generatedAt: string; confirmedAt: string | null; confirmedBy: string | null;
  contactName: string | null; items: GuideItem[];
}
interface GuideData { week: { id: string; label: string; status: string; dispatchFrom: string | null; dispatchTo: string | null }; guides: Guide[] }

// ─── Helpers puros (pedido por fornecedor) ─────────────────────────────────

// Ordem das escolas nos documentos da rede: Creches → Infantil → Regular →
// Integral → Interior → Produção (a ordem que o gestor pediu). O NOME manda
// quando o padrão é inequívoco (mesma regra do seed) — protege contra fase
// desatualizada no cadastro; se o nome não diz nada, usa a fase do cadastro.
function phaseSeqOf(school: string, phase: string | null | undefined): number {
  const n = school.trim();
  if (/^padaria/i.test(n)) return 5;
  if (/^creche/i.test(n)) return 0;
  if (/^(cei|pr[eé]|apae)/i.test(n)) return 1;
  if (/integral/i.test(n)) return 3;
  if (/interior/i.test(n)) return 4;
  const i = PHASE_ORDER.indexOf((phase ?? "").toUpperCase());
  return i >= 0 ? i : 2; // legado FUNDAMENTAL entra como Regular
}

// TODAS as escolas do pedido = união das escolas de todos os produtos
// (nem toda escola pede todos os produtos — o cabeçalho antigo usava só o
// 1º produto e as colunas desalinhavam das células)
function orderSchools(o: OrderData["orders"][number]): { schoolId: string; school: string; phase: string | null }[] {
  const map = new Map<string, { school: string; phase: string | null }>();
  for (const r of o.rows) for (const ps of r.perSchool) if (!map.has(ps.schoolId)) map.set(ps.schoolId, { school: ps.school, phase: ps.phase });
  return [...map.entries()]
    .map(([schoolId, v]) => ({ schoolId, school: v.school, phase: v.phase }))
    .sort((a, b) => phaseSeqOf(a.school, map.get(a.schoolId)?.phase) - phaseSeqOf(b.school, map.get(b.schoolId)?.phase)
      || a.school.localeCompare(b.school));
}

function qtyOf(r: OrderRow, schoolId: string): number {
  return r.perSchool.find((x) => x.schoolId === schoolId)?.quantity ?? 0;
}

// nome curto p/ coluna vertical e grade de assinatura (prefixos abreviados)
const SCHOOL_ABBR: [RegExp, string][] = [
  [/^Fund\. Integral /i, "F.Int. "],
  [/^Fund\. Regular /i, "F.Reg. "],
  [/^Pré[- ]Escola /i, "Pré-Esc. "],
  [/^Creche /i, "Cr. "],
  [/^Interior /i, "Int. "],
];
function shortSchool(name: string, max: number): string {
  let n = name.replace(/\s+/g, " ").trim();
  for (const [re, rep] of SCHOOL_ABBR) n = n.replace(re, rep);
  if (n.length <= max) return n;
  return n.slice(0, max - 1).trimEnd() + "…";
}

type PrintMode =
  | { kind: "order"; supplierId: string }
  | { kind: "orders-all" }
  | { kind: "extra"; orderId: string }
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
  const [suppliers, setSuppliers] = useState<SupplierWithLicits[]>([]);
  const [xOpen, setXOpen] = useState(false);
  const [xSupplier, setXSupplier] = useState("");
  const [xItems, setXItems] = useState<Record<string, number>>({});
  const [xReason, setXReason] = useState("");
  // destino do pedido extra: CD e/ou escolas/unidades que vão receber
  const [allSchools, setAllSchools] = useState<{ id: string; name: string; phase: string | null }[]>([]);
  const [xCd, setXCd] = useState(false);
  const [xDest, setXDest] = useState<Record<string, boolean>>({});

  // fornecedores + itens licitados (para o pedido extra) — carrega 1x
  useEffect(() => {
    api<{ suppliers: SupplierWithLicits[] }>("/api/suppliers")
      .then((r) => setSuppliers(r.suppliers.filter((s) => s.active)))
      .catch(() => {});
    // todas as unidades para o destino do pedido extra, na ordem da rede
    api<{ schools: { id: string; name: string; phase: string | null }[] }>("/api/schools")
      .then((r) => setAllSchools(
        [...r.schools].sort((a, b) => phaseSeqOf(a.name, a.phase) - phaseSeqOf(b.name, b.phase) || a.name.localeCompare(b.name)),
      ))
      .catch(() => {});
  }, []);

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

  // Despacha a rota INTEIRA em 1 clique — cada guia pendente recebe a mesma
  // baixa de estoque da confirmação individual (é o caminhão saindo do CD).
  const confirmRoute = async (routeKey: string) => {
    const pend = (guides?.guides ?? []).filter((g) => (g.route ?? "—") === routeKey && !g.confirmedAt && !g.isSupplement);
    if (pend.length === 0) return;
    setBusy(`route-${routeKey}`);
    try {
      const r = await api<{ count: number }>("/api/guides", {
        method: "POST",
        body: JSON.stringify({ action: "confirm-batch", guideIds: pend.map((g) => g.id) }),
      });
      toast.success(`${r.count} guia${r.count > 1 ? "s" : ""} despachada${r.count > 1 ? "s" : ""} — estoque baixado`);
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

  // Pedido extra de fornecedor — o gêmeo do "lançamento extra" do estoque,
  // do lado dos pedidos: acréscimo/reposição fora do ciclo semanal, com motivo
  // e DESTINO obrigatórios, impresso em documento próprio com a mesma cara do
  // pedido semanal (não mexe nos pedidos REV).
  const submitExtraOrder = async () => {
    if (!xSupplier) return toast.error("Escolha o fornecedor");
    const items = Object.entries(xItems)
      .filter(([, q]) => q > 0)
      .map(([productId, quantity]) => ({ productId, quantity }));
    if (items.length === 0) return toast.error("Acrescente pelo menos 1 item");
    if (xReason.trim().length < 3) return toast.error("Descreva o motivo (mínimo 3 letras)");
    const schoolIds = Object.entries(xDest).filter(([, v]) => v).map(([id]) => id);
    if (!xCd && schoolIds.length === 0) return toast.error("Informe o destino — marque o CD ou a(s) escola(s)/unidade(s) que vai(vão) receber");
    setBusy("xopen");
    try {
      await api("/api/orders", {
        method: "POST",
        body: JSON.stringify({ action: "extra", weekId: activeWeekId, supplierId: xSupplier, items, reason: xReason.trim(), cd: xCd, schoolIds }),
      });
      toast.success("Pedido extra gerado");
      setXOpen(false);
      setXItems({});
      setXReason("");
      setXCd(false);
      setXDest({});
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
              {weekLabel} · pedidos por fornecedor (A4) e guias de despacho do CD (2 vias lado a lado no A4 paisagem)
            </p>
          </div>
          {me?.role === "ADMIN" && (
            <Button variant="outline" onClick={() => { setXSupplier(""); setXItems({}); setXReason(""); setXCd(false); setXDest({}); setXOpen(true); }}>
              <FilePlus2 className="w-4 h-4" /> Pedido Extra Fornecedor
            </Button>
          )}
          {me?.role === "ADMIN" && guides.week.status === "ENVIADA" && (
            <Button variant="outline" onClick={() => setSupOpen(true)}>
              <PackagePlus className="w-4 h-4" /> Pedido Extra Estoque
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
            {orders.orders.length === 0 && orders.extras.length === 0 && (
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
            {orders.orders.map((o) => {
              const cols = orderSchools(o);
              return (
              <Card key={o.supplier.id}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="font-bold tracking-tight">{o.supplier.name}</div>
                    {o.supplier.isAF && <Badge className="bg-emerald-600 text-white h-5"><Leaf className="w-3 h-3" /> agricultura familiar</Badge>}
                    {o.version > 1 && <Badge variant="outline" className="text-amber-600 border-amber-400/60"><RotateCcw className="w-3 h-3" /> REV {o.version}</Badge>}
                    {o.supplier.contractNumber && (
                      <Badge variant="outline" className="h-5 text-[10px] tabular-nums">Contrato nº {o.supplier.contractNumber}</Badge>
                    )}
                    <span className="text-xs text-muted-foreground ml-auto tabular-nums">
                      {o.rows.length} produtos · {cols.length} escolas · entrega {fmtBR(orders.week.delivery)}
                      {o.totalValue > 0 && ` · ${fmtMoney(o.totalValue)} estimado`}
                    </span>
                    <Button size="sm" onClick={() => doPrint({ kind: "order", supplierId: o.supplier.id })}>
                      <Printer className="w-3.5 h-3.5" /> Imprimir
                    </Button>
                  </div>
                  <div className="overflow-x-auto thin-scroll rounded-lg border max-h-72">
                    <table className="text-xs tabular-nums" style={{ minWidth: 240 + cols.length * 78 }}>
                      <thead className="bg-muted sticky top-0 z-10">
                        <tr>
                          <th className="text-left px-3 py-1.5 border-r sticky left-0 z-20 bg-muted min-w-[176px]">Produto</th>
                          <th className="px-2 py-1.5 border-r w-9">un.</th>
                          {cols.map((c) => (
                            <th key={c.schoolId} className="px-1.5 py-1.5 border-r align-bottom min-w-[78px]" title={c.school}>
                              <span className="block text-[10px] leading-[1.2] text-center line-clamp-3">{c.school}</span>
                            </th>
                          ))}
                          <th className="px-3 py-1.5 text-right bg-muted sticky right-0 z-20 border-l min-w-[64px]">TOTAL</th>
                          {/* v0.20 — preço/valor DESTE fornecedor por item em tela */}
                          <th className="px-2 py-1.5 text-right bg-muted sticky right-0 z-20 border-l min-w-[72px]">vl. unit.</th>
                          <th className="px-2 py-1.5 text-right bg-muted sticky right-0 z-20 border-l min-w-[88px]">valor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {o.rows.map((r) => (
                          <tr key={r.productId} className="border-t">
                            <td className="px-3 py-1 border-r font-medium sticky left-0 z-10 bg-card">{r.licitName ?? r.product}</td>
                            <td className="px-2 py-1 border-r text-center text-muted-foreground">{r.unit}</td>
                            {cols.map((c) => {
                              const q = qtyOf(r, c.schoolId);
                              return <td key={c.schoolId} className="px-2 py-1 border-r text-right">{q > 0 ? fmtQty(q) : "·"}</td>;
                            })}
                            <td className="px-3 py-1 text-right font-bold sticky right-0 z-10 bg-card border-l">{fmtQty(r.total)}</td>
                            <td className="px-2 py-1 text-right sticky right-0 z-10 bg-card border-l text-muted-foreground">{r.price > 0 ? fmtMoney(r.price) : "—"}</td>
                            <td className="px-2 py-1 text-right sticky right-0 z-10 bg-card border-l font-semibold">{r.value > 0 ? fmtMoney(r.value) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 font-bold bg-muted/70">
                          <td colSpan={2} className="px-3 py-1.5 sticky left-0 bg-muted/70 text-[10px] uppercase tracking-wide">Total por escola</td>
                          {cols.map((c) => (
                            <td key={c.schoolId} className="px-2 py-1 border-r text-right">
                              {fmtQty(o.rows.reduce((s, r) => s + qtyOf(r, c.schoolId), 0))}
                            </td>
                          ))}
                          <td className="px-3 py-1 text-right sticky right-0 bg-muted/70">
                            {fmtQty(o.rows.reduce((s, r) => s + r.total, 0))}
                          </td>
                          <td className="px-2 py-1 text-right sticky right-0 bg-muted/70 border-l text-[10px] uppercase tracking-wide" colSpan={2}>
                            {o.totalValue > 0 ? fmtMoney(o.totalValue) : ""}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </CardContent>
              </Card>
              );
            })}

            {orders.extras.map((x) => (
              <Card key={x.id} className="border-dashed">
                <CardContent className="p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="font-bold tracking-tight">{x.supplier.name}</div>
                    <Badge variant="outline" className="text-amber-600 border-amber-400/60 h-5 text-[10px]">extra</Badge>
                    {x.supplier.contractNumber && (
                      <Badge variant="outline" className="h-5 text-[10px] tabular-nums">Contrato nº {x.supplier.contractNumber}</Badge>
                    )}
                    <span className="text-xs text-muted-foreground ml-auto tabular-nums">
                      {x.items.length} itens · {new Date(x.generatedAt).toLocaleDateString("pt-BR")}
                    </span>
                    <Button size="sm" onClick={() => doPrint({ kind: "extra", orderId: x.id })}>
                      <Printer className="w-3.5 h-3.5" /> Imprimir
                    </Button>
                  </div>
                  <div className="text-xs text-muted-foreground">Motivo: {x.reason}</div>
                  {x.destination && <div className="text-xs text-muted-foreground">Destino: {x.destination}</div>}
                  <div className="text-xs text-muted-foreground">
                    {x.items.map((i) => `${i.licitName ?? i.product} ×${fmtQty(i.quantity)} ${i.unit}${i.value > 0 ? ` (${fmtMoney(i.value)})` : ""}`).join(" · ")}
                    {x.totalValue > 0 && <span className="font-semibold text-foreground"> · total {fmtMoney(x.totalValue)}</span>}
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
                  <Button size="sm" variant="outline" onClick={() => doPrint(route === "—" ? { kind: "guides-all" } : { kind: "guides-route", route })}>
                    <Printer className="w-3.5 h-3.5" /> Imprimir rota {route}
                  </Button>
                  {list.some((g) => !g.confirmedAt && !g.isSupplement) && (me?.role === "ADMIN" || me?.role === "ESTOQUE") && (
                    <Button size="sm" className="ml-auto" disabled={busy === `route-${route}`} onClick={() => confirmRoute(route)}>
                      {busy === `route-${route}` ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Truck className="w-3.5 h-3.5" />}
                      Despachar rota inteira
                    </Button>
                  )}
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
                            <Badge variant="outline" className="text-amber-600 border-amber-400/60 h-5 text-[10px]">a despachar</Badge>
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
                          {!g.confirmedAt && !g.isSupplement && (me?.role === "ADMIN" || me?.role === "ESTOQUE") && (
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
            <DialogTitle className="flex items-center gap-2"><PackagePlus className="w-4 h-4" /> Pedido Extra Estoque</DialogTitle>
            <DialogDescription>
              Lançamento extra pós-despacho — acréscimo em guia suplementar separada, nunca mexe no que já foi despachado. Baixa direto do estoque físico.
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

      {/* ── Diálogo: pedido extra de fornecedor ───────────────────── */}
      <Dialog open={xOpen} onOpenChange={setXOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FilePlus2 className="w-4 h-4" /> Pedido Extra Fornecedor</DialogTitle>
            <DialogDescription>
              Acréscimo ou reposição fora do ciclo semanal — sai em documento próprio com a cara do pedido semanal, sem mexer nos pedidos da semana.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 max-h-[52vh] overflow-y-auto thin-scroll pr-1">
            <div className="space-y-1.5">
              <Label>Fornecedor</Label>
              <Select value={xSupplier} onValueChange={(v) => { setXSupplier(v); setXItems({}); }}>
                <SelectTrigger className="h-10"><SelectValue placeholder="Escolher fornecedor" /></SelectTrigger>
                <SelectContent>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}{s.licitations.filter((l) => l.active).length === 0 ? " (sem itens licitados)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Destino — quem vai receber</Label>
              <label className="flex items-center gap-2 rounded-lg border px-2 h-9 cursor-pointer">
                <input
                  type="checkbox" className="accent-primary w-4 h-4"
                  checked={xCd}
                  onChange={(e) => setXCd(e.target.checked)}
                />
                <span className="text-xs font-medium">CD — reposição de estoque</span>
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {allSchools.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 rounded-lg border px-2 h-9 cursor-pointer">
                    <input
                      type="checkbox" className="accent-primary w-4 h-4 shrink-0"
                      checked={xDest[s.id] ?? false}
                      onChange={(e) => setXDest((d) => ({ ...d, [s.id]: e.target.checked }))}
                    />
                    <span className="text-xs truncate" title={s.name}>{s.name}</span>
                  </label>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Marque o CD e/ou a(s) unidade(s) — pode ser mais de uma. Vai impresso no documento.
              </p>
            </div>
            {xSupplier && (
              <div className="space-y-1.5">
                <Label>Itens licitados do fornecedor</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(suppliers.find((s) => s.id === xSupplier)?.licitations ?? []).filter((l) => l.active).map((l) => (
                    <div key={l.productId} className="flex items-center gap-2 rounded-lg border px-2 h-9">
                      <span className="text-xs truncate flex-1" title={l.licitName ?? l.product}>{l.licitName ?? l.product}</span>
                      <Input
                        type="number" min={0} step="any" placeholder="0"
                        className="qty-input h-7 w-16 text-xs"
                        value={xItems[l.productId] ?? ""}
                        onChange={(e) => setXItems((s) => ({ ...s, [l.productId]: Number(e.target.value) || 0 }))}
                      />
                      <span className="text-[10px] text-muted-foreground w-6">{l.unit}</span>
                    </div>
                  ))}
                </div>
                {(suppliers.find((s) => s.id === xSupplier)?.licitations ?? []).filter((l) => l.active).length === 0 && (
                  <p className="text-xs text-muted-foreground">Nenhum item licitado ativo para este fornecedor — cadastre em Cadastros › Fornecedores.</p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  {Object.values(xItems).filter((v) => v > 0).length} itens selecionados
                </p>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="x-reason">Motivo (obrigatório — vai para a auditoria)</Label>
              <Textarea
                id="x-reason" rows={2} value={xReason}
                onChange={(e) => setXReason(e.target.value)}
                placeholder="Ex.: repor estoque do CD, evento na escola, faltou no pedido semanal…"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setXOpen(false)}>Cancelar</Button>
            <Button onClick={submitExtraOrder} disabled={busy === "xopen"}>
              {busy === "xopen" ? <LoaderCircle className="w-4 h-4 animate-spin" /> : "Gerar pedido extra"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── DOCUMENTO DE IMPRESSÃO (A4) ───────────────────────────────── */}
      {/* Portal no body: o print-doc sai da árvore do app para que o CSS de
          impressão possa esconder a tela inteira (body > *:not(.print-doc)) —
          sem isso, células sticky (z-10+) e fundos da view vazam por cima
          do documento impresso */}
      {printMode && createPortal(
        <div className="print-doc">
          {printMode.kind === "order" && <PrintOrder orders={orders} filterId={printMode.supplierId} />}
          {printMode.kind === "orders-all" && <PrintOrder orders={orders} filterId={null} />}
          {printMode.kind === "extra" && orders.extras.some((x) => x.id === printMode.orderId) && (
            <PrintExtraOrder x={orders.extras.find((x) => x.id === printMode.orderId)!} week={orders.week} />
          )}
          {printMode.kind === "guide" && <PrintGuide guides={guides.guides} onlyId={printMode.guideId} weekLabel={guides.week.label} />}
          {printMode.kind === "guides-all" && <PrintGuide guides={guides.guides} onlyId={null} weekLabel={guides.week.label} />}
          {printMode.kind === "guides-route" && <PrintGuide guides={guides.guides} onlyId={null} route={printMode.route} weekLabel={guides.week.label} />}
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── Impressão: pedido por fornecedor (A4 paisagem, 1 folha, P&B) ────────────
// Layout: cabeçalho institucional com brasão + nº do contrato · matriz
// produtos × escolas (nomes verticais, todas as escolas do pedido) · grade
// de assinatura + data por escola no pé da folha. Tons de cinza (impressora
// preto e branco). Com 26-27 escolas continua em 1 folha (colunas dinâmicas).
function PrintOrder({ orders, filterId }: { orders: OrderData; filterId: string | null }) {
  const list = filterId ? orders.orders.filter((o) => o.supplier.id === filterId) : orders.orders;
  return (
    <div>
      {/* o pedido do fornecedor sai em PAISAGEM para comportar todas as escolas */}
      <style>{`@media print { @page { size: A4 landscape; margin: 6mm 6mm; } }`}</style>
      {list.map((o, i) => (
        <div key={o.supplier.id} className={i > 0 ? "page-break" : ""}>
          <PrintOrderSheet o={o} week={orders.week} />
        </div>
      ))}
    </div>
  );
}

function PrintOrderSheet({ o, week }: { o: OrderData["orders"][number]; week: OrderData["week"] }) {
  const cols = orderSchools(o);
  // com todas as escolas na folha, a matriz ganha corpo: >9 produtos ativa o
  // modo denso (linha menor) para manter o pedido + assinaturas em 1 folha
  const dense = o.rows.length > 9;
  const perPage = dense ? 20 : 14; // produtos por folha; mais que isso → folhas extras
  const pages: OrderRow[][] = [];
  for (let i = 0; i < o.rows.length; i += perPage) pages.push(o.rows.slice(i, i + perPage));
  if (pages.length === 0) pages.push([]);
  // larguras: produto 35mm (régua do gestor) e o RESTO da folha se divide
  // igualmente entre as colunas de escola (até 18mm cada — fornecedor
  // pequeno não deixa a matriz amontoada à esquerda). Sem travar em 8mm:
  // com 26 escolas cada coluna ganha os mm que antes sobravam em branco
  // depois do TOTAL — a leitura dos números fica mais folgada.
  const avail = 283 - 35 - 9 - 12; // espaço sobrando para as colunas de escola
  const colW = cols.length
    ? Math.min(18, avail / cols.length)
    : 8;
  const tblW = 35 + 9 + 12 + colW * cols.length;
  const last = pages.length - 1;

  return (
    <>
      {pages.map((pageRows, pi) => (
        <div key={pi} className={pi > 0 ? "page-break" : ""}>
          <div className="po-head">
            <img src="/brasao-lrv.png" alt="" className="po-brasao" />
            <div>
              <div className="po-pref">PREFEITURA MUNICIPAL DE LUCAS DO RIO VERDE</div>
              <div className="po-secret">Secretaria Municipal de Educação · Alimentação Escolar — MT</div>
            </div>
            <div className="po-right">
              <div className="po-title">PEDIDO SEMANAL DE INSUMOS</div>
              <div>{week.label} · entrega {fmtBR(week.delivery)}</div>
              {pages.length > 1 && <div>folha {pi + 1} de {pages.length}</div>}
            </div>
          </div>

          <div className="po-suprow">
            <div><span className="po-sup-name">{o.supplier.name}</span>{o.supplier.isAF ? " · AGRICULTURA FAMILIAR" : ""}</div>
            {o.supplier.phone && <div>Fone: {o.supplier.phone}</div>}
            <div style={{ marginLeft: "auto" }}>
              <span className="po-contract">Contrato nº {o.supplier.contractNumber || "____________"}</span>
            </div>
          </div>
          {o.version > 1 && <div className="po-rev">*** REV {o.version} — SUBSTITUI A VERSÃO ANTERIOR ***</div>}

          <table className={cn("po-matrix", dense && "dense")} style={{ width: `${tblW}mm` }}>
            <colgroup>
              <col style={{ width: "35mm" }} />
              <col style={{ width: "9mm" }} />
              {cols.map((c) => <col key={c.schoolId} style={{ width: `${colW}mm` }} />)}
              <col style={{ width: "12mm" }} />
            </colgroup>
            <thead>
              <tr>
                <th className="po-th-left">Produto</th>
                <th style={{ textAlign: "center" }}>un.</th>
                {cols.map((c) => (
                  <th key={c.schoolId} className="po-vname" title={c.school}>{shortSchool(c.school, 34)}</th>
                ))}
                <th style={{ textAlign: "right" }}>TOTAL</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.productId}>
                  <td className="po-td-left">{r.licitName ?? r.product}</td>
                  <td style={{ textAlign: "center" }}>{r.unit}</td>
                  {cols.map((c) => {
                    const q = qtyOf(r, c.schoolId);
                    return <td key={c.schoolId} style={{ textAlign: "center" }}>{q > 0 ? fmtQty(q) : ""}</td>;
                  })}
                  <td className="po-col-total">{fmtQty(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* v0.20 — VALORES por item: o preço é o licitado DESTE fornecedor
              (mesmo produto com 2 fornecedores = 2 valores diferentes nos
              respectivos pedidos); "—" quando o item não tem preço cadastrado */}
          {pi === last && o.rows.some((r) => r.price > 0) && (
            <div className="po-values">
              <div className="po-values-title">
                VALORES — conforme contrato nº {o.supplier.contractNumber || "____________"}
              </div>
              <table className="po-values-table">
                <colgroup>
                  <col />
                  <col style={{ width: "22mm" }} />
                  <col style={{ width: "24mm" }} />
                  <col style={{ width: "28mm" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th className="po-th-left">Produto</th>
                    <th style={{ textAlign: "center" }}>qtd</th>
                    <th style={{ textAlign: "right" }}>vl. unit.</th>
                    <th style={{ textAlign: "right" }}>valor</th>
                  </tr>
                </thead>
                <tbody>
                  {o.rows.map((r) => (
                    <tr key={r.productId}>
                      <td className="po-td-left">{r.licitName ?? r.product}</td>
                      <td style={{ textAlign: "center" }}>{fmtQty(r.total)} {r.unit}</td>
                      <td style={{ textAlign: "right" }}>{r.price > 0 ? fmtMoney(r.price) : "—"}</td>
                      <td style={{ textAlign: "right" }}>{r.value > 0 ? fmtMoney(r.value) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="po-values-total">
                VALOR TOTAL ESTIMADO — {fmtMoney(o.totalValue)}
                <span className="po-values-note">valores licitados por item (espelho do sistema de contratos); o saldo em R$ é baixado lá a cada pedido registrado</span>
              </div>
            </div>
          )}

          {pi === last && cols.length > 0 && (
            <>
              <div className="po-sign-title">Recebimento — a escola assina no ato da entrega</div>
              <div className="po-sign-grid">
                {cols.map((c) => (
                  <div className="po-sign-cell" key={c.schoolId}>
                    <div className="po-sign-name" title={c.school}>{shortSchool(c.school, 30)}</div>
                    <div className="po-sign-line"><span className="po-sign-ass" /><span className="po-sign-date" /></div>
                    <div className="po-sign-labels"><span className="l1">Assinatura</span><span className="l2">Data</span></div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="page-foot">
            <span>Entrega direta na escola — conferir com a merendeira na chegada</span>
            <span>Documento gerado em {new Date().toLocaleString("pt-BR")} · Prefeitura de Lucas do Rio Verde · MT</span>
          </div>
        </div>
      ))}
    </>
  );
}

// ─── Impressão: pedido EXTRA de fornecedor (A4 paisagem, 1 folha, P&B) ────────
// Gêmeo do "lançamento extra" do estoque, do lado dos pedidos — e com a MESMA
// cara do pedido semanal do fornecedor: A4 paisagem, mesmo cabeçalho, mesma
// linha de fornecedor + contrato, mesma matriz visual (po-matrix). Lista de
// itens com 2 linhas em branco para anotar à mão; DESTINO (CD e/ou escolas)
// em destaque; as escolas de destino assinam no recebimento (mesma grade do
// pedido semanal) — quando o destino é só o CD, assinam Secretaria e CD.
const CD_DEST = "CD — reposição de estoque"; // token exato que a API grava
function PrintExtraOrder({ x, week }: { x: ExtraOrder; week: OrderData["week"] }) {
  const today = new Date().toLocaleDateString("pt-BR");
  const destSchools = (x.destination ?? "").split(" · ").map((s) => s.trim()).filter((s) => s && s !== CD_DEST);
  return (
    <div>
      <style>{`@media print { @page { size: A4 landscape; margin: 6mm 6mm; } }`}</style>
      <div className="po-head">
        <img src="/brasao-lrv.png" alt="" className="po-brasao" />
        <div>
          <div className="po-pref">PREFEITURA MUNICIPAL DE LUCAS DO RIO VERDE</div>
          <div className="po-secret">Secretaria Municipal de Educação · Alimentação Escolar — MT</div>
        </div>
        <div className="po-right">
          <div className="po-title">PEDIDO EXTRA DE INSUMOS</div>
          <div>{week.label} · emissão {today}</div>
        </div>
      </div>

      <div className="po-suprow">
        <div><span className="po-sup-name">{x.supplier.name}</span>{x.supplier.isAF ? " · AGRICULTURA FAMILIAR" : ""}</div>
        {x.supplier.phone && <div>Fone: {x.supplier.phone}</div>}
        <div style={{ marginLeft: "auto" }}>
          <span className="po-contract">Contrato nº {x.supplier.contractNumber || "____________"}</span>
        </div>
      </div>
      <div className="po-rev">MOTIVO: {(x.reason ?? "acréscimo fora do ciclo semanal").toUpperCase()}</div>
      {x.destination && (
        <div className="po-dest">DESTINO: <b>{x.destination}</b></div>
      )}

      <table className="po-matrix xlist">
        <colgroup>
          <col style={{ width: "20mm" }} />
          <col />
          <col style={{ width: "22mm" }} />
          <col style={{ width: "14mm" }} />
          {/* v0.20 — vl. unit. + valor: mesmo produto com 2 fornecedores são
              2 preços diferentes — cada pedido sai com O preço do seu fornecedor */}
          <col style={{ width: "22mm" }} />
          <col style={{ width: "26mm" }} />
        </colgroup>
        <thead>
          <tr>
            <th className="po-th-left">Código</th>
            <th className="po-th-left">Produto</th>
            <th style={{ textAlign: "right" }}>Qtd</th>
            <th style={{ textAlign: "center" }}>un.</th>
            <th style={{ textAlign: "right" }}>vl. unit.</th>
            <th style={{ textAlign: "right" }}>valor</th>
          </tr>
        </thead>
        <tbody>
          {x.items.map((it) => (
            <tr key={it.productId}>
              <td className="po-td-left">{it.licitCode ?? "—"}</td>
              <td className="po-td-left t-strong">{it.licitName ?? it.product}</td>
              <td className="t-strong">{fmtQty(it.quantity)}</td>
              <td style={{ textAlign: "center" }}>{it.unit}</td>
              <td style={{ textAlign: "right" }}>{it.price > 0 ? fmtMoney(it.price) : "—"}</td>
              <td style={{ textAlign: "right" }}>{it.value > 0 ? fmtMoney(it.value) : "—"}</td>
            </tr>
          ))}
          {[0, 1].map((i) => (
            <tr key={`blank-${i}`} className="blank-row"><td /><td /><td /><td /><td /><td /></tr>
          ))}
          {x.totalValue > 0 && (
            <tr className="po-tr-total">
              <td colSpan={5} style={{ textAlign: "right" }}>VALOR TOTAL ESTIMADO</td>
              <td style={{ textAlign: "right" }}>{fmtMoney(x.totalValue)}</td>
            </tr>
          )}
        </tbody>
      </table>

      {destSchools.length > 0 ? (
        <>
          <div className="po-sign-title">Recebimento — a escola/unidade assina no ato da entrega</div>
          <div className="po-sign-grid">
            {destSchools.map((name) => (
              <div className="po-sign-cell" key={name}>
                <div className="po-sign-name" title={name}>{shortSchool(name, 34)}</div>
                <div className="po-sign-line"><span className="po-sign-ass" /><span className="po-sign-date" /></div>
                <div className="po-sign-labels"><span className="l1">Assinatura</span><span className="l2">Data</span></div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="po-ass">
          <div>Solicitação — Secretaria de Educação</div>
          <div>Recebimento — Estoque CD</div>
        </div>
      )}

      <div className="page-foot">
        <span>Pedido fora do ciclo semanal — registrado na auditoria</span>
        <span>Documento gerado em {new Date().toLocaleString("pt-BR")} · Prefeitura de Lucas do Rio Verde · MT</span>
      </div>
    </div>
  );
}

// ─── Impressão: guia de despacho (A4 paisagem, 2 vias LADO A LADO) ──────────
// Mesma identidade do pedido do fornecedor: brasão + cabeçalho institucional,
// preto e branco. Cada via ocupa METADE da folha (esquerda fica na escola,
// direita com o conferente do CD — corta na linha tracejada) e ganha a altura
// INTEIRA do A4 paisagem: itens + 2 linhas em branco de reserva (para preencher
// à mão se faltar algo na hora da conferência) + assinaturas sem aperto.
// O "Nº" do título é o número da GUIA — as duas vias são o mesmo documento
// (como as vias de uma nota fiscal); a tarja preta identifica qual é qual.
function PrintGuide({ guides, onlyId, route, weekLabel }: { guides: Guide[]; onlyId: string | null; route?: string; weekLabel?: string }) {
  let list = onlyId ? guides.filter((g) => g.id === onlyId) : guides;
  if (route) list = list.filter((g) => (g.route ?? "—") === route);
  const today = new Date().toLocaleDateString("pt-BR");
  return (
    <div>
      <style>{`@media print { @page { size: A4 landscape; margin: 6mm 6mm; } }`}</style>
      {list.map((g, gi) => (
        <div key={g.id} className={gi > 0 ? "page-break" : ""}>
          <div className="guide-cols">
            {(["1ª VIA — ESCOLA", "2ª VIA — CONFERENTE DO CD"] as const).map((via, vi) => (
              <div key={vi} className={cn("po-via", g.items.length > 20 && "dense")}>
                <div className="po-head">
                  <img src="/brasao-lrv.png" alt="" className="po-brasao" style={{ width: "9mm" }} />
                  <div>
                    <div className="po-pref">PREFEITURA MUNICIPAL DE LUCAS DO RIO VERDE</div>
                    <div className="po-secret">Secretaria Municipal de Educação · Alimentação Escolar — MT</div>
                  </div>
                  <div className="po-right">
                    <div className="po-title">GUIA DE DESPACHO Nº {String(g.number).padStart(2, "0")}</div>
                    <div>{weekLabel ? `${weekLabel} · ` : ""}despacho {today}</div>
                  </div>
                </div>

                <div className="po-suprow">
                  <div>
                    Escola: <span className="po-sup-name">{g.school}</span>
                    {" · "}Rota {g.route ?? "—"}
                    {g.contactName ? ` · contato ${g.contactName}` : ""}
                  </div>
                  <div style={{ marginLeft: "auto" }}><span className="po-via-tag">{via}</span></div>
                </div>
                {g.isSupplement && <div className="po-rev">*** GUIA SUPLEMENTAR — {g.reason ?? "acréscimo pós-despacho"} ***</div>}

                <table className="print-table">
                  <colgroup>
                    <col style={{ width: "15mm" }} />
                    <col />
                    <col style={{ width: "17mm" }} />
                    <col style={{ width: "9mm" }} />
                    <col style={{ width: "11mm" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Produto</th>
                      <th style={{ textAlign: "right" }}>Qtd</th>
                      <th style={{ textAlign: "center" }}>un.</th>
                      <th style={{ textAlign: "center" }}>OK</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.items.map((it) => (
                      <tr key={it.productId}>
                        <td className="t-strong">{it.licitCode ?? "—"}</td>
                        <td>{it.product}</td>
                        <td className="t-strong" style={{ textAlign: "right" }}>{fmtQty(it.quantity)}</td>
                        <td style={{ textAlign: "center" }}>{it.unit}</td>
                        <td style={{ textAlign: "center" }}>☐</td>
                      </tr>
                    ))}
                    {[0, 1].map((i) => (
                      <tr key={`blank-${i}`} className="blank-row">
                        <td /><td /><td /><td />
                        <td style={{ textAlign: "center" }}>☐</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="po-ass">
                  <div>Merendeira da escola</div>
                  <div>Conferente do CD</div>
                  <div>Data / hora</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
