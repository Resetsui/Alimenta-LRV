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
  Printer, LoaderCircle, Truck, CheckCircle2, PackagePlus, Leaf, RotateCcw, Route, FilePlus2, Send,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";

// v0.28 — bandeja do contratos: os pedidos perecíveis da semana ENVIADA
// podem ir, daqui, para a bandeja do sistema de contratos — lá o empenho de
// cada item é proposto (chamada pública, FNDE, zerar dotação) e só a
// confirmação do auxiliar debita o saldo. Chip discreto mostra a situação.
// v0.27 — rota de impressão de um fornecedor (ferramenta "Rotas" da aba
// Impressos): escolas e produtos marcados; lista VAZIA = todos. O par
// produto × escola do pedido vai para a PRIMEIRA rota que casar.
interface SupplierRoute { id: string; name: string; schools: string[]; products: string[] }
interface OrderRow { productId: string; product: string; licitName: string | null; unit: string; total: number; price: number; value: number; perSchool: { schoolId: string; school: string; phase: string | null; quantity: number }[] }
interface ExtraOrder {
  id: string; reason: string | null; destination: string | null; generatedAt: string;
  perSchool: boolean; hasCd: boolean;
  supplier: { id: string; name: string; isAF: boolean; phone: string | null; contractNumber: string | null };
  items: { productId: string; product: string; licitName: string | null; licitCode: string | null; unit: string; quantity: number; price: number; value: number; perSchool: { schoolId: string; school: string; phase: string | null; quantity: number }[] }[];
  totalValue: number;
}
interface OrderData {
  week: { id: string; label: string; delivery: string; status: string };
  orders: { supplier: { id: string; name: string; isAF: boolean; email: string | null; phone: string | null; contractNumber: string | null; routes: SupplierRoute[] | null }; version: number; generatedAt: string; rows: OrderRow[]; totalValue: number }[];
  extras: ExtraOrder[];
  schools: { id: string; name: string; phase: string | null }[];
}
interface SupplierWithLicits {
  id: string; name: string; isAF: boolean; phone: string | null; contractNumber: string | null; active: boolean;
  routes: SupplierRoute[] | null;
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

// ─── v0.27 — reparte o pedido do fornecedor em BLOCOS DE ROTA ──────────────
// Cada par (produto × escola) do pedido vai para a PRIMEIRA rota que casar:
//   · produto ∈ rota.products (lista vazia = todos os produtos) E
//   · escola  ∈ rota.schools  (lista vazia = todas as unidades)
// O que nenhuma rota casa fica no bloco PADRÃO (a página de sempre, sem
// faixa de rota) — nada de quantidade sumir: a soma dos blocos é sempre o
// pedido inteiro. Fornecedor sem rotas = 1 bloco único, byte a byte igual
// ao impresso de sempre (a repartição nem entra). TOTAL e valor de cada
// linha são RECALCULADOS dentro do bloco (a página da rota mostra o total
// DELA, não o da semana).
interface OrderBlock {
  route: { id: string; name: string } | null;
  rows: OrderRow[];
  cols: { schoolId: string; school: string; phase: string | null }[];
}
function splitOrderBlocks(o: OrderData["orders"][number]): OrderBlock[] {
  const routes = (o.supplier.routes ?? []).filter((r) => r && typeof r.name === "string" && r.name.trim());
  if (routes.length === 0) return [{ route: null, rows: o.rows, cols: orderSchools(o) }];
  const buckets = new Map<string, { route: OrderBlock["route"]; rows: Map<string, OrderRow>; cols: Map<string, OrderBlock["cols"][number]> }>();
  const bucketOf = (rt: SupplierRoute | null) => {
    const key = rt?.id ?? "__padrao__";
    let b = buckets.get(key);
    if (!b) { b = { route: rt ? { id: rt.id, name: rt.name.trim() } : null, rows: new Map(), cols: new Map() }; buckets.set(key, b); }
    return b;
  };
  for (const r of o.rows) {
    if (r.perSchool.length === 0) { // item sem unidade (não ocorre no semanal): fica no padrão, inteiro
      bucketOf(null).rows.set(r.productId, { ...r });
      continue;
    }
    for (const ps of r.perSchool) {
      const rt = routes.find((rt) =>
        (rt.products?.length ? rt.products.includes(r.productId) : true) &&
        (rt.schools?.length ? rt.schools.includes(ps.schoolId) : true)) ?? null;
      const b = bucketOf(rt);
      const cur = b.rows.get(r.productId) ?? { ...r, perSchool: [], total: 0, value: 0 };
      cur.perSchool.push(ps);
      cur.total += ps.quantity;
      cur.value = cur.price > 0 ? cur.price * cur.total : 0;
      b.rows.set(r.productId, cur);
      if (!b.cols.has(ps.schoolId)) b.cols.set(ps.schoolId, { schoolId: ps.schoolId, school: ps.school, phase: ps.phase });
    }
  }
  const blocks: OrderBlock[] = [];
  for (const rt of [null, ...routes]) {
    const b = buckets.get(rt?.id ?? "__padrao__");
    if (!b || b.rows.size === 0) continue;
    blocks.push({
      route: b.route,
      rows: [...b.rows.values()].sort((a, c) => (a.licitName ?? a.product).localeCompare(c.licitName ?? c.product)),
      cols: [...b.cols.values()].sort((a, c) => phaseSeqOf(a.school, a.phase) - phaseSeqOf(c.school, c.phase) || a.school.localeCompare(c.school)),
    });
  }
  return blocks;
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

// ─── Paginação por orçamento de altura (mm) — pedido semanal e extra ────────
// A4 paisagem: 210mm − 2×6mm de margem = 198mm úteis. Constantes CALIBRADAS
// na prévia impressa do Chrome (medidas do PDF em pt→mm): cabeçalho + linha do
// fornecedor ≈ 26mm · tarja REV ≈ 5,5mm · linha de MOTIVO/DESTINO ≈ 5,5mm cada
// · rodapé ≈ 7mm · cabeçalho da matriz (nomes verticais) ≈ 19,5mm · linha de
// item ≈ 4,5mm por linha de texto no modo denso (5,0mm no normal) · linha da
// grade de assinatura ≈ 12,3mm. A folha recebe TODOS os itens que couberem no
// orçamento — nada de empurrar item para a folha 2 com espaço sobrando na 1
// (o caso dos 2 produtos da prévia v0.25); a assinatura fica no pé da última
// folha de itens quando cabe e ganha folha própria quando não cabe.
const PAGE_USABLE_H = 198;
const SHEET_TOP_H = 26; // cabeçalho institucional + linha do fornecedor
const BANNER_H = 5.5; // tarja REV (semanal) ou MOTIVO/DESTINO (extra)
const SHEET_FOOT_H = 7;
const MATRIX_HEAD_H = 19.5; // thead com nomes verticais das unidades
const SIGN_COLS = 5; // po-sign-grid: minmax(50mm,1fr) em ~283mm → 5 células/linha
const estRowH = (name: string, dense: boolean) => {
  // coluna de produto: 35mm a ~7pt ≈ 24 caracteres por linha (nome quebra)
  const lines = Math.max(1, Math.ceil(name.length / 24));
  return lines * (dense ? 4.5 : 5.0) + 0.3;
};
const signBlockH = (cells: number) =>
  6 /*título*/ + Math.max(1, Math.ceil(cells / SIGN_COLS)) * 12.3 /*células + vão*/;
// divide as linhas em folhas: cada folha comporta (budget − cabeçalho da
// matriz) de itens; sempre ao menos 1 item por folha (nome comprido demais)
function splitRowsByBudget<T>(rows: T[], rowH: (r: T) => number, budget: number): T[][] {
  const pages: T[][] = [];
  let cur: T[] = [];
  let used = 0;
  for (const r of rows) {
    const h = rowH(r);
    if (cur.length > 0 && MATRIX_HEAD_H + used + h > budget) { pages.push(cur); cur = []; used = 0; }
    cur.push(r);
    used += h;
  }
  pages.push(cur);
  return pages;
}
// larguras da matriz: produto 35mm (régua do gestor) e o RESTO da folha se
// divide igualmente entre as colunas de unidade (até 18mm cada — pedido
// pequeno não deixa a matriz amontoada à esquerda; com 26 escolas cada
// coluna ganha os mm que sobravam em branco depois do TOTAL)
function matrixColW(nCols: number): number {
  const avail = 283 - 35 - 9 - 12;
  return nCols ? Math.min(18, avail / nCols) : 8;
}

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
  // v0.27 — configuração de rotas de impressão (fornecedor em edição)
  const [rtSupplier, setRtSupplier] = useState<SupplierWithLicits | null>(null);
  const [xOpen, setXOpen] = useState(false);
  const [xSupplier, setXSupplier] = useState("");
  // v0.25 — quantidade POR DESTINO: productId → (chave do destino → qtd).
  // A chave "CD" é o estoque; o demais é o id da escola/unidade marcada.
  const [xItems, setXItems] = useState<Record<string, Record<string, number>>>({});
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

  // v0.28 — bandeja do contratos: chip de situação da semana + envio (admin).
  // A tabela da ponte pode não existir ainda (SQL do Supabase pendente) — o
  // chip só fica vazio, nunca estoura erro na tela.
  const [bandejaChip, setBandejaChip] = useState("");
  const loadBandejaChip = (weekId: string) => {
    if (!weekId) { setBandejaChip(""); return; }
    api<{ counts: { pendentes: number; confirmados: number; rejeitados: number } }>(`/api/bandeja?weekId=${weekId}`)
      .then((r) => {
        const c = r.counts;
        const parts: string[] = [];
        if (c.pendentes) parts.push(`${c.pendentes} na bandeja do contratos`);
        if (c.confirmados) parts.push(`${c.confirmados} confirmado${c.confirmados > 1 ? "s" : ""} lá`);
        if (c.rejeitados) parts.push(`${c.rejeitados} recusado${c.rejeitados > 1 ? "s" : ""} lá`);
        setBandejaChip(parts.join(" · "));
      })
      .catch(() => setBandejaChip(""));
  };
  useEffect(() => { if (activeWeekId) loadBandejaChip(activeWeekId); else setBandejaChip(""); }, [activeWeekId]);

  const enviarBandeja = async () => {
    if (!activeWeekId) return;
    setBusy("bandeja");
    try {
      const r = await api<{ semana: string; entrega: string | null; enviados: { fornecedor: string; itens: number; total: number; situacao: string }[] }>(
        "/api/bandeja", { method: "POST", body: JSON.stringify({ weekId: activeWeekId }) },
      );
      toast.success(`Bandeja atualizada — ${r.semana}${r.entrega ? ` · entrega ${r.entrega}` : ""}`);
      for (const e of r.enviados) {
        if (e.itens > 0) toast.success(`${e.fornecedor}: ${e.situacao} — ${e.itens} item${e.itens > 1 ? "s" : ""}, ${fmtMoney(e.total)} estimado`);
        else toast.info(`${e.fornecedor}: ${e.situacao}`);
      }
      loadBandejaChip(activeWeekId);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(""); }
  };

  const doPrint = (mode: PrintMode) => {
    setPrintMode(mode);
    setTimeout(() => { window.print(); }, 120);
  };
  useEffect(() => {
    const after = () => setPrintMode(null);
    window.addEventListener("afterprint", after);
    return () => window.removeEventListener("afterprint", after);
  }, []);

  // v0.27 — abre o diálogo de rotas do fornecedor do card; se o fornecedor
  // não estiver na lista de cadastros (inativo depois do pedido), monta um
  // espelho a partir do próprio pedido para não travar a configuração
  const openRoutes = (o: OrderData["orders"][number]) => {
    const sup = suppliers.find((s) => s.id === o.supplier.id);
    setRtSupplier(sup ?? {
      id: o.supplier.id, name: o.supplier.name, isAF: o.supplier.isAF, phone: o.supplier.phone,
      contractNumber: o.supplier.contractNumber, active: true, routes: o.supplier.routes,
      licitations: o.rows.map((r) => ({ productId: r.productId, product: r.product, unit: r.unit, licitName: r.licitName, balance: 0, active: true })),
    });
  };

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
  // e DESTINO obrigatórios, impresso no MESMO FORMATO do pedido semanal do
  // fornecedor (matriz produto × destino). v0.25: cada unidade marcada pode
  // receber uma QUANTIDADE DIFERENTE de cada produto (não vai a mesma qtd
  // para todos — o pedido de 09/11).
  const submitExtraOrder = async () => {
    if (!xSupplier) return toast.error("Escolha o fornecedor");
    // achata a matriz produto × destino em 1 linha por célula preenchida
    const items = Object.entries(xItems).flatMap(([productId, byDest]) =>
      xDests
        .filter((d) => (byDest[d.key] ?? 0) > 0)
        .map((d) => ({ productId, schoolId: d.key === "CD" ? null : d.key, quantity: byDest[d.key] })),
    );
    if (items.length === 0) return toast.error("Acrescente pelo menos 1 item — digite a quantidade nas células da matriz");
    if (xReason.trim().length < 3) return toast.error("Descreva o motivo (mínimo 3 letras)");
    if (!xCd && xDests.length === 0) return toast.error("Informe o destino — marque o CD ou a(s) escola(s)/unidade(s) que vai(vão) receber");
    setBusy("xopen");
    try {
      await api("/api/orders", {
        method: "POST",
        body: JSON.stringify({ action: "extra", weekId: activeWeekId, supplierId: xSupplier, items, reason: xReason.trim(), cd: xCd, schoolIds: xDests.filter((d) => d.key !== "CD").map((d) => d.key) }),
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

  // destinos ativos do pedido extra (CD + unidades marcadas, na ordem da rede)
  // — viram as colunas da matriz de digitação e as colunas do impresso
  const xDests = useMemo(
    () => [
      ...(xCd ? [{ key: "CD", label: "CD", full: "CD — reposição de estoque" }] : []),
      ...allSchools.filter((s) => xDest[s.id]).map((s) => ({ key: s.id, label: shortSchool(s.name, 14), full: s.name })),
    ],
    [xCd, xDest, allSchools],
  );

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
    // v0.30 — skeleton no lugar do spinner
    return (
      <div className="p-4 sm:p-6 space-y-4">
        <div className="h-8 w-56 rounded-md bg-accent animate-pulse" />
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-20 rounded-xl bg-accent animate-pulse" />)}
        </div>
        <div className="h-80 rounded-xl bg-accent animate-pulse" />
      </div>
    );
  }

  const totalPend = guides.guides.filter((g) => !g.confirmedAt && !g.isSupplement).length;

  return (
    <>
      <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
        {/* v0.40 — cabeçalho despoluído: os botões de AÇÃO da semana (extras,
            imprimir tudo, bandeja) descem para uma barra própria junto das
            abas — antes ficavam espremidas no título com cara de sobrando */}
        <PageHeader icon={Printer} title="Impressos" desc={
          <>
            {weekLabel} · pedidos por fornecedor (A4) e guias de despacho do CD (2 vias lado a lado no A4 paisagem)
          </>
        } className="w-full">
          {me?.role === "ADMIN" && (
            <Button size="sm" variant="outline" onClick={() => { setXSupplier(""); setXItems({}); setXReason(""); setXCd(false); setXDest({}); setXOpen(true); }}>
              <FilePlus2 className="w-3.5 h-3.5" /> Pedido Extra Fornecedor
            </Button>
          )}
          {me?.role === "ADMIN" && guides.week.status === "ENVIADA" && (
            <Button size="sm" variant="outline" onClick={() => setSupOpen(true)}>
              <PackagePlus className="w-3.5 h-3.5" /> Pedido Extra Estoque
            </Button>
          )}
        </PageHeader>

        <Tabs defaultValue="pedidos">
          <div className="flex flex-wrap items-center gap-2">
            <TabsList>
              <TabsTrigger value="pedidos">Pedidos por fornecedor</TabsTrigger>
              <TabsTrigger value="guias">
                Guias de despacho
                {totalPend > 0 && <Badge className="ml-1.5 h-4 px-1.5 text-[10px] bg-amber-500 text-white">{totalPend}</Badge>}
              </TabsTrigger>
            </TabsList>
            {/* ações em massa da aba ativa — ao lado dos tabs, onde a mão já está */}
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              <TabsContent value="pedidos" className="m-0 flex flex-wrap items-center gap-2">
                {orders.orders.length > 1 && (
                  <Button size="sm" variant="outline" onClick={() => doPrint({ kind: "orders-all" })}>
                    <Printer className="w-3.5 h-3.5" /> Imprimir todos ({orders.orders.length})
                  </Button>
                )}
                {me?.role === "ADMIN" && orders.week.status === "ENVIADA" && orders.orders.length > 0 && (
                  <Button size="sm" variant="outline" disabled={busy === "bandeja"} onClick={enviarBandeja}>
                    <Send className="w-3.5 h-3.5" /> {busy === "bandeja" ? "Enviando…" : "Enviar à bandeja do Contratos"}
                  </Button>
                )}
                {bandejaChip && <span className="text-xs text-muted-foreground">{bandejaChip}</span>}
              </TabsContent>
              <TabsContent value="guias" className="m-0">
                {guides.guides.length > 1 && (
                  <Button size="sm" variant="outline" onClick={() => doPrint({ kind: "guides-all" })}>
                    <Printer className="w-3.5 h-3.5" /> Imprimir todas as guias ({guides.guides.length})
                  </Button>
                )}
              </TabsContent>
            </div>
          </div>

          {/* ── PEDIDOS ───────────────────────────────────────────────── */}
          <TabsContent value="pedidos" className="mt-3 space-y-3">
            {orders.orders.length === 0 && orders.extras.length === 0 && (
              <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">
                Nenhum pedido gerado — distribua a semana primeiro.
              </CardContent></Card>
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
                    {o.supplier.routes && o.supplier.routes.length > 0 && (
                      <Badge variant="outline" className="h-5 text-[10px]">
                        <Route className="w-3 h-3 mr-1" /> {o.supplier.routes.length} rota{o.supplier.routes.length > 1 ? "s" : ""}
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground ml-auto tabular-nums">
                      {o.rows.length} produtos · {cols.length} escolas · entrega {fmtBR(orders.week.delivery)}
                      {o.totalValue > 0 && ` · ${fmtMoney(o.totalValue)} estimado`}
                    </span>
                    <Button size="sm" onClick={() => doPrint({ kind: "order", supplierId: o.supplier.id })}>
                      <Printer className="w-3.5 h-3.5" /> Imprimir
                    </Button>
                    {me?.role === "ADMIN" && (
                      <Button size="sm" variant="outline" onClick={() => openRoutes(o)}>
                        <Route className="w-3.5 h-3.5" /> Rotas
                      </Button>
                    )}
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
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FilePlus2 className="w-4 h-4" /> Pedido Extra Fornecedor</DialogTitle>
            <DialogDescription>
              Acréscimo ou reposição fora do ciclo semanal — sai em documento próprio com a cara do pedido semanal, sem mexer nos pedidos da semana. Cada destino marcado recebe a sua própria quantidade de cada produto.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 max-h-[60vh] overflow-y-auto thin-scroll pr-1">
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
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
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
                Marque o CD e/ou a(s) unidade(s) — pode ser mais de uma. Cada destino vira uma coluna na matriz abaixo e no documento impresso.
              </p>
            </div>
            {xSupplier && (
              <div className="space-y-1.5">
                <Label>Itens licitados — quantidade por destino</Label>
                {xDests.length === 0 ? (
                  <p className="text-xs text-muted-foreground rounded-lg border border-dashed p-3">
                    Marque acima o CD e/ou as unidades que vão receber para digitar as quantidades.
                  </p>
                ) : (
                  <div className="overflow-x-auto thin-scroll rounded-lg border max-h-64">
                    <table className="text-xs tabular-nums" style={{ minWidth: 150 + xDests.length * 74 + 58 }}>
                      <thead className="bg-muted sticky top-0 z-10">
                        <tr>
                          <th className="text-left px-2 py-1.5 border-r sticky left-0 z-20 bg-muted min-w-[150px]">Produto</th>
                          {xDests.map((d) => (
                            <th key={d.key} className="px-1.5 py-1.5 border-r min-w-[74px]" title={d.full}>
                              <span className="block text-[10px] leading-[1.2] text-center line-clamp-2">{d.label}</span>
                            </th>
                          ))}
                          <th className="px-2 py-1.5 text-right sticky right-0 z-20 bg-muted border-l min-w-[58px]">TOTAL</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(suppliers.find((s) => s.id === xSupplier)?.licitations ?? []).filter((l) => l.active).map((l) => {
                          const byDest = xItems[l.productId] ?? {};
                          const tot = xDests.reduce((s, d) => s + (byDest[d.key] ?? 0), 0);
                          return (
                            <tr key={l.productId} className="border-t">
                              <td className="px-2 py-1 border-r font-medium sticky left-0 z-10 bg-card" title={l.licitName ?? l.product}>{l.licitName ?? l.product}</td>
                              {xDests.map((d) => (
                                <td key={d.key} className="border-r px-1 py-0.5">
                                  <Input
                                    type="number" min={0} step="any" placeholder="0"
                                    className="qty-input h-7 w-full text-xs"
                                    value={byDest[d.key] ?? ""}
                                    onChange={(e) => setXItems((s) => ({ ...s, [l.productId]: { ...s[l.productId], [d.key]: Number(e.target.value) || 0 } }))}
                                  />
                                </td>
                              ))}
                              <td className="px-2 py-1 text-right font-bold sticky right-0 z-10 bg-card border-l">{tot > 0 ? fmtQty(tot) : ""}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {(suppliers.find((s) => s.id === xSupplier)?.licitations ?? []).filter((l) => l.active).length === 0 && (
                  <p className="text-xs text-muted-foreground">Nenhum item licitado ativo para este fornecedor — cadastre em Cadastros › Fornecedores.</p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  {Object.values(xItems).filter((byDest) => xDests.some((d) => (byDest[d.key] ?? 0) > 0)).length} itens com quantidade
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

      {/* ── v0.27 — Diálogo: rotas de impressão do fornecedor ──────────── */}
      {rtSupplier && (
        <RoutesDialog
          supplier={rtSupplier}
          schools={allSchools}
          onClose={() => setRtSupplier(null)}
          onSaved={() => {
            load();
            api<{ suppliers: SupplierWithLicits[] }>("/api/suppliers")
              .then((r) => setSuppliers(r.suppliers.filter((s) => s.active)))
              .catch(() => {});
          }}
        />
      )}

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

// ─── v0.27 — configuração de ROTAS de impressão por fornecedor ─────────────
// Ferramenta da aba Impressos (botão "Rotas" no card do fornecedor, só Adm).
// Cada rota tem nome + unidades + produtos (lista vazia = TODOS). No impresso,
// cada par produto × escola entra na PRIMEIRA rota que casar e vira um bloco
// com página própria no MESMO documento; o que não casar fica na página
// padrão, como sempre saiu. Caso clássico: fornecedor que entrega em todas as
// escolas mas só um produto (rota por produto) e rotas por região (rota por
// unidades). Salvamento vai para a auditoria.
function RoutesDialog({ supplier, schools, onClose, onSaved }: {
  supplier: SupplierWithLicits;
  schools: { id: string; name: string; phase: string | null }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [list, setList] = useState<SupplierRoute[]>(() =>
    (supplier.routes ?? []).map((r) => ({ id: r.id, name: r.name, schools: [...(r.schools ?? [])], products: [...(r.products ?? [])] })));
  const [busy, setBusy] = useState(false);

  const patch = (i: number, p: Partial<SupplierRoute>) =>
    setList((l) => l.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const toggle = (i: number, field: "schools" | "products", id: string) =>
    setList((l) => l.map((r, k) => (k === i
      ? { ...r, [field]: r[field].includes(id) ? r[field].filter((x) => x !== id) : [...r[field], id] }
      : r)));
  const add = () => setList((l) => [...l, { id: crypto.randomUUID(), name: `Rota ${l.length + 1}`, schools: [], products: [] }]);
  const remove = (i: number) => setList((l) => l.filter((_, k) => k !== i));

  const save = async () => {
    setBusy(true);
    try {
      await api("/api/suppliers", { method: "PATCH", body: JSON.stringify({ id: supplier.id, routes: list }) });
      toast.success("Rotas salvas — valem a partir da próxima impressão");
      onSaved();
      onClose();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const sortedSchools = useMemo(
    () => [...schools].sort((a, b) => phaseSeqOf(a.name, a.phase) - phaseSeqOf(b.name, b.phase) || a.name.localeCompare(b.name)),
    [schools],
  );
  const prods = supplier.licitations.filter((l) => l.active);

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Route className="w-4 h-4" /> Rotas de impressão — {supplier.name}</DialogTitle>
          <DialogDescription>
            Cada rota vira uma página própria no pedido impresso (mesmo documento). Uma linha produto × unidade entra na PRIMEIRA rota que casar —
            deixe unidades ou produtos em branco para valerem &quot;todos&quot;. O que não casar nenhuma rota sai na página padrão, como sempre saiu.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 max-h-[55vh] overflow-y-auto thin-scroll pr-1">
          {list.length === 0 && (
            <p className="text-xs text-muted-foreground rounded-lg border border-dashed p-3">
              Nenhuma rota — o fornecedor imprime como sempre: tudo em uma folha (e a assinatura em outra, quando a matriz é grande).
            </p>
          )}
          {list.map((r, i) => (
            <div key={r.id} className="rounded-lg border p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Input value={r.name} onChange={(e) => patch(i, { name: e.target.value })} placeholder="Nome da rota (ex.: Rota A — zona norte)" className="h-9" />
                <Button variant="ghost" size="sm" className="text-destructive shrink-0" onClick={() => remove(i)}>Remover</Button>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Unidades da rota — {r.schools.length ? `${r.schools.length} marcada(s)` : "TODAS"}</Label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {sortedSchools.map((s) => (
                    <label key={s.id} className="flex items-center gap-1.5 rounded border px-2 h-8 cursor-pointer">
                      <input
                        type="checkbox" className="accent-primary w-3.5 h-3.5 shrink-0"
                        checked={r.schools.includes(s.id)} onChange={() => toggle(i, "schools", s.id)}
                      />
                      <span className="text-xs truncate" title={s.name}>{shortSchool(s.name, 26)}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Produtos da rota — {r.products.length ? `${r.products.length} marcado(s)` : "TODOS"}</Label>
                <div className="flex flex-wrap gap-1.5">
                  {prods.map((l) => (
                    <label key={l.productId} className="flex items-center gap-1.5 rounded border px-2 h-8 cursor-pointer">
                      <input
                        type="checkbox" className="accent-primary w-3.5 h-3.5 shrink-0"
                        checked={r.products.includes(l.productId)} onChange={() => toggle(i, "products", l.productId)}
                      />
                      <span className="text-xs">{l.licitName ?? l.product}</span>
                    </label>
                  ))}
                </div>
                {prods.length === 0 && (
                  <p className="text-[11px] text-muted-foreground">Nenhum item licitado ativo — a rota pode ficar só por unidades.</p>
                )}
              </div>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={add} className="w-full border-dashed">
            <Route className="w-3.5 h-3.5" /> Nova rota
          </Button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={save} disabled={busy}>
            {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : "Salvar rotas"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Impressão: pedido por fornecedor (A4 paisagem, P&B) ────────────────────
// Layout: cabeçalho institucional com brasão + nº do contrato · matriz
// produtos × escolas (nomes verticais, todas as escolas do pedido) · grade
// de assinatura + data por escola. Tons de cinza (impressora preto e branco).
// v0.25: SEM valores em R$ — o pedido é documento de conferência de
// quantidade; as assinaturas ficam no pé da MESMA folha quando cabem e,
// quando a matriz é grande demais, ganham folha própria ("folha 2 de 2").
// v0.27: fornecedor com ROTAS configuradas sai repartido — página padrão
// (o que não casou rota) + um bloco por rota, cada um com a matriz e as
// assinaturas das unidades DELA; a numeração "folha X de Y" atravessa o
// documento inteiro. Sem rotas, o resultado é idêntico ao de sempre.
function PrintOrder({ orders, filterId }: { orders: OrderData; filterId: string | null }) {
  const list = filterId ? orders.orders.filter((o) => o.supplier.id === filterId) : orders.orders;
  return (
    <div>
      {/* o pedido do fornecedor sai em PAISAGEM para comportar todas as escolas */}
      <style>{`@media print { @page { size: A4 landscape; margin: 6mm 6mm; } }`}</style>
      {list.map((o, i) => (
        <PrintOrderDoc key={o.supplier.id} o={o} week={orders.week} docBreak={i > 0} />
      ))}
    </div>
  );
}

// layout pré-calculado de um bloco (paginação por orçamento em mm + colunas)
interface LaidBlock {
  b: OrderBlock;
  dense: boolean;
  pages: OrderRow[][];
  signOnItemsPage: boolean;
  sheets: number; // folhas de itens (+1 quando a assinatura ganha folha própria)
  colW: number;
  tblW: number;
}
function layBlock(o: OrderData["orders"][number], b: OrderBlock): LaidBlock {
  // com as escolas do bloco na folha, a matriz ganha corpo: >9 produtos ativa
  // o modo denso (linha menor) para manter o pedido + assinaturas em 1 folha
  const dense = b.rows.length > 9;
  // orçamento da folha: 198 úteis − topo − tarjas (REV e/ou ROTA) − rodapé
  const banners = (o.version > 1 ? 1 : 0) + (b.route ? 1 : 0);
  const budget = PAGE_USABLE_H - SHEET_TOP_H - BANNER_H * banners - SHEET_FOOT_H;
  const pages = splitRowsByBudget(b.rows, (r) => estRowH(r.licitName ?? r.product, dense), budget);
  const hasSign = b.cols.length > 0;
  const signH = signBlockH(b.cols.length);
  const lastMatrixH = MATRIX_HEAD_H + pages[pages.length - 1].reduce((s, r) => s + estRowH(r.licitName ?? r.product, dense), 0);
  const signOnItemsPage = hasSign && lastMatrixH + signH <= budget;
  const colW = matrixColW(b.cols.length);
  const tblW = 35 + 9 + 12 + colW * b.cols.length;
  return { b, dense, pages, signOnItemsPage, sheets: pages.length + (hasSign && !signOnItemsPage ? 1 : 0), colW, tblW };
}

function PrintOrderDoc({ o, week, docBreak }: { o: OrderData["orders"][number]; week: OrderData["week"]; docBreak: boolean }) {
  const laid = splitOrderBlocks(o).map((b) => layBlock(o, b));
  const totalPages = laid.reduce((s, l) => s + l.sheets, 0);
  // folhas do documento em sequência: itens de cada bloco (assinatura no pé
  // da última quando cabe) + folha própria de assinatura por bloco quando
  // não couber; a numeração atravessa padrão + rotas
  const units = laid.flatMap((l) => {
    const arr = l.pages.map((rows, pi) => ({ l, rows, signOnly: false, showSign: l.signOnItemsPage && pi === l.pages.length - 1 }));
    if (l.b.cols.length > 0 && !l.signOnItemsPage) arr.push({ l, rows: [], signOnly: true, showSign: true });
    return arr;
  });
  return (
    <>
      {units.map((u, ui) => {
        const { l } = u;
        const b = l.b;
        return (
          <div key={`${b.route?.id ?? "padrao"}-${ui}`} className={ui > 0 || docBreak ? "page-break" : ""}>
            <div className="po-head">
              <img src="/brasao-lrv.png" alt="" className="po-brasao" />
              <div>
                <div className="po-pref">PREFEITURA MUNICIPAL DE LUCAS DO RIO VERDE</div>
                <div className="po-secret">Secretaria Municipal de Educação · Alimentação Escolar — MT</div>
              </div>
              <div className="po-right">
                <div className="po-title">PEDIDO SEMANAL DE INSUMOS</div>
                <div>{week.label} · entrega {fmtBR(week.delivery)}</div>
                {totalPages > 1 && <div>folha {ui + 1} de {totalPages}{u.signOnly ? " — assinaturas" : ""}</div>}
              </div>
            </div>

            <div className="po-suprow">
              <div><span className="po-sup-name">{o.supplier.name}</span>{o.supplier.isAF ? " · AGRICULTURA FAMILIAR" : ""}</div>
              {o.supplier.phone && <div>Fone: {o.supplier.phone}</div>}
              <div style={{ marginLeft: "auto" }}>
                <span className="po-contract">Contrato nº {o.supplier.contractNumber || "____________"}</span>
              </div>
            </div>
            {b.route && <div className="po-rev">ROTA: {b.route.name.toUpperCase()}</div>}
            {o.version > 1 && <div className="po-rev">*** REV {o.version} — SUBSTITUI A VERSÃO ANTERIOR ***</div>}

            {!u.signOnly && (
              <table className={cn("po-matrix", l.dense && "dense")} style={{ width: `${l.tblW}mm` }}>
                <colgroup>
                  <col style={{ width: "35mm" }} />
                  <col style={{ width: "9mm" }} />
                  {b.cols.map((c) => <col key={c.schoolId} style={{ width: `${l.colW}mm` }} />)}
                  <col style={{ width: "12mm" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th className="po-th-left">Produto</th>
                    <th style={{ textAlign: "center" }}>un.</th>
                    {b.cols.map((c) => (
                      <th key={c.schoolId} className="po-vname" title={c.school}>{shortSchool(c.school, 34)}</th>
                    ))}
                    <th style={{ textAlign: "right" }}>TOTAL</th>
                  </tr>
                </thead>
                <tbody>
                  {u.rows.map((r) => (
                    <tr key={r.productId}>
                      <td className="po-td-left">{r.licitName ?? r.product}</td>
                      <td style={{ textAlign: "center" }}>{r.unit}</td>
                      {b.cols.map((c) => {
                        const q = qtyOf(r, c.schoolId);
                        return <td key={c.schoolId} style={{ textAlign: "center" }}>{q > 0 ? fmtQty(q) : ""}</td>;
                      })}
                      <td className="po-col-total">{fmtQty(r.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {/* assinaturas no pé da folha quando cabem; quando a matriz é
                grande demais, a folha própria logo abaixo assume */}
            {u.showSign && (
              <>
                <div className="po-sign-title">Recebimento — a escola assina no ato da entrega</div>
                <div className="po-sign-grid">
                  {b.cols.map((c) => (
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
        );
      })}
    </>
  );
}

// ─── Impressão: pedido EXTRA de fornecedor (A4 paisagem, P&B) ────────
// Gêmeo do "lançamento extra" do estoque, do lado dos pedidos — e no
// FORMATO EXATO do pedido semanal do fornecedor (pedido de 09/11): A4
// paisagem, mesmo cabeçalho, mesma linha de fornecedor + contrato, MESMA
// MATRIZ produtos × destinos (nomes verticais, coluna TOTAL, zebra cinza)
// e a mesma grade de assinatura. v0.25: cada unidade de destino tem a sua
// própria quantidade (coluna própria na matriz); a quantidade do CD (se
// houver) fica na coluna "CD". SEM valores em R$ — documento de
// conferência, igual ao pedido semanal. Extras criados ANTES da v0.25
// (perSchool=false, quantidade única por produto) continuam imprimindo
// no formato antigo — são documentos históricos.
const CD_DEST = "CD — reposição de estoque"; // token exato que a API grava
function PrintExtraOrder({ x, week }: { x: ExtraOrder; week: OrderData["week"] }) {
  return x.perSchool
    ? <PrintExtraOrderMatrix x={x} week={week} />
    : <PrintExtraOrderLegacy x={x} week={week} />;
}

// novo formato (v0.25): matriz produto × destino com paginação por orçamento
function PrintExtraOrderMatrix({ x, week }: { x: ExtraOrder; week: OrderData["week"] }) {
  const today = new Date().toLocaleDateString("pt-BR");
  // colunas = destinos: CD primeiro (quando entra no pedido) + escolas na
  // ordem da rede (a API já devolve agrupado e ordenado por fase/nome)
  const schoolCols = [...new Map(x.items.flatMap((i) => i.perSchool.map((p) => [p.schoolId, p] as const))).values()];
  const cols: { key: string; name: string }[] = [
    ...(x.hasCd ? [{ key: "CD", name: CD_DEST }] : []),
    ...schoolCols.map((ps) => ({ key: ps.schoolId, name: ps.school })),
  ];
  // qtd de um item num destino: CD = total − soma das escolas (a linha null)
  const qtyOf = (it: ExtraOrder["items"][number], key: string) =>
    key === "CD"
      ? it.quantity - it.perSchool.reduce((s, p) => s + p.quantity, 0)
      : it.perSchool.find((p) => p.schoolId === key)?.quantity ?? 0;

  const dense = x.items.length > 9;
  // orçamento da folha: 198 úteis − topo − MOTIVO − DESTINO − rodapé
  const budget = PAGE_USABLE_H - SHEET_TOP_H - BANNER_H - (x.destination ? BANNER_H : 0) - SHEET_FOOT_H;
  const pages = splitRowsByBudget(x.items, (it) => estRowH(it.licitName ?? it.product, dense), budget);
  const colW = matrixColW(cols.length);
  const hasTotalCol = cols.length > 1; // 1 destino só: a coluna dele JÁ é o total
  const tblW = 35 + 9 + (hasTotalCol ? 12 : 0) + colW * cols.length;
  const last = pages.length - 1;

  // assinaturas: grade das escolas (+ linha do CD quando ele também recebe);
  // só o CD na história → bloco Solicitação/Recebimento
  const cdAssH = x.hasCd && schoolCols.length > 0 ? 9 : 0;
  const signH = schoolCols.length > 0 ? signBlockH(schoolCols.length) + cdAssH : 15;
  const lastMatrixH = MATRIX_HEAD_H + pages[last].reduce((s, it) => s + estRowH(it.licitName ?? it.product, dense), 0);
  const signOnItemsPage = lastMatrixH + signH <= budget;
  const totalPages = pages.length + (signOnItemsPage ? 0 : 1);

  const head = (sheetNote: string) => (
    <div className="po-head">
      <img src="/brasao-lrv.png" alt="" className="po-brasao" />
      <div>
        <div className="po-pref">PREFEITURA MUNICIPAL DE LUCAS DO RIO VERDE</div>
        <div className="po-secret">Secretaria Municipal de Educação · Alimentação Escolar — MT</div>
      </div>
      <div className="po-right">
        <div className="po-title">PEDIDO EXTRA DE INSUMOS</div>
        <div>{week.label} · emissão {today}</div>
        {totalPages > 1 && <div>{sheetNote}</div>}
      </div>
    </div>
  );
  const suprow = (
    <div className="po-suprow">
      <div><span className="po-sup-name">{x.supplier.name}</span>{x.supplier.isAF ? " · AGRICULTURA FAMILIAR" : ""}</div>
      {x.supplier.phone && <div>Fone: {x.supplier.phone}</div>}
      <div style={{ marginLeft: "auto" }}>
        <span className="po-contract">Contrato nº {x.supplier.contractNumber || "____________"}</span>
      </div>
    </div>
  );
  const signBlock = schoolCols.length > 0 ? (
    <>
      <div className="po-sign-title">Recebimento — a escola/unidade assina no ato da entrega</div>
      <div className="po-sign-grid">
        {schoolCols.map((ps) => (
          <div className="po-sign-cell" key={ps.schoolId}>
            <div className="po-sign-name" title={ps.school}>{shortSchool(ps.school, 30)}</div>
            <div className="po-sign-line"><span className="po-sign-ass" /><span className="po-sign-date" /></div>
            <div className="po-sign-labels"><span className="l1">Assinatura</span><span className="l2">Data</span></div>
          </div>
        ))}
      </div>
      {x.hasCd && (
        <div className="po-ass" style={{ marginTop: "4mm" }}>
          <div>Recebimento — Estoque CD</div>
        </div>
      )}
    </>
  ) : (
    <div className="po-ass">
      <div>Solicitação — Secretaria de Educação</div>
      <div>Recebimento — Estoque CD</div>
    </div>
  );
  const foot = (
    <div className="page-foot">
      <span>Pedido fora do ciclo semanal — registrado na auditoria</span>
      <span>Documento gerado em {new Date().toLocaleString("pt-BR")} · Prefeitura de Lucas do Rio Verde · MT</span>
    </div>
  );

  return (
    <div>
      <style>{`@media print { @page { size: A4 landscape; margin: 6mm 6mm; } }`}</style>
      {pages.map((pageRows, pi) => (
        <div key={pi} className={pi > 0 ? "page-break" : ""}>
          {head(`folha ${pi + 1} de ${totalPages}`)}
          {suprow}
          <div className="po-rev">MOTIVO: {(x.reason ?? "acréscimo fora do ciclo semanal").toUpperCase()}</div>
          {x.destination && (
            <div className="po-dest">DESTINO: <b>{x.destination}</b></div>
          )}

          <table className={cn("po-matrix", dense && "dense")} style={{ width: `${tblW}mm` }}>
            <colgroup>
              <col style={{ width: "35mm" }} />
              <col style={{ width: "9mm" }} />
              {cols.map((c) => <col key={c.key} style={{ width: `${colW}mm` }} />)}
              {hasTotalCol && <col style={{ width: "12mm" }} />}
            </colgroup>
            <thead>
              <tr>
                <th className="po-th-left">Produto</th>
                <th style={{ textAlign: "center" }}>un.</th>
                {cols.map((c) => (
                  <th key={c.key} className="po-vname" title={c.name}>{shortSchool(c.name, 34)}</th>
                ))}
                {hasTotalCol && <th style={{ textAlign: "right" }}>TOTAL</th>}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((it) => (
                <tr key={it.productId}>
                  <td className="po-td-left">{it.licitName ?? it.product}</td>
                  <td style={{ textAlign: "center" }}>{it.unit}</td>
                  {cols.map((c) => {
                    const q = qtyOf(it, c.key);
                    return <td key={c.key} style={{ textAlign: "center" }}>{q > 0 ? fmtQty(q) : ""}</td>;
                  })}
                  {hasTotalCol && <td className="po-col-total">{fmtQty(it.quantity)}</td>}
                </tr>
              ))}
            </tbody>
          </table>

          {pi === last && signOnItemsPage && signBlock}
          {foot}
        </div>
      ))}

      {/* a assinatura não coube na folha dos itens: folha própria, com o
          MESMO cabeçalho (a escola vê de que pedido está assinando) */}
      {!signOnItemsPage && (
        <div className="page-break">
          {head(`folha ${totalPages} de ${totalPages} — assinaturas`)}
          {suprow}
          <div className="po-rev">MOTIVO: {(x.reason ?? "acréscimo fora do ciclo semanal").toUpperCase()}</div>
          {x.destination && (
            <div className="po-dest">DESTINO: <b>{x.destination}</b></div>
          )}
          {signBlock}
          {foot}
        </div>
      )}
    </div>
  );
}

// formato ANTIGO (extras criados antes da v0.25 — quantidade única por
// produto, sem matriz por destino): lista código/produto/qtd/un. com 2 linhas
// em branco para anotar à mão; assinaturas das escolas do destino em grade
function PrintExtraOrderLegacy({ x, week }: { x: ExtraOrder; week: OrderData["week"] }) {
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
        </colgroup>
        <thead>
          <tr>
            <th className="po-th-left">Código</th>
            <th className="po-th-left">Produto</th>
            <th style={{ textAlign: "right" }}>Qtd</th>
            <th style={{ textAlign: "center" }}>un.</th>
          </tr>
        </thead>
        <tbody>
          {x.items.map((it) => (
            <tr key={it.productId}>
              <td className="po-td-left">{it.licitCode ?? "—"}</td>
              <td className="po-td-left t-strong">{it.licitName ?? it.product}</td>
              <td className="t-strong">{fmtQty(it.quantity)}</td>
              <td style={{ textAlign: "center" }}>{it.unit}</td>
            </tr>
          ))}
          {[0, 1].map((i) => (
            <tr key={`blank-${i}`} className="blank-row"><td /><td /><td /><td /></tr>
          ))}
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
