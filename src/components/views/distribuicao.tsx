"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, useApp, fmtQty, fmtMoney } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { NutritionistLoader } from "@/components/nutritionist-loader";
import { EmptyIllustration } from "@/components/empty-illustration";
import { MilestoneCheck } from "@/components/milestone-check";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  defaultPcts, fitSchools, isDeficit, normalizePcts, pctRanges, type SplitSchool,
} from "@/lib/split";
import {
  LoaderCircle, Split, AlertTriangle, CheckCircle2, Lock, RefreshCw, ChevronRight,
  ChevronDown, Zap, RotateCcw, School, Layers, Sparkles,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { AnimatedNumber } from "@/components/animated-number";
import { CatChip } from "@/lib/cat-tone";
import { isGestor } from "@/lib/roles";

interface PlanSupplier {
  licitId: string; supplierId: string; supplierName: string; licitName: string | null;
  balance: number; balanceTotal: number | null;
  price: number;
}
interface PlanProduct {
  productId: string; productName: string; unit: string; total: number; category: string;
  suppliers: PlanSupplier[]; schools: SplitSchool[]; lastSupplier: Record<string, string>;
}
interface DistData {
  week: { id: string; label: string; status: string };
  pereciveis: PlanProduct[];
  jaDistribuido: boolean;
  guiasConfirmadas: number;
}

const fmtPct = (v: number) => `${Math.round(v)}%`;

const SPLIT_TONES = [
  { bg: "bg-emerald-600 dark:bg-emerald-500", dot: "bg-emerald-600 dark:bg-emerald-400", text: "text-emerald-700 dark:text-emerald-400" },
  { bg: "bg-amber-500", dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" },
  { bg: "bg-sky-600 dark:bg-sky-500", dot: "bg-sky-600 dark:bg-sky-400", text: "text-sky-700 dark:text-sky-400" },
  { bg: "bg-violet-500", dot: "bg-violet-500", text: "text-violet-700 dark:text-violet-400" },
  { bg: "bg-rose-500", dot: "bg-rose-500", text: "text-rose-700 dark:text-rose-400" },
] as const;

const sliderBounds = (r: { min: number; max: number }) => ({
  lo: Math.min(Math.ceil(r.min), r.max),
  hi: r.max,
});

export function DistribuicaoView() {
  const me = useApp((s) => s.me);
  const activeWeekId = useApp((s) => s.activeWeekId);
  const setView = useApp((s) => s.setView);
  const bumpWeeks = useApp((s) => s.bumpWeeks);

  const [data, setData] = useState<DistData | null>(null);
  const [pcts, setPcts] = useState<Record<string, number[]>>({});
  const [onlyMulti, setOnlyMulti] = useState(true);
  const [autoOpen, setAutoOpen] = useState(false);
  const [openSchools, setOpenSchools] = useState<Record<string, boolean>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const loadSeqRef = useRef(0);

  const fetchPlan = useCallback(async (weekId: string) => {
    const seq = ++loadSeqRef.current;
    try {
      const r = await api<DistData>(`/api/distribution?weekId=${weekId}`);
      if (seq !== loadSeqRef.current) return;
      setData(r);
      setPcts({});
      setOpenSchools({});
    } catch (e) {
      if (seq === loadSeqRef.current) toast.error((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!activeWeekId) return;
    let alive = true;
    const seq = ++loadSeqRef.current;
    api<DistData>(`/api/distribution?weekId=${activeWeekId}`)
      .then((r) => {
        if (!alive || seq !== loadSeqRef.current) return;
        setData(r);
        setPcts({});
        setOpenSchools({});
      })
      .catch((e) => {
        if (alive && seq === loadSeqRef.current) toast.error((e as Error).message);
      });
    return () => { alive = false; };
  }, [activeWeekId]);

  const defs = useMemo(() => {
    const m: Record<string, number[]> = {};
    for (const p of data?.pereciveis ?? []) {
      if (p.suppliers.length >= 2) m[p.productId] = defaultPcts(p.suppliers.map((s) => s.balance));
    }
    return m;
  }, [data]);

  const pctOf = useCallback(
    (p: PlanProduct): number[] =>
      p.suppliers.length === 1 ? [100] : (pcts[p.productId] ?? defs[p.productId] ?? []),
    [pcts, defs],
  );

  const fits = useMemo(() => {
    const m: Record<string, ReturnType<typeof fitSchools>> = {};
    for (const p of data?.pereciveis ?? []) {
      if (p.suppliers.length === 0) continue;
      const ps = pctOf(p);
      m[p.productId] = fitSchools(
        p.schools,
        p.suppliers.map((s) => s.balance),
        ps.map((v) => (v / 100) * p.total),
        p.lastSupplier,
        p.suppliers.map((s) => s.supplierId),
      );
    }
    return m;
  }, [data, pctOf]);

  const dirty = useMemo(
    () => (data?.pereciveis ?? []).some((p) => {
      const d = defs[p.productId];
      if (!d) return false;
      const cur = pcts[p.productId] ?? d;
      return cur.some((v, i) => Math.abs(v - d[i]) > 0.01);
    }),
    [data, pcts, defs],
  );

  const { toDecide, automatic, semLicitacao } = useMemo(() => {
    const toDecide: PlanProduct[] = [];
    const automatic: PlanProduct[] = [];
    const semLicitacao: PlanProduct[] = [];
    for (const p of data?.pereciveis ?? []) {
      if (p.suppliers.length >= 2) toDecide.push(p);
      else if (p.suppliers.length === 1) automatic.push(p);
      else semLicitacao.push(p);
    }
    return { toDecide, automatic, semLicitacao };
  }, [data]);

  const visiblePlan = onlyMulti ? toDecide : [...toDecide, ...automatic];

  const deficitCount = useMemo(
    () => (data?.pereciveis ?? []).filter((p) =>
      p.suppliers.length > 0 && isDeficit(p.suppliers.map((s) => s.balance), p.total),
    ).length,
    [data],
  );

  const estimatedTotalValue = useMemo(() => {
    let sum = 0;
    for (const p of data?.pereciveis ?? []) {
      const fit = fits[p.productId];
      if (!fit) continue;
      p.suppliers.forEach((s, i) => {
        sum += (fit.used[i] ?? 0) * (s.price ?? 0);
      });
    }
    return sum;
  }, [data, fits]);

  const movePct = (p: PlanProduct, moved: number, v: number) => {
    setPcts((cur) => ({
      ...cur,
      [p.productId]: normalizePcts(
        cur[p.productId] ?? defs[p.productId],
        p.suppliers.map((s) => s.balance),
        p.total,
        moved,
        v,
      ),
    }));
  };

  const resetItemPct = (productId: string) => {
    setPcts((cur) => {
      const next = { ...cur };
      delete next[productId];
      return next;
    });
  };

  const apply = async () => {
    if (!activeWeekId) return;
    const applyWeekId = activeWeekId;
    setBusy(true);
    try {
      const payload = (data?.pereciveis ?? [])
        .filter((p) => p.suppliers.length > 0)
        .map((p) => ({
          productId: p.productId,
          suppliers: p.suppliers.map((s, i) => ({
            licitId: s.licitId,
            pct: p.suppliers.length === 1 ? 100 : pctOf(p)[i],
          })),
        }));
      const r = await api<{ orders: number; guides: number }>("/api/distribution", {
        method: "POST", body: JSON.stringify({ weekId: applyWeekId, plans: payload }),
      });
      toast.success(`Distribuição confirmada — ${r.orders} pedidos e ${r.guides} guias gerados`, {
        icon: <MilestoneCheck size={20} />,
      });
      bumpWeeks();
      setConfirmOpen(false);
      setView("impressos");
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  if (!isGestor(me)) {
    return <EmptyState icon={Lock} title="Acesso restrito" hint="A distribuição é feita pelo Adm ou pela Nutricionista." />;
  }
  if (!activeWeekId) return <EmptyState icon={Split} title="Escolha uma semana" hint="Selecione no topo da tela." />;
  if (!data) {
    return <NutritionistLoader label="Calculando a distribuição…" />;
  }

  if (data.week.status === "ABERTA") {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-4">
        <PageHeader icon={Split} title="Distribuição" desc={`${data.week.label} — precisa fechar antes de distribuir`} />
        <div className="surface-panel rounded-2xl p-10 text-center space-y-3">
          <span className="w-12 h-12 rounded-2xl bg-muted grid place-items-center mx-auto">
            <Lock className="w-6 h-6 text-muted-foreground" />
          </span>
          <div className="font-semibold text-base">Semana ainda aberta para lançamento</div>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            Finalize e feche a semana no Lançamento para consolidar os pedidos e habilitar a divisão entre fornecedores.
          </p>
          <Button onClick={() => setView("lancamento")} className="mt-1">
            Ir para o Lançamento <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>
    );
  }

  if (data.guiasConfirmadas > 0) {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-4">
        <PageHeader icon={Split} title="Distribuição" desc="Semana já despachada fisicamente" />
        <div className="surface-panel rounded-2xl p-10 text-center space-y-3">
          <span className="w-12 h-12 rounded-2xl bg-emerald-600/12 text-emerald-700 dark:text-emerald-400 grid place-items-center mx-auto">
            <CheckCircle2 className="w-6 h-6" />
          </span>
          <div className="font-semibold text-base">Semana já despachada</div>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            As guias já tiveram saída confirmada. Para pedidos adicionais, emita suplementos em Impressos › Guias.
          </p>
          <Button variant="outline" onClick={() => setView("impressos")} className="mt-1">
            Ir para Impressos <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4 pb-28">
      <PageHeader
        icon={Split}
        title="Distribuição"
        desc="Divisão de perecíveis por fornecedor"
        className="w-full"
      >
        {data.jaDistribuido && (
          <Badge variant="outline" className="text-amber-700 dark:text-amber-400 border-amber-500/40 bg-amber-500/10 h-8 px-3 gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" /> Redistribuição
          </Badge>
        )}
      </PageHeader>

      {/* Faixa de 4 KPIs ao vivo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="surface-panel rounded-2xl p-4 space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Com divisão</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-primary">
            <AnimatedNumber value={toDecide.length} />
          </div>
          <div className="text-[11px] text-muted-foreground">2 ou mais fornecedores</div>
        </div>

        <div className="surface-panel rounded-2xl p-4 space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Fornecedor único</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            <AnimatedNumber value={automatic.length} />
          </div>
          <div className="text-[11px] text-muted-foreground">alocação direta</div>
        </div>

        <div className={cn(
          "surface-panel rounded-2xl p-4 space-y-1",
          deficitCount > 0 && "border-amber-500/40 bg-amber-500/[0.04]",
        )}>
          <div className="text-xs font-medium text-muted-foreground">Déficit de saldo</div>
          <div className={cn(
            "font-mono text-2xl font-bold tabular-nums",
            deficitCount > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400",
          )}>
            <AnimatedNumber value={deficitCount} />
          </div>
          <div className="text-[11px] text-muted-foreground">
            {deficitCount > 0 ? "acima do saldo disponível" : "dentro do saldo"}
          </div>
        </div>

        <div className="surface-panel rounded-2xl p-4 space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Valor estimado</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-foreground truncate">
            <AnimatedNumber
              value={estimatedTotalValue}
              format={(n) => fmtMoney(Math.round(n * 100) / 100)}
            />
          </div>
          <div className="text-[11px] text-muted-foreground">total dos perecíveis</div>
        </div>
      </div>

      {/* Barra de controle com alternador com mola */}
      <div className="flex flex-wrap items-center gap-3">
        <LayoutGroup id="dist-filter-tabs">
          <div className="inline-flex items-center gap-1 rounded-xl bg-muted/85 p-1 border border-border/75">
            <button
              type="button"
              onClick={() => setOnlyMulti(true)}
              className={cn(
                "relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap",
                onlyMulti ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {onlyMulti && (
                <motion.span
                  layoutId="dist-filter-active"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  className="absolute inset-0 rounded-lg bg-card shadow-xs border border-border/70"
                />
              )}
              <Split className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Só 2+ fornecedores</span>
              <span className="relative z-10 font-mono text-[10px] opacity-70 tabular-nums">{toDecide.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setOnlyMulti(false)}
              className={cn(
                "relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap",
                !onlyMulti ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {!onlyMulti && (
                <motion.span
                  layoutId="dist-filter-active"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  className="absolute inset-0 rounded-lg bg-card shadow-xs border border-border/70"
                />
              )}
              <Layers className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Todos os itens</span>
              <span className="relative z-10 font-mono text-[10px] opacity-70 tabular-nums">{toDecide.length + automatic.length}</span>
            </button>
          </div>
        </LayoutGroup>
      </div>

      {/* Automáticos (fornecedor único) — colapsado com transição suave */}
      {automatic.length > 0 && (
        <div className="surface-panel rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setAutoOpen((o) => !o)}
            aria-expanded={autoOpen}
            className="w-full px-5 py-3.5 flex items-center gap-2.5 text-left hover:bg-muted/30 transition-colors"
          >
            <span className="w-7 h-7 rounded-lg bg-emerald-600/12 text-emerald-700 dark:text-emerald-400 grid place-items-center shrink-0">
              <Zap className="w-3.5 h-3.5" />
            </span>
            <span className="text-sm font-bold tracking-tight">Fornecedor único</span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {automatic.length} {automatic.length === 1 ? "item automático" : "itens automáticos"}
            </span>
            <ChevronDown className={cn("w-4 h-4 text-muted-foreground ml-auto transition-transform duration-200", autoOpen && "rotate-180")} />
          </button>
          <AnimatePresence initial={false}>
            {autoOpen && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className="overflow-hidden"
              >
                <div className="px-5 pb-4 pt-1 border-t border-border/70 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
                  {automatic.map((a) => (
                    <div key={a.productId} className="flex items-center justify-between gap-2 rounded-xl border border-border/75 bg-background/60 px-3 py-2">
                      <span className="truncate font-medium" title={a.productName}>{a.productName}</span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
                        {fmtQty(a.total)} {a.unit} → <b className="font-sans text-foreground">{a.suppliers[0].supplierName.split(" ")[0]}</b>
                      </span>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Sem licitação ativa */}
      {semLicitacao.length > 0 && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/[0.06] px-4 py-3 text-xs space-y-1">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {semLicitacao.length} {semLicitacao.length === 1 ? "item sem licitação ativa" : "itens sem licitação ativa"} — não geram pedido
          </div>
          <div className="text-muted-foreground pl-6">
            {semLicitacao.slice(0, 6).map((a) => a.productName).join(" · ")}
            {semLicitacao.length > 6 ? ` +${semLicitacao.length - 6}` : ""}
          </div>
        </div>
      )}

      {/* Lista vazia */}
      {visiblePlan.length === 0 && (
        <div className="surface-panel rounded-2xl p-10 text-center text-sm text-muted-foreground space-y-1">
          <Sparkles className="w-6 h-6 mx-auto text-emerald-600 dark:text-emerald-400 mb-2" />
          <div className="font-semibold text-foreground">
            {toDecide.length === 0 && automatic.length === 0
              ? "Nenhum perecível pedido nesta semana"
              : "Nada para decidir — tudo já está alocado"}
          </div>
          <p className="text-xs">
            {toDecide.length === 0 && automatic.length === 0
              ? "Esta semana tem apenas estocáveis do CD ou ainda não recebeu pedidos."
              : "Confirme a distribuição abaixo para gerar os pedidos e guias."}
          </p>
        </div>
      )}

      {/* Cards de decisão por produto */}
      <div className="space-y-3.5">
        {visiblePlan.map((p) => {
          const ps = pctOf(p);
          const balances = p.suppliers.map((s) => s.balance);
          const deficit = isDeficit(balances, p.total);
          const ranges = pctRanges(balances, p.total);
          const fit = fits[p.productId];
          const sumBal = balances.reduce((s, b) => s + Math.max(0, b), 0);
          const isModified = p.suppliers.length >= 2 && defs[p.productId] && ps.some((v, i) => Math.abs(v - defs[p.productId][i]) > 0.01);
          const prices = p.suppliers.map((s) => s.price).filter((v) => v > 0);
          const minPrice = prices.length > 1 ? Math.min(...prices) : null;
          const hasPriceDiff = minPrice !== null && Math.max(...prices) - minPrice > 0.01;
          const schoolsExpanded = !!openSchools[p.productId];

          return (
            <motion.section
              key={p.productId}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className={cn(
                "surface-panel rounded-2xl overflow-hidden",
                deficit && "border-amber-500/45",
              )}
            >
              {/* Cabeçalho do produto */}
              <div className="px-5 py-3.5 border-b border-border/75 bg-muted/20 flex flex-wrap items-center gap-2.5">
                <h3 className="text-base font-bold tracking-tight">{p.productName}</h3>
                <CatChip cat={p.category} />
                {deficit && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 border border-amber-500/35 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                    <AlertTriangle className="w-3 h-3" />
                    Saldos cobrem {fmtQty(sumBal)} de {fmtQty(p.total)} {p.unit}
                  </span>
                )}
                <div className="ml-auto flex items-center gap-3">
                  {isModified && (
                    <button
                      type="button"
                      onClick={() => resetItemPct(p.productId)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                      title="Voltar à divisão proporcional aos saldos"
                    >
                      <RotateCcw className="w-3 h-3" /> Proporcional
                    </button>
                  )}
                  <div className="text-right font-mono tabular-nums">
                    <span className="text-xs text-muted-foreground mr-1.5 font-sans">Pedido</span>
                    <span className="text-base font-bold text-foreground">{fmtQty(p.total)}</span>
                    <span className="text-xs text-muted-foreground ml-1">{p.unit}</span>
                  </div>
                </div>
              </div>

              <div className="p-5 space-y-4">
                {/* Barra proporcional segmentada */}
                <div className="flex h-4 w-full overflow-hidden rounded-full bg-muted p-0.5 gap-0.5" role="presentation">
                  {p.suppliers.map((s, i) => {
                    const width = Math.max(0, Math.min(100, ps[i] ?? 0));
                    const tone = SPLIT_TONES[i % SPLIT_TONES.length];
                    return (
                      <div
                        key={s.licitId}
                        style={{ width: `${width}%` }}
                        className={cn(
                          "h-full rounded-full transition-all duration-150 flex items-center justify-center overflow-hidden",
                          tone.bg,
                        )}
                      >
                        {width >= 14 && (
                          <span className="text-[10px] font-mono font-bold text-white px-1 truncate">
                            {fmtPct(width)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Linhas por fornecedor */}
                <div className="divide-y divide-border/60 rounded-xl border border-border/75 bg-background/50 overflow-hidden">
                  {p.suppliers.map((s, i) => {
                    const tone = SPLIT_TONES[i % SPLIT_TONES.length];
                    const beyond = fit?.over[i] ? Math.max(0, (fit.used[i] ?? 0) - s.balance) : 0;
                    const usedQty = fit?.used[i] ?? 0;
                    const isCheapest = hasPriceDiff && s.price > 0 && Math.abs(s.price - (minPrice ?? 0)) <= 0.005;
                    return (
                      <div key={s.licitId} className="px-3.5 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", tone.dot)} aria-hidden />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="font-semibold text-sm truncate max-w-[18rem]"
                              title={`${s.supplierName}${s.licitName ? ` — ${s.licitName}` : ""}`}
                            >
                              {s.supplierName}
                            </span>
                            {s.price > 0 && (
                              <span className={cn(
                                "font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded-md",
                                isCheapest
                                  ? "bg-emerald-600/12 text-emerald-800 dark:text-emerald-300 font-semibold"
                                  : "bg-muted text-muted-foreground",
                              )}>
                                {fmtMoney(s.price)}/{p.unit}
                                {isCheapest && " · menor"}
                              </span>
                            )}
                            {s.balance <= 0.001 && s.balanceTotal != null && s.balanceTotal > 0 && (
                              <Badge variant="outline" className="text-[10px] h-5 text-amber-700 dark:text-amber-400 border-amber-500/40">
                                aguardando empenho
                              </Badge>
                            )}
                            {s.balance <= 0.001 && (s.balanceTotal == null || s.balanceTotal <= 0) && (
                              <Badge variant="outline" className="text-[10px] h-5 text-destructive border-destructive/40">
                                contrato esgotado
                              </Badge>
                            )}
                            {beyond > 0 && (
                              <Badge variant="outline" className="text-[10px] h-5 text-amber-700 dark:text-amber-400 border-amber-500/40">
                                +{fmtQty(beyond)} {p.unit} além do saldo
                              </Badge>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-4 ml-auto font-mono tabular-nums text-xs">
                          <span className="text-muted-foreground">
                            saldo <strong className="text-foreground/80">{fmtQty(s.balance)}</strong> {p.unit}
                          </span>
                          <span className="w-24 text-right text-sm font-bold text-foreground">
                            {fmtQty(usedQty)} <span className="text-[11px] font-normal text-muted-foreground">{p.unit}</span>
                          </span>
                          <span className={cn("w-12 text-right text-sm font-bold", tone.text)}>
                            {fmtPct(ps[i] ?? 0)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Régua interativa */}
                {p.suppliers.length === 2 ? (
                  <div className="pt-1 px-1">
                    <Slider
                      value={[ps[0]]}
                      min={sliderBounds(ranges[0]).lo}
                      max={sliderBounds(ranges[0]).hi}
                      step={1}
                      onValueChange={([v]) => movePct(p, 0, v)}
                      aria-label={`divisão de ${p.productName} entre fornecedores`}
                    />
                  </div>
                ) : p.suppliers.length >= 3 ? (
                  <div className="space-y-2.5 pt-1">
                    {p.suppliers.map((s, i) => (
                      <div key={s.licitId} className="flex items-center gap-3">
                        <span className="text-xs font-medium text-muted-foreground w-28 truncate" title={s.supplierName}>
                          {s.supplierName.split(" ")[0]}
                        </span>
                        <Slider
                          className="flex-1"
                          value={[ps[i]]}
                          min={sliderBounds(ranges[i]).lo}
                          max={sliderBounds(ranges[i]).hi}
                          step={1}
                          onValueChange={([v]) => movePct(p, i, v)}
                          aria-label={`porcentagem de ${s.supplierName}`}
                        />
                        <span className="font-mono text-sm font-bold tabular-nums w-12 text-right">{fmtPct(ps[i])}</span>
                      </div>
                    ))}
                  </div>
                ) : null}

                {/* Gaveta animada de escolas encaixadas */}
                {fit && p.schools.length > 0 && (
                  <div className="pt-1 border-t border-border/60">
                    <button
                      type="button"
                      onClick={() => setOpenSchools((m) => ({ ...m, [p.productId]: !m[p.productId] }))}
                      aria-expanded={schoolsExpanded}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors py-1"
                    >
                      <School className="w-3.5 h-3.5" />
                      Escolas encaixadas ({p.schools.length}) — fornecedor e capacidade
                      <ChevronDown className={cn("w-3.5 h-3.5 transition-transform duration-150", schoolsExpanded && "rotate-180")} />
                    </button>
                    <AnimatePresence initial={false}>
                      {schoolsExpanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                          className="overflow-hidden"
                        >
                          <div className="mt-2 space-y-1 max-h-48 overflow-y-auto thin-scroll rounded-xl border border-border/60 bg-muted/20 p-2.5">
                            {p.schools
                              .map((sc, idx) => ({ sc, key: fit.keys[idx] ?? 0 }))
                              .sort((a, b) => a.sc.schoolName.localeCompare(b.sc.schoolName, "pt-BR"))
                              .map(({ sc, key }) => {
                                const tone = SPLIT_TONES[key % SPLIT_TONES.length];
                                const supShort = p.suppliers[key]?.supplierName.split(" ")[0] ?? "";
                                return (
                                  <div key={sc.schoolId} className="flex items-center gap-2 text-xs py-1 px-1.5 rounded-lg hover:bg-card/80 transition-colors">
                                    <span className={cn("w-2 h-2 rounded-full shrink-0", tone.dot)} aria-hidden />
                                    <span className="font-medium truncate max-w-[15rem]" title={sc.schoolName}>{sc.schoolName}</span>
                                    <span className="font-mono font-semibold tabular-nums shrink-0">{fmtQty(sc.quantity)} {p.unit}</span>
                                    {supShort && (
                                      <span className={cn("text-[11px] font-medium shrink-0", tone.text)}>· {supShort}</span>
                                    )}
                                    {(sc.students ?? 0) > 0 ? (
                                      <span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
                                        {sc.students} alunos · {sc.mealsPerDay ?? 0} ref./dia
                                      </span>
                                    ) : (
                                      <span className="ml-auto text-[11px] text-muted-foreground/60 shrink-0">produção</span>
                                    )}
                                  </div>
                                );
                              })}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </motion.section>
          );
        })}
      </div>

      {/* Barra flutuante inferior alinhada à sidebar (252px) */}
      <div className="fixed bottom-0 inset-x-0 lg:left-[252px] border-t border-border/80 bg-card/90 backdrop-blur-md px-5 py-3 z-30 flex flex-wrap items-center gap-3 shadow-[0_-4px_20px_-8px_rgba(0,0,0,0.08)]">
        <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
          {deficitCount > 0 ? (
            <span className="text-amber-700 dark:text-amber-400 font-semibold inline-flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              {deficitCount} {deficitCount === 1 ? "item além do saldo disponível" : "itens além do saldo disponível"}
            </span>
          ) : (
            <span className="text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" /> Todos os itens cobertos pelos saldos
            </span>
          )}
          {dirty && (
            <span className="text-foreground font-medium">· ajustes manuais pendentes</span>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {dirty && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => activeWeekId && void fetchPlan(activeWeekId)}
            >
              <RefreshCw className="w-3.5 h-3.5" /> Recalcular padrão
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            className="h-9 px-4 shadow-xs"
            disabled={busy || (toDecide.length === 0 && automatic.length === 0)}
            onClick={() => setConfirmOpen(true)}
          >
            {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            Confirmar distribuição <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <Dialog open={confirmOpen} onOpenChange={(o) => !busy && setConfirmOpen(o)}>
        <DialogContent className="sm:max-w-[min(42rem,calc(100%-2rem))] max-h-[88vh] flex flex-col p-0 overflow-hidden gap-0 rounded-2xl">
          <div className="px-6 py-4 border-b border-border bg-gradient-to-br from-emerald-950/[0.05] via-transparent to-transparent dark:from-emerald-500/[0.09] shrink-0">
            <DialogHeader className="space-y-1 text-left pr-8">
              <DialogTitle className="flex items-center gap-2.5 text-base font-bold tracking-tight">
                <span className="w-8 h-8 rounded-lg bg-primary/12 text-primary grid place-items-center shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                </span>
                Confirmar distribuição de {data.week.label}?
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                {data.jaDistribuido ? "Substitui os pedidos anteriores e gera" : "Gera"} os pedidos por
                fornecedor e as guias do CD. A semana passa para <b>enviada</b>.
              </DialogDescription>
            </DialogHeader>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-6">
            <div className="divide-y divide-border/60 rounded-xl border border-border/80 bg-card overflow-hidden">
              {[...toDecide, ...automatic].map((p) => {
                const fit = fits[p.productId];
                return (
                  <div key={p.productId} className="px-3.5 py-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs">
                    <div className="font-semibold text-foreground min-w-0">
                      {p.productName}
                      <span className="font-mono font-normal text-muted-foreground ml-1.5">
                        ({fmtQty(p.total)} {p.unit})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-muted-foreground tabular-nums ml-auto">
                      {p.suppliers.map((s, i) => {
                        const used = fit?.used[i] ?? 0;
                        if (used <= 0 && p.suppliers.length > 1) return null;
                        return (
                          <span key={s.licitId} className="whitespace-nowrap">
                            {s.supplierName.split(" ")[0]}:{" "}
                            <strong className="text-foreground">{fmtQty(used)} {p.unit}</strong>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <DialogFooter className="px-6 py-3.5 border-t border-border bg-muted/25 shrink-0">
            <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)} disabled={busy}>
              Voltar
            </Button>
            <Button type="button" onClick={apply} disabled={busy} className="gap-1.5">
              {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              Confirmar e gerar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EmptyState({ icon: Icon, title, hint }: { icon: React.ElementType; title: string; hint: string }) {
  return (
    <div className="p-8 max-w-3xl mx-auto">
      <div className="rounded-2xl border border-dashed border-border/80 p-10 text-center space-y-2.5">
        {Icon === Split ? (
          <EmptyIllustration variant="clipboard" />
        ) : (
          <Icon className="w-8 h-8 mx-auto text-muted-foreground" />
        )}
        <div className="font-semibold text-sm">{title}</div>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}
