"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, fmtQty, parseQty, useApp } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertTriangle, LoaderCircle, PackagePlus, PackageMinus, ClipboardList, ArrowDownUp, Info, Search, Truck,
  PackageCheck, Boxes, Play, History, X, ChevronRight, Layers,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { AnimatedNumber } from "@/components/animated-number";
import { CatChip, CatDot } from "@/lib/cat-tone";
import { canMoveStock } from "@/lib/roles";
import type { ContagemLista, ContagemView } from "@/lib/contagem";
import { StockCountDialog } from "@/components/stock-count-dialog";
import {
  ManualAdjustDialog, StockCountDetailDialog, StockCountHistory,
} from "@/components/stock-count-history";
import { ProductCombobox } from "@/components/product-combobox";
import { computeStockBar, summarizeStockLayers } from "@/lib/stock-layers";
import { normalizeSearch } from "@/lib/dashboard-pulse";

interface StockRow {
  id: string; name: string; unit: string; category: string; licitCode: string | null; active: boolean;
  approvedBrand: string | null;
  physical: number; committed: number; available: number; toDispatch: number;
}
interface Movement {
  id: string; type: string; quantity: number; note: string | null; nf: string | null;
  createdAt: string; product: string; unit: string; by: string;
}
interface RecebimentoRow {
  id: string; produto: string; casado: boolean; stockable: boolean; ativo: boolean;
  fornecedor: string; quantity: number; enteredQty: number; nf: string | null;
  semana: string | null; entrega: string | null; status: string; at: string;
}
interface TransitoRow {
  produto: string; local: boolean; fornecedor: string; pendente: number; recebida: number;
  entrega: string; semana: string | null; status: string;
}
interface StockPayload {
  products: StockRow[];
  movements: Movement[];
  recebimentos: RecebimentoRow[];
  emTransito: TransitoRow[];
  syncAt: string | null;
}

const TYPE_LABEL: Record<string, string> = {
  INVENTARIO: "inventário", ENTRADA: "entrada", PERDA: "perda", BAIXA: "baixa",
  DEVOLUCAO: "devolução", RESERVA: "reserva (fechamento)", RESERVA_RELEASE: "liberação (despacho)", DESPACHO: "despacho",
  AJUSTE_POS: "correção para cima", AJUSTE_NEG: "correção para baixo",
};
const TYPE_CLS: Record<string, string> = {
  INVENTARIO: "bg-muted text-muted-foreground",
  ENTRADA: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  PERDA: "bg-red-500/15 text-red-700 dark:text-red-400",
  BAIXA: "bg-red-500/15 text-red-700 dark:text-red-400",
  DEVOLUCAO: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  RESERVA: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  RESERVA_RELEASE: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  DESPACHO: "bg-primary/15 text-primary",
  AJUSTE_POS: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  AJUSTE_NEG: "bg-red-500/15 text-red-700 dark:text-red-400",
};

type Dlg = "ENTRADA" | "PERDA" | "BAIXA" | "DEVOLUCAO";
type StockTab = "saldo" | "ponte" | "movimentos" | "contagens";

export function EstoqueView() {
  const me = useApp((s) => s.me);
  const canMove = canMoveStock(me);

  const [data, setData] = useState<StockPayload | null>(null);
  const [tab, setTab] = useState<StockTab>("saldo");
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [tipoBaixa, setTipoBaixa] = useState<"PERDA" | "BAIXA">("PERDA");
  const [form, setForm] = useState({ productId: "", quantity: "", nf: "", note: "" });
  const [busy, setBusy] = useState(false);

  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState("TODAS");
  const [soPendentes, setSoPendentes] = useState(false);
  const [movSearch, setMovSearch] = useState("");
  const [inspectedId, setInspectedId] = useState<string | null>(null);

  const [contagens, setContagens] = useState<ContagemLista | null>(null);
  const [contando, setContando] = useState<ContagemView | null>(null);
  const [detalhe, setDetalhe] = useState<ContagemView | null>(null);
  const [ajusteManual, setAjusteManual] = useState(false);
  const [abrindo, setAbrindo] = useState(false);

  const [cancelando, setCancelando] = useState<ContagemView | null>(null);
  const [motivoCancel, setMotivoCancel] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);

  const loadAll = useCallback(async () => {
    const [estoque, lista] = await Promise.all([
      api<StockPayload>("/api/stock"),
      api<ContagemLista>("/api/stock/contagem").catch((e: Error) => { toast.error(e.message); return null; }),
    ]);
    setData(estoque);
    setContagens(lista);
  }, []);

  const recarregarTudo = useCallback(() => {
    void loadAll().catch((e: Error) => toast.error(e.message));
  }, [loadAll]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api<StockPayload>("/api/stock"),
      api<ContagemLista>("/api/stock/contagem").catch((e: Error) => { toast.error(e.message); return null; }),
    ])
      .then(([estoque, lista]) => {
        if (!alive) return;
        setData(estoque);
        setContagens(lista);
      })
      .catch((e: Error) => { if (alive) toast.error(e.message); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!inspectedId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setInspectedId(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inspectedId]);

  const openDlg = (type: Dlg, productId = "") => {
    setForm({ productId, quantity: "", nf: "", note: "" });
    if (type === "PERDA" || type === "BAIXA") setTipoBaixa(type === "BAIXA" ? "BAIXA" : "PERDA");
    setDlg(type);
  };

  const iniciarContagem = async () => {
    setAbrindo(true);
    try {
      const r = await api<{ count: ContagemView; retomada: boolean }>("/api/stock/contagem", {
        method: "POST", body: JSON.stringify({ acao: "start" }),
      });
      if (r.retomada) toast.info(`Já havia a contagem nº ${r.count.number} em andamento — ela foi retomada.`);
      setContando(r.count);
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setAbrindo(false); }
  };

  const cancelarContagem = async () => {
    if (!cancelando) return;
    setCancelBusy(true);
    try {
      await api("/api/stock/contagem", {
        method: "POST", body: JSON.stringify({ acao: "cancel", id: cancelando.id, motivo: motivoCancel.trim() }),
      });
      toast.success(`Contagem nº ${cancelando.number} cancelada.`);
      setCancelando(null);
      recarregarTudo();
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setCancelBusy(false); }
  };

  const submit = async () => {
    if (!dlg) return;
    if (!form.productId) return toast.error("Escolha o produto");
    const q = parseQty(form.quantity);
    if (!(q > 0)) return toast.error("Quantidade inválida");
    const tipo = dlg === "PERDA" || dlg === "BAIXA" ? tipoBaixa : dlg;
    setBusy(true);
    try {
      await api("/api/stock", {
        method: "POST",
        body: JSON.stringify({ productId: form.productId, type: tipo, quantity: q, nf: form.nf || undefined, note: form.note || undefined }),
      });
      toast.success(`${TYPE_LABEL[tipo]} registrado`);
      setDlg(null);
      recarregarTudo();
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setBusy(false); }
  };

  const categories = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>();
    const out: string[] = [];
    for (const p of data.products) {
      if (!set.has(p.category)) { set.add(p.category); out.push(p.category); }
    }
    return out;
  }, [data]);

  const summary = useMemo(
    () => summarizeStockLayers(data?.products ?? []),
    [data?.products],
  );

  const visibleProducts = useMemo(() => {
    if (!data) return [];
    const term = normalizeSearch(search.trim());
    return data.products.filter((p) => {
      if (catFilter !== "TODAS" && p.category !== catFilter) return false;
      if (soPendentes && p.available > 0) return false;
      if (!term) return true;
      return normalizeSearch(p.name).includes(term)
        || normalizeSearch(p.licitCode ?? "").includes(term)
        || normalizeSearch(p.category).includes(term)
        || normalizeSearch(p.approvedBrand ?? "").includes(term);
    });
  }, [data, search, catFilter, soPendentes]);

  const visibleMovements = useMemo(() => {
    if (!data) return [];
    const term = normalizeSearch(movSearch.trim());
    if (!term) return data.movements;
    return data.movements.filter((m) =>
      normalizeSearch(m.product).includes(term)
      || normalizeSearch(TYPE_LABEL[m.type] ?? m.type).includes(term)
      || normalizeSearch(m.nf ?? "").includes(term)
      || normalizeSearch(m.note ?? "").includes(term)
      || normalizeSearch(m.by).includes(term),
    );
  }, [data, movSearch]);

  const inspectedProduct = useMemo(
    () => data?.products.find((p) => p.id === inspectedId) ?? null,
    [data, inspectedId],
  );

  const inspectedMovements = useMemo(() => {
    if (!data || !inspectedProduct) return [];
    return data.movements.filter((m) => m.product === inspectedProduct.name).slice(0, 12);
  }, [data, inspectedProduct]);

  if (!data) {
    return (
      <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
        <Skeleton className="h-9 w-56" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
        </div>
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }

  const itensFalta = data.products.filter((p) => p.available <= 0).length;
  const negativos = data.products.filter((p) => p.available < 0);
  const emAndamento = contagens?.atual ?? null;
  const pendenteCorrecao = contagens?.historico.find((c) => c.status === "CONCLUIDA" && c.pendentes > 0 && c.id !== emAndamento?.id) ?? null;
  const entradasAuto = data.recebimentos.filter((r) => r.enteredQty > 0).length;
  const transito = data.emTransito;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
      <PageHeader
        icon={Boxes}
        title="Estoque CD"
        desc="Saldo físico, reservas e movimentações do depósito"
        className="w-full"
      >
        {canMove && (
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" className="h-9 shadow-xs" onClick={() => void iniciarContagem()} disabled={abrindo}>
              {abrindo ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <ClipboardList className="w-3.5 h-3.5" />}
              Contagem física
            </Button>
            <Button size="sm" variant="outline" className="h-9" onClick={() => setAjusteManual(true)}>
              <AlertTriangle className="w-3.5 h-3.5" /> Ajuste manual
            </Button>
            <Button size="sm" variant="outline" className="h-9" onClick={() => openDlg("DEVOLUCAO")}>
              <ArrowDownUp className="w-3.5 h-3.5" /> Devolução
            </Button>
            <Button size="sm" variant="outline" className="h-9" onClick={() => openDlg("PERDA")}>
              <PackageMinus className="w-3.5 h-3.5" /> Perda / baixa
            </Button>
            <Button size="sm" variant="outline" className="h-9" onClick={() => openDlg("ENTRADA")}>
              <PackagePlus className="w-3.5 h-3.5" /> Entrada
            </Button>
          </div>
        )}
      </PageHeader>

      {/* Banners críticos sempre visíveis */}
      {emAndamento && (
        <div className="rounded-2xl border border-sky-500/40 bg-sky-500/[0.08] px-4 py-3 text-sm text-sky-900 dark:text-sky-200 flex flex-wrap items-center gap-2.5">
          <ClipboardList className="w-4 h-4 shrink-0 text-sky-600 dark:text-sky-400" />
          <span className="flex-1 min-w-48 text-xs sm:text-sm">
            <b>Contagem física nº {emAndamento.number} em andamento</b> — {emAndamento.contados} {emAndamento.contados === 1 ? "item contado" : "itens contados"}
            {emAndamento.divergentes > 0 && <> · {emAndamento.divergentes} com diferença</>}.
          </span>
          {canMove && <Button size="sm" className="h-8" onClick={() => setContando(emAndamento)}><Play className="w-3.5 h-3.5" /> Continuar</Button>}
          <Button size="sm" variant="outline" className="h-8" onClick={() => setDetalhe(emAndamento)}>Ver</Button>
          {canMove && (
            <Button
              size="sm" variant="outline" className="h-8 border-destructive/50 text-destructive hover:bg-destructive/10"
              onClick={() => { setMotivoCancel(""); setCancelando(emAndamento); }}
            >
              Cancelar
            </Button>
          )}
        </div>
      )}

      {pendenteCorrecao && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/[0.08] px-4 py-3 text-sm text-amber-900 dark:text-amber-200 flex flex-wrap items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="flex-1 min-w-48 text-xs sm:text-sm">
            <b>Contagem nº {pendenteCorrecao.number}</b> encontrou {pendenteCorrecao.pendentes}{" "}
            {pendenteCorrecao.pendentes === 1 ? "diferença sem correção" : "diferenças sem correção"}.
          </span>
          <Button size="sm" variant="outline" className="h-8 border-amber-500/60" onClick={() => setDetalhe(pendenteCorrecao)}>
            Conferir e corrigir
          </Button>
        </div>
      )}

      {negativos.length > 0 && (
        <div className="rounded-2xl border border-destructive/35 bg-destructive/[0.07] px-4 py-2.5 text-xs sm:text-sm text-destructive flex items-center gap-2">
          <Info className="w-4 h-4 shrink-0" />
          <span>
            <b>{negativos.length} {negativos.length === 1 ? "item com disponível negativo" : "itens com disponível negativo"}</b>:{" "}
            <span className="font-normal">{negativos.slice(0, 4).map((n) => n.name).join("; ")}{negativos.length > 4 ? ` +${negativos.length - 4}` : ""}</span>
          </span>
        </div>
      )}

      {/* 4 KPIs operacionais */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => { setTab("saldo"); setSoPendentes((v) => !v); }}
          className={cn(
            "surface-panel rounded-2xl p-4 space-y-1 text-left transition-colors hover:border-destructive/40",
            itensFalta > 0 && "border-destructive/30 bg-destructive/[0.03]",
          )}
        >
          <div className="text-xs font-medium text-muted-foreground flex items-center justify-between">
            <span>Em falta</span>
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/60" />
          </div>
          <div className={cn(
            "font-mono text-2xl font-bold tabular-nums",
            itensFalta > 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400",
          )}>
            <AnimatedNumber value={itensFalta} />
          </div>
          <div className="text-[11px] text-muted-foreground">
            {summary.negativeCount > 0 ? `${summary.negativeCount} negativos` : "disponível positivo"}
          </div>
        </button>

        <div className={cn(
          "surface-panel rounded-2xl p-4 space-y-1",
          summary.tightCount > 0 && "border-amber-500/35 bg-amber-500/[0.03]",
        )}>
          <div className="text-xs font-medium text-muted-foreground">Reserva alta</div>
          <div className={cn(
            "font-mono text-2xl font-bold tabular-nums",
            summary.tightCount > 0 ? "text-amber-700 dark:text-amber-400" : "text-foreground",
          )}>
            <AnimatedNumber value={summary.tightCount} />
          </div>
          <div className="text-[11px] text-muted-foreground">≥ 70% comprometido</div>
        </div>

        <div className="surface-panel rounded-2xl p-4 space-y-1">
          <div className="text-xs font-medium text-muted-foreground">A despachar</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-sky-700 dark:text-sky-400">
            <AnimatedNumber value={summary.withDispatchCount} />
          </div>
          <div className="text-[11px] text-muted-foreground">itens em guias pendentes</div>
        </div>

        <button
          type="button"
          onClick={() => setTab("ponte")}
          className="surface-panel rounded-2xl p-4 space-y-1 text-left transition-colors hover:border-primary/40"
        >
          <div className="text-xs font-medium text-muted-foreground flex items-center justify-between">
            <span>Em trânsito</span>
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/60" />
          </div>
          <div className="font-mono text-2xl font-bold tabular-nums text-primary">
            <AnimatedNumber value={transito.length} />
          </div>
          <div className="text-[11px] text-muted-foreground">
            {entradasAuto > 0 ? `${entradasAuto} recebidos` : "entregas previstas"}
          </div>
        </button>
      </div>

      {/* Abas com transição de mola */}
      <div className="flex flex-wrap items-center gap-2.5">
        <LayoutGroup id="estoque-main-tabs">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-muted/85 p-1 border border-border/75">
            {([
              { id: "saldo" as const, label: "Saldo atual", icon: Layers, badge: data.products.length },
              { id: "ponte" as const, label: "Recebimentos", icon: Truck, badge: transito.length + data.recebimentos.length },
              { id: "movimentos" as const, label: "Movimentos", icon: History, badge: data.movements.length },
              { id: "contagens" as const, label: "Contagens físicas", icon: ClipboardList, badge: contagens?.historico.length ?? 0 },
            ]).map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap",
                    active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="estoque-tab-active"
                      transition={{ type: "spring", stiffness: 460, damping: 36 }}
                      className="absolute inset-0 rounded-lg bg-card shadow-xs border border-border/70"
                    />
                  )}
                  <Icon className="relative z-10 w-3.5 h-3.5" />
                  <span className="relative z-10">{t.label}</span>
                  {t.badge > 0 && (
                    <span className="relative z-10 font-mono text-[10px] opacity-65 tabular-nums">{t.badge}</span>
                  )}
                </button>
              );
            })}
          </div>
        </LayoutGroup>
      </div>

      {/* ── ABA 1: SALDO ATUAL COM BARRA DE 4 CAMADAS ───────────────────────── */}
      {tab === "saldo" && (
        <div className="surface-panel rounded-2xl overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-border/80 bg-muted/25">
            <div className="relative flex-1 min-w-52">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar item por nome, código, marca ou categoria…"
                className="pl-8 pr-8 h-9 bg-card"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Limpar busca"
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Filtrar por categoria"
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="h-9 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="TODAS">Todas categorias</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>

            <button
              type="button"
              onClick={() => setSoPendentes((v) => !v)}
              className={cn(
                "h-9 px-3 rounded-lg border text-xs font-semibold transition-all inline-flex items-center gap-1.5 whitespace-nowrap",
                soPendentes
                  ? "bg-destructive text-destructive-foreground border-destructive shadow-xs"
                  : "border-border bg-card text-muted-foreground hover:text-foreground hover:bg-accent/50",
              )}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Só pendências {itensFalta > 0 ? `(${itensFalta})` : ""}
            </button>

            <span className="font-mono text-xs text-muted-foreground tabular-nums ml-auto">
              {visibleProducts.length}/{data.products.length}
            </span>
          </div>

          {/* Legenda visual das 4 camadas */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 border-b border-border/60 bg-muted/15 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" /> Livre</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-1.5 rounded-full bg-amber-500" /> Comprometido</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-1.5 rounded-full bg-sky-500" /> A despachar</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-1.5 rounded-full bg-destructive" /> Déficit</span>
          </div>

          <div className="overflow-auto thin-scroll max-h-[60vh]">
            <table className="text-sm tabular-nums w-full border-collapse" style={{ minWidth: 820 }}>
              <thead className="sticky top-0 bg-muted z-10">
                <tr className="text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
                  <th className="text-left px-4 py-2.5 font-semibold">Produto</th>
                  <th className="text-left px-2.5 py-2.5 font-semibold">Código</th>
                  <th className="text-left px-3 py-2.5 font-semibold w-36">Composição</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Físico</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Comprometido</th>
                  <th className="text-right px-3 py-2.5 font-semibold">A despachar</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Disponível</th>
                </tr>
              </thead>
              <tbody>
                {visibleProducts.map((p) => {
                  const bar = computeStockBar(p);
                  const selected = inspectedId === p.id;
                  return (
                    <tr
                      key={p.id}
                      onClick={() => setInspectedId(p.id)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setInspectedId(p.id); } }}
                      tabIndex={0}
                      role="button"
                      className={cn(
                        "border-b border-border/60 transition-colors cursor-pointer",
                        selected ? "bg-primary/[0.08]" : "hover:bg-muted/35",
                        !p.active && "opacity-60",
                      )}
                    >
                      <td className="px-4 py-2">
                        <div className="font-semibold text-[13px] leading-snug">
                          {p.name}{" "}
                          <span className="font-mono text-[11px] text-muted-foreground font-normal">{p.unit}</span>
                          {!p.active && <Badge variant="outline" className="ml-1.5 h-4 text-[10px]">inativo</Badge>}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1">
                          <CatDot cat={p.category} />
                          <span>{p.category}</span>
                          {p.approvedBrand && <span>· {p.approvedBrand}</span>}
                        </div>
                      </td>
                      <td className="px-2.5 py-2 font-mono text-xs text-muted-foreground">{p.licitCode ?? "—"}</td>
                      <td className="px-3 py-2">
                        <div
                          className="h-2 w-28 rounded-full bg-muted overflow-hidden flex"
                          title={`Livre: ${bar.availablePct}% · Comprometido: ${bar.committedPct}% · A despachar: ${bar.toDispatchPct}%${bar.deficitPct > 0 ? ` · Déficit: ${bar.deficitPct}%` : ""}`}
                        >
                          {bar.availablePct > 0 && (
                            <span style={{ width: `${bar.availablePct}%` }} className="h-full bg-emerald-600 dark:bg-emerald-400" />
                          )}
                          {bar.committedPct > 0 && (
                            <span style={{ width: `${bar.committedPct}%` }} className="h-full bg-amber-500" />
                          )}
                          {bar.toDispatchPct > 0 && (
                            <span style={{ width: `${bar.toDispatchPct}%` }} className="h-full bg-sky-500" />
                          )}
                          {bar.deficitPct > 0 && (
                            <span style={{ width: `${bar.deficitPct}%` }} className="h-full bg-destructive" />
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs">{fmtQty(p.physical)}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-amber-700 dark:text-amber-400">
                        {p.committed > 0 ? fmtQty(p.committed) : <span className="text-muted-foreground/40">·</span>}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-sky-700 dark:text-sky-400 font-semibold">
                        {p.toDispatch > 0 ? fmtQty(p.toDispatch) : <span className="text-muted-foreground/40 font-normal">·</span>}
                      </td>
                      <td className={cn(
                        "px-4 py-2 text-right font-mono text-sm font-bold",
                        p.available < 0 ? "text-destructive" : p.available === 0 ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-400",
                      )}>
                        {fmtQty(p.available)}
                      </td>
                    </tr>
                  );
                })}
                {visibleProducts.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-10 text-center text-sm text-muted-foreground">
                      Nenhum item encontrado{search.trim() ? ` para “${search.trim()}”` : ""}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── ABA 2: A CAMINHO & RECEBIMENTOS DO CONTRATOS ────────────────────── */}
      {tab === "ponte" && (
        <div className="space-y-4">
          <div className="surface-panel rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-border/80 flex flex-wrap items-center gap-2 bg-muted/20">
              <Truck className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-bold tracking-tight">A caminho — estocáveis pedidos no Contratos</h3>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">{transito.length}</span>
              {data.syncAt && (
                <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                  Sync {new Date(data.syncAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                </span>
              )}
            </div>
            {transito.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Nenhuma entrega prevista em trânsito no momento.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto thin-scroll">
                <table className="text-sm tabular-nums w-full" style={{ minWidth: 640 }}>
                  <thead className="sticky top-0 bg-muted">
                    <tr className="text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
                      <th className="text-left px-4 py-2">Produto</th>
                      <th className="text-left px-2 py-2">Fornecedor</th>
                      <th className="text-right px-2 py-2">Por receber</th>
                      <th className="text-right px-2 py-2">Já recebido</th>
                      <th className="text-right px-2 py-2">Entrega</th>
                      <th className="text-right px-4 py-2">Semana</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transito.map((t) => (
                      <tr key={`${t.fornecedor}|${t.produto}`} className="border-b border-border/60 hover:bg-muted/30">
                        <td className="px-4 py-2 font-medium text-xs">
                          {t.produto}
                          {!t.local && <span className="block text-[10px] text-muted-foreground font-normal">fora do catálogo local</span>}
                        </td>
                        <td className="px-2 py-2 text-xs text-muted-foreground">{t.fornecedor}</td>
                        <td className="px-2 py-2 text-right font-mono text-xs font-bold text-primary">{fmtQty(t.pendente)}</td>
                        <td className="px-2 py-2 text-right font-mono text-xs text-muted-foreground">{fmtQty(t.recebida)}</td>
                        <td className="px-2 py-2 text-right font-mono text-xs">{t.entrega}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs text-muted-foreground">{t.semana ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="surface-panel rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-border/80 flex flex-wrap items-center gap-2 bg-muted/20">
              <PackageCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-sm font-bold tracking-tight">Recebimentos do Contratos</h3>
              {entradasAuto > 0 && (
                <Badge variant="secondary" className="bg-emerald-600/12 text-emerald-700 dark:text-emerald-400 text-[11px]">
                  {entradasAuto} com entrada automática
                </Badge>
              )}
            </div>
            <div className="px-5 py-2 text-xs text-muted-foreground border-b border-border/60 bg-muted/10">
              Só estocável aparece aqui: conferido no Contratos, vira entrada no CD na sincronização. Perecível é entrega direta às escolas — não passa pelo CD.
            </div>
            <div className="max-h-80 overflow-y-auto thin-scroll divide-y divide-border/60 text-sm">
              {data.recebimentos.map((r) => {
                const kind = !r.casado
                  ? { label: "fora do catálogo", cls: "bg-muted text-muted-foreground" }
                  : r.quantity <= 0
                    ? { label: "desfeito lá", cls: "bg-red-500/15 text-red-700 dark:text-red-400" }
                    : r.stockable
                      ? { label: r.enteredQty > 0 ? "entrada criada" : "ajuste pendente", cls: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400" }
                      : { label: "entrega direta", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-400" };
                return (
                  <div key={r.id} className="flex flex-wrap sm:flex-nowrap items-center gap-3 px-5 py-2.5 text-xs hover:bg-muted/25">
                    <Badge variant="secondary" className={cn("shrink-0 text-[10px]", kind.cls)}>{kind.label}</Badge>
                    <span className="font-semibold truncate w-48">
                      {r.produto}
                      {!r.casado && <span className="block text-[10px] text-muted-foreground font-normal">sem casamento no catálogo</span>}
                    </span>
                    <span className="text-muted-foreground truncate w-36">{r.fornecedor}</span>
                    <span className={cn("font-mono tabular-nums font-bold", r.quantity <= 0 && "line-through text-muted-foreground")}>
                      {fmtQty(r.quantity)}
                    </span>
                    <span className="text-muted-foreground truncate flex-1">
                      {[r.nf, r.semana].filter(Boolean).join(" · ")}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                      {new Date(r.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                );
              })}
              {data.recebimentos.length === 0 && (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  Nenhum recebimento sinalizado no Contratos ainda.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── ABA 3: MOVIMENTOS (HISTÓRICO) ───────────────────────────────────── */}
      {tab === "movimentos" && (
        <div className="surface-panel rounded-2xl overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-border/80 bg-muted/25">
            <History className="w-4 h-4 text-primary shrink-0" />
            <span className="text-sm font-bold tracking-tight">Histórico de movimentos</span>
            <div className="relative ml-auto w-full sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={movSearch}
                onChange={(e) => setMovSearch(e.target.value)}
                placeholder="Filtrar produto, tipo, NF ou autor…"
                className="pl-8 h-8 text-xs bg-card"
              />
            </div>
          </div>
          <div className="max-h-[60vh] overflow-y-auto thin-scroll divide-y divide-border/60">
            {visibleMovements.map((m) => (
              <div key={m.id} className="flex flex-wrap sm:flex-nowrap items-center gap-3 px-4 py-2.5 text-xs hover:bg-muted/25">
                <Badge variant="secondary" className={cn("shrink-0 text-[10px]", TYPE_CLS[m.type])}>
                  {TYPE_LABEL[m.type] ?? m.type}
                </Badge>
                <span className="font-semibold truncate w-48">{m.product}</span>
                <span className="font-mono tabular-nums font-bold shrink-0">{fmtQty(m.quantity)} {m.unit}</span>
                <span className="text-muted-foreground truncate flex-1">{m.nf ?? m.note ?? ""}</span>
                <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                  {new Date(m.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · {m.by}
                </span>
              </div>
            ))}
            {visibleMovements.length === 0 && (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Nenhum movimento encontrado.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── ABA 4: CONTAGENS FÍSICAS ────────────────────────────────────────── */}
      {tab === "contagens" && (
        <StockCountHistory
          contagens={contagens}
          canMove={canMove}
          onContinuar={(c) => setContando(c)}
          onDetalhe={(c) => setDetalhe(c)}
        />
      )}

      {/* ── SLIDE-OVER INSPECTOR DO PRODUTO ─────────────────────────────────── */}
      <AnimatePresence>
        {inspectedProduct && (() => {
          const bar = computeStockBar(inspectedProduct);
          return (
            <div className="fixed inset-0 z-50 flex justify-end">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="absolute inset-0 bg-black/35 backdrop-blur-[1px]"
                onClick={() => setInspectedId(null)}
              />
              <motion.aside
                initial={{ x: "100%" }}
                animate={{ x: 0 }}
                exit={{ x: "100%" }}
                transition={{ type: "spring", stiffness: 360, damping: 34 }}
                aria-label={`Detalhes de ${inspectedProduct.name}`}
                className="relative z-10 w-full max-w-md bg-card border-l border-border shadow-2xl h-full flex flex-col"
              >
                <div className="px-5 py-4 border-b border-border flex items-start gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CatChip cat={inspectedProduct.category} />
                      {inspectedProduct.licitCode && (
                        <span className="font-mono text-[11px] text-muted-foreground">Cód. {inspectedProduct.licitCode}</span>
                      )}
                    </div>
                    <h3 className="text-lg font-bold tracking-tight leading-snug">{inspectedProduct.name}</h3>
                    <div className="text-xs text-muted-foreground">
                      Unidade: <strong className="font-mono text-foreground">{inspectedProduct.unit}</strong>
                      {inspectedProduct.approvedBrand && <> · Marca: {inspectedProduct.approvedBrand}</>}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 shrink-0"
                    onClick={() => setInspectedId(null)}
                    aria-label="Fechar detalhes do item"
                  >
                    <X className="w-4 h-4" />
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto thin-scroll p-5 space-y-5">
                  {/* Barra visual ampliada */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                      <span>Distribuição das 4 camadas</span>
                      <span className={cn(
                        "font-semibold",
                        bar.health === "negative" && "text-destructive",
                        bar.health === "tight" && "text-amber-700 dark:text-amber-400",
                        bar.health === "healthy" && "text-emerald-700 dark:text-emerald-400",
                      )}>
                        {bar.health === "negative" ? "Déficit" : bar.health === "tight" ? "Reserva alta" : bar.health === "empty" ? "Zerado" : "Saudável"}
                      </span>
                    </div>
                    <div className="h-3 w-full rounded-full bg-muted overflow-hidden flex">
                      {bar.availablePct > 0 && <span style={{ width: `${bar.availablePct}%` }} className="h-full bg-emerald-600 dark:bg-emerald-400" />}
                      {bar.committedPct > 0 && <span style={{ width: `${bar.committedPct}%` }} className="h-full bg-amber-500" />}
                      {bar.toDispatchPct > 0 && <span style={{ width: `${bar.toDispatchPct}%` }} className="h-full bg-sky-500" />}
                      {bar.deficitPct > 0 && <span style={{ width: `${bar.deficitPct}%` }} className="h-full bg-destructive" />}
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 pt-1">
                      <div className="rounded-xl border border-border/80 bg-muted/20 p-3">
                        <div className="text-[11px] text-muted-foreground">Físico no CD</div>
                        <div className="font-mono text-lg font-bold tabular-nums mt-0.5">
                          {fmtQty(inspectedProduct.physical)} <span className="text-xs font-normal text-muted-foreground">{inspectedProduct.unit}</span>
                        </div>
                      </div>
                      <div className="rounded-xl border border-border/80 bg-muted/20 p-3">
                        <div className="text-[11px] text-muted-foreground">Disponível livre</div>
                        <div className={cn(
                          "font-mono text-lg font-bold tabular-nums mt-0.5",
                          inspectedProduct.available < 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400",
                        )}>
                          {fmtQty(inspectedProduct.available)} <span className="text-xs font-normal text-muted-foreground">{inspectedProduct.unit}</span>
                        </div>
                      </div>
                      <div className="rounded-xl border border-border/80 bg-muted/20 p-3">
                        <div className="text-[11px] text-muted-foreground">Comprometido</div>
                        <div className="font-mono text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                          {fmtQty(inspectedProduct.committed)} <span className="text-xs font-normal text-muted-foreground">{inspectedProduct.unit}</span>
                        </div>
                      </div>
                      <div className="rounded-xl border border-border/80 bg-muted/20 p-3">
                        <div className="text-[11px] text-muted-foreground">A despachar</div>
                        <div className="font-mono text-lg font-bold tabular-nums text-sky-700 dark:text-sky-400 mt-0.5">
                          {fmtQty(inspectedProduct.toDispatch)} <span className="text-xs font-normal text-muted-foreground">{inspectedProduct.unit}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Ações rápidas pré-preenchidas para este item */}
                  {canMove && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-muted-foreground">Registrar movimento para este item</div>
                      <div className="grid grid-cols-3 gap-2">
                        <Button type="button" size="sm" variant="outline" className="h-9 text-xs" onClick={() => openDlg("ENTRADA", inspectedProduct.id)}>
                          <PackagePlus className="w-3.5 h-3.5" /> Entrada
                        </Button>
                        <Button type="button" size="sm" variant="outline" className="h-9 text-xs" onClick={() => openDlg("PERDA", inspectedProduct.id)}>
                          <PackageMinus className="w-3.5 h-3.5" /> Perda
                        </Button>
                        <Button type="button" size="sm" variant="outline" className="h-9 text-xs" onClick={() => openDlg("DEVOLUCAO", inspectedProduct.id)}>
                          <ArrowDownUp className="w-3.5 h-3.5" /> Devolução
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Últimos movimentos do item */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-muted-foreground flex items-center justify-between">
                      <span>Últimos movimentos deste item</span>
                      <span className="font-mono">{inspectedMovements.length}</span>
                    </div>
                    {inspectedMovements.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                        Nenhum movimento recente registrado para este produto.
                      </div>
                    ) : (
                      <div className="divide-y divide-border/60 rounded-xl border border-border/75 overflow-hidden">
                        {inspectedMovements.map((m) => (
                          <div key={m.id} className="px-3 py-2.5 text-xs space-y-1 bg-background/50">
                            <div className="flex items-center justify-between gap-2">
                              <Badge variant="secondary" className={cn("text-[10px]", TYPE_CLS[m.type])}>
                                {TYPE_LABEL[m.type] ?? m.type}
                              </Badge>
                              <span className="font-mono font-bold tabular-nums">{fmtQty(m.quantity)} {m.unit}</span>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                              <span className="truncate">{m.nf ?? m.note ?? "—"}</span>
                              <span className="font-mono shrink-0">
                                {new Date(m.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · {m.by}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </motion.aside>
            </div>
          );
        })()}
      </AnimatePresence>

      {/* Diálogos de movimento (preservados) */}
      <Dialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>
              {dlg === "ENTRADA" && "Entrada de estoque (NF)"}
              {dlg === "DEVOLUCAO" && "Devolução escola → CD"}
              {dlg === "PERDA" || dlg === "BAIXA" ? (tipoBaixa === "BAIXA" ? "Baixa de estoque" : "Perda de estoque") : null}
            </DialogTitle>
            <DialogDescription>
              {dlg === "ENTRADA"
                ? "Sobe o físico. Recebimentos do contratos entram sozinhos na sincronização — use esta entrada manual só para o que está FORA do contratos (doação, ajuste)."
                : "Baixa/devolve o físico do CD."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {(dlg === "PERDA" || dlg === "BAIXA") && (
              <div className="space-y-1.5">
                <Label>Tipo do registro</Label>
                <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Tipo do registro">
                  {([["PERDA", "quebra, vencimento, avaria"], ["BAIXA", "outra saída sem nota (uso interno, descarte)"]] as const).map(([t, desc]) => (
                    <button
                      key={t} type="button" role="radio" aria-checked={tipoBaixa === t}
                      onClick={() => setTipoBaixa(t)}
                      className={cn(
                        "rounded-lg border px-3 py-2 text-left transition-colors min-h-12",
                        tipoBaixa === t ? "border-primary bg-primary/10" : "hover:bg-accent",
                      )}
                    >
                      <span className={cn("block text-xs font-semibold", tipoBaixa === t && "text-primary")}>{t === "PERDA" ? "Perda" : "Baixa"}</span>
                      <span className="block text-[11px] text-muted-foreground mt-0.5">{desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Produto</Label>
              <ProductCombobox
                value={form.productId}
                onChange={(v) => setForm((f) => ({ ...f, productId: v }))}
                products={data.products}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Quantidade</Label>
              <Input
                type="text" inputMode="decimal" className="qty-input h-10"
                value={form.quantity} onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
              />
            </div>
            {dlg === "ENTRADA" && (
              <div className="space-y-1.5">
                <Label>Nota fiscal</Label>
                <Input
                  className="h-10" placeholder="NF 12345 — Cooperlaf"
                  value={form.nf} onChange={(e) => setForm((f) => ({ ...f, nf: e.target.value }))}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Observação</Label>
              <Textarea
                rows={2}
                value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDlg(null)}>Cancelar</Button>
            <Button onClick={() => void submit()} disabled={busy}>
              {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : "Registrar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={cancelando !== null} onOpenChange={(o) => { if (!o && !cancelBusy) setCancelando(null); }}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Cancelar a contagem nº {cancelando?.number ?? "…"}?</DialogTitle>
            <DialogDescription>
              Ela fica marcada como <b>cancelada</b> no histórico e os valores digitados nela são descartados. A contagem nunca altera o saldo.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            rows={2} value={motivoCancel} onChange={(e) => setMotivoCancel(e.target.value)}
            placeholder="Motivo do cancelamento (obrigatório — vai para a auditoria)"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelando(null)} disabled={cancelBusy}>Manter contagem</Button>
            <Button variant="destructive" onClick={() => void cancelarContagem()} disabled={cancelBusy || motivoCancel.trim().length < 3}>
              {cancelBusy && <LoaderCircle className="w-4 h-4 animate-spin" />} Cancelar contagem
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <StockCountDialog
        open={contando !== null}
        onOpenChange={(o) => { if (!o) { setContando(null); recarregarTudo(); } }}
        countId={contando?.id ?? null}
        produtos={data.products}
        onSaved={() => { setContando(null); recarregarTudo(); }}
      />
      <StockCountDetailDialog
        count={detalhe}
        onOpenChange={(o) => { if (!o) setDetalhe(null); }}
        onCorrigido={recarregarTudo}
        canMove={canMove}
      />
      <ManualAdjustDialog
        open={ajusteManual}
        onOpenChange={setAjusteManual}
        produtos={data.products}
        onAjustado={recarregarTudo}
      />
    </div>
  );
}
