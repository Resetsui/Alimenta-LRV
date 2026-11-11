"use client";

import { useEffect, useMemo, useState } from "react";
import { api, useApp, fmtQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  defaultPcts, fitSchools, isDeficit, normalizePcts, pctRanges, type SplitSchool,
} from "@/lib/split";
import {
  LoaderCircle, Split, AlertTriangle, CheckCircle2, Lock, RefreshCw, ChevronRight,
  ChevronDown, Zap,
} from "lucide-react";

interface PlanSupplier {
  licitId: string; supplierId: string; supplierName: string; licitName: string | null;
  balance: number; balanceTotal: number | null;
  // v0.20 — preço licitado DESTE fornecedor (2 fornecedores = 2 valores)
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

// v0.30 — paleta das fatias da barra de divisão (uma cor por fornecedor, na
// ordem da lista; repete se houver mais de 5)
const SPLIT_TONES = ["bg-emerald-600", "bg-amber-500", "bg-sky-600", "bg-violet-500", "bg-rose-500"] as const;

// limites inteiros do slider, sempre dentro do range real (fracionário)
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
  const [onlyMulti, setOnlyMulti] = useState(true); // só itens com 2+ fornecedores
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!activeWeekId) return;
    try {
      const r = await api<DistData>(`/api/distribution?weekId=${activeWeekId}`);
      setData(r);
      setPcts({});
    } catch (e) { toast.error((e as Error).message); }
  };
  useEffect(() => { load(); }, [activeWeekId]);

  // divisão padrão: proporcional ao saldo de cada fornecedor
  const defs = useMemo(() => {
    const m: Record<string, number[]> = {};
    for (const p of data?.pereciveis ?? []) {
      if (p.suppliers.length >= 2) m[p.productId] = defaultPcts(p.suppliers.map((s) => s.balance));
    }
    return m;
  }, [data]);

  const pctOf = (p: PlanProduct): number[] =>
    p.suppliers.length === 1 ? [100] : (pcts[p.productId] ?? defs[p.productId] ?? []);

  // encaixe por escola (prévia ao vivo — o servidor refaz o mesmo cálculo)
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
  }, [data, pcts, defs]);

  const dirty = useMemo(
    () => (data?.pereciveis ?? []).some((p) => {
      const d = defs[p.productId];
      if (!d) return false;
      const cur = pcts[p.productId] ?? d;
      return cur.some((v, i) => Math.abs(v - d[i]) > 0.01);
    }),
    [data, pcts, defs],
  );

  // separa: itens que pedem decisão (2+ fornecedores) dos automáticos
  const { toDecide, automatic } = useMemo(() => {
    const toDecide: PlanProduct[] = [];
    const automatic: PlanProduct[] = [];
    for (const p of data?.pereciveis ?? []) {
      if (p.suppliers.length >= 2) toDecide.push(p);
      else if (p.suppliers.length === 1) automatic.push(p);
    }
    return { toDecide, automatic };
  }, [data]);

  const visiblePlan = onlyMulti ? toDecide : [...toDecide, ...automatic];

  // itens em que nem todos os saldos juntos cobrem o pedido
  const deficitCount = useMemo(
    () => (data?.pereciveis ?? []).filter((p) =>
      p.suppliers.length > 0 && isDeficit(p.suppliers.map((s) => s.balance), p.total),
    ).length,
    [data],
  );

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

  const apply = async () => {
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
        method: "POST", body: JSON.stringify({ weekId: activeWeekId, plans: payload }),
      });
      toast.success(`Distribuição confirmada — ${r.orders} pedidos e ${r.guides} guias gerados`);
      bumpWeeks();
      setConfirmOpen(false);
      setView("impressos");
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  if (me?.role !== "ADMIN") {
    return <EmptyState icon={Lock} title="Acesso restrito" hint="A distribuição é definida pelo Adm." />;
  }
  if (!activeWeekId) return <EmptyState icon={Split} title="Escolha uma semana" hint="Selecione no topo da tela." />;
  if (!data) return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
      <Skeleton className="h-8 w-56" />
      {[0, 1, 2].map((i) => <Skeleton key={i} className="h-44 rounded-xl" />)}
    </div>
  );

  if (data.week.status === "ABERTA") {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-4">
        <Header title="Distribuição" sub={`${data.week.label} — precisa fechar antes de distribuir`} />
        <Card><CardContent className="p-8 text-center space-y-3">
          <Lock className="w-8 h-8 mx-auto text-muted-foreground" />
          <p className="text-sm text-muted-foreground">A semana ainda está aberta para lançamento.</p>
          <Button onClick={() => setView("lancamento")}>Ir para o Lançamento</Button>
        </CardContent></Card>
      </div>
    );
  }
  if (data.guiasConfirmadas > 0) {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-4">
        <Header title="Distribuição" sub={`${data.week.label} — já despachada fisicamente`} />
        <Card><CardContent className="p-8 text-center space-y-3">
          <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-600" />
          <p className="text-sm text-muted-foreground">Semana já despachada — suplementos em Impressos › Guias.</p>
          <Button variant="outline" onClick={() => setView("impressos")}>Ir para Impressos</Button>
        </CardContent></Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4 pb-24">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[200px]">
          <h1 className="text-2xl font-bold tracking-tight">Distribuição</h1>
          <p className="text-sm text-muted-foreground mt-0.5">{data.week.label}</p>
        </div>
        {data.jaDistribuido && (
          <Badge variant="outline" className="text-amber-600 border-amber-400/60">
            <RefreshCw className="w-3 h-3" /> re-distribuição — substitui os pedidos anteriores
          </Badge>
        )}
      </div>

      {/* filtro */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Switch id="only-multi" checked={onlyMulti} onCheckedChange={setOnlyMulti} />
          <Label htmlFor="only-multi" className="text-sm cursor-pointer">só itens com 2+ fornecedores</Label>
        </div>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {toDecide.length} para decidir · {automatic.length} automáticos
        </span>
      </div>

      {/* automáticos (fornecedor único) — colapsado */}
      {automatic.length > 0 && (
        <Collapsible defaultOpen={false}>
          <Card>
            <CollapsibleTrigger className="w-full px-4 py-3 flex items-center gap-2 text-left">
              <Zap className="w-4 h-4 text-emerald-600" />
              <span className="text-sm font-semibold">Fornecedor único — {automatic.length} itens</span>
              <ChevronDown className="w-4 h-4 text-muted-foreground ml-auto" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <CardContent className="px-4 pb-4 pt-0">
                <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3 text-sm">
                  {automatic.map((a) => (
                    <div key={a.productId} className="flex items-center justify-between rounded-lg border px-3 py-1.5">
                      <span className="truncate text-xs" title={a.productName}>{a.productName}</span>
                      <span className="text-xs text-muted-foreground tabular-nums shrink-0 ml-2">
                        {fmtQty(a.total)} {a.unit} → <b className="text-foreground">{a.suppliers[0].supplierName.split(" ")[0]}</b>
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </CollapsibleContent>
          </Card>
        </Collapsible>
      )}

      {/* sem licitação ativa — não geram pedido */}
      {(data?.pereciveis ?? []).filter((p) => p.suppliers.length === 0).length > 0 && (() => {
        const sem = (data?.pereciveis ?? []).filter((p) => p.suppliers.length === 0);
        return (
          <div className="rounded-xl border border-amber-400/50 bg-amber-500/5 px-4 py-2.5 text-sm">
            <span className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {sem.length} {sem.length === 1 ? "item sem licitação ativa" : "itens sem licitação ativa"} — não geram pedido
            </span>
            <span className="text-xs text-muted-foreground block mt-0.5">
              {sem.slice(0, 5).map((a) => a.productName).join(" · ")}
              {sem.length > 5 ? " …" : ""}
            </span>
          </div>
        );
      })()}

      {/* itens a decidir */}
      {visiblePlan.length === 0 && (
        <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">
          {toDecide.length === 0 && automatic.length === 0
            ? "Nenhum perecível pedido nesta semana."
            : "Nada para decidir — confirme a distribuição."}
        </CardContent></Card>
      )}

      {visiblePlan.map((p) => {
        const ps = pctOf(p);
        const balances = p.suppliers.map((s) => s.balance);
        const deficit = isDeficit(balances, p.total);
        const ranges = pctRanges(balances, p.total);
        const fit = fits[p.productId];
        const sumBal = balances.reduce((s, b) => s + Math.max(0, b), 0);
        return (
          <Card key={p.productId}>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">{p.productName}</CardTitle>
                <Badge variant="secondary">{p.category}</Badge>
                <span className="text-sm text-muted-foreground tabular-nums">
                  total <b className="text-foreground">{fmtQty(p.total)}</b> {p.unit}
                </span>
                {deficit && (
                  <Badge variant="outline" className="text-amber-600 border-amber-400/60">
                    <AlertTriangle className="w-3 h-3" /> saldos cobrem {fmtQty(sumBal)} de {fmtQty(p.total)} {p.unit}
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* v0.30 — divisão proporcional ao vivo: a fatia de cada fornecedor
                  acompanha o slider em tempo real (o servidor refaz o mesmo
                  cálculo no confirmar) */}
              <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-muted" role="presentation">
                {p.suppliers.map((s, i) => (
                  <div
                    key={s.licitId}
                    className={cn("h-full transition-all duration-200", SPLIT_TONES[i % SPLIT_TONES.length])}
                    style={{ width: `${Math.max(0, Math.min(100, ps[i]))}%` }}
                  />
                ))}
              </div>

              {/* por fornecedor: saldo, kg reais do encaixe e % do slider */}
              {p.suppliers.map((s, i) => {
                const beyond = fit?.over[i] ? Math.max(0, (fit.used[i] ?? 0) - s.balance) : 0;
                return (
                  <div key={s.licitId} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", SPLIT_TONES[i % SPLIT_TONES.length])} aria-hidden />
                    <span
                      className="font-medium text-sm truncate max-w-[16rem]"
                      title={`${s.supplierName}${s.licitName ? ` — ${s.licitName}` : ""}`}
                    >
                      {s.supplierName}
                      {/* v0.20 — preço DESTE fornecedor no chip: com 2 preços
                          diferentes, o corte pode privilegiar o mais barato */}
                      {s.price > 0 && (
                        <span className="ml-1.5 text-[11px] font-normal text-muted-foreground tabular-nums">
                          R$ {s.price.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/{p.unit}
                        </span>
                      )}
                    </span>
                    {s.balance <= 0.001 && s.balanceTotal != null && s.balanceTotal > 0 && (
                      <Badge variant="outline" className="text-[10px] h-5 text-amber-600 border-amber-400/60">aguardando empenho</Badge>
                    )}
                    {s.balance <= 0.001 && (s.balanceTotal == null || s.balanceTotal <= 0) && (
                      <Badge variant="outline" className="text-[10px] h-5 text-destructive border-destructive/40">contrato esgotado</Badge>
                    )}
                    {beyond > 0 && (
                      <Badge variant="outline" className="text-[10px] h-5 text-amber-600 border-amber-400/60">
                        {fmtQty(beyond)} {p.unit} além do saldo
                      </Badge>
                    )}
                    <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                      saldo {fmtQty(s.balance)} {p.unit}
                    </span>
                    <span className="w-24 text-right text-sm font-semibold tabular-nums">
                      {fmtQty(fit?.used[i] ?? 0)} {p.unit}
                    </span>
                    <span className="w-12 text-right text-sm font-bold tabular-nums">{fmtPct(ps[i])}</span>
                  </div>
                );
              })}

              {p.suppliers.length === 2 ? (
                // 2 fornecedores: UM slider divide o pedido entre os dois
                <Slider
                  value={[ps[0]]}
                  min={sliderBounds(ranges[0]).lo}
                  max={sliderBounds(ranges[0]).hi}
                  step={1}
                  onValueChange={([v]) => movePct(p, 0, v)}
                  aria-label={`divisão de ${p.productName} entre fornecedores`}
                />
              ) : (
                // 3+: um slider por fornecedor — arrastar um redistribui os demais
                <div className="space-y-2 pt-1">
                  {p.suppliers.map((s, i) => (
                    <div key={s.licitId} className="flex items-center gap-3">
                      <span className="text-xs text-muted-foreground w-28 truncate" title={s.supplierName}>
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
                      <span className="text-sm font-bold tabular-nums w-12 text-right">{fmtPct(ps[i])}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}

      {/* barra de ação */}
      <div className="fixed bottom-0 inset-x-0 lg:left-[240px] border-t bg-card/95 backdrop-blur px-4 py-3 z-30 flex items-center gap-3">
        <div className="text-xs text-muted-foreground flex items-center gap-2">
          {deficitCount > 0 && (
            <span className="text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              {deficitCount} {deficitCount === 1 ? "item além do saldo disponível" : "itens além do saldo disponível"}
            </span>
          )}
          {dirty && <span>alterações não confirmadas</span>}
        </div>
        <div className="ml-auto flex gap-2">
          {dirty && (
            <Button variant="outline" onClick={load}>
              <RefreshCw className="w-4 h-4" /> Recalcular
            </Button>
          )}
          <Button disabled={busy || (toDecide.length === 0 && automatic.length === 0)} onClick={() => setConfirmOpen(true)}>
            {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            Confirmar distribuição <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirmar distribuição?</DialogTitle>
            <DialogDescription>
              {data.jaDistribuido ? "Substitui os pedidos anteriores e gera" : "Gera"} os pedidos por
              fornecedor e as guias do CD. A semana passa para <b>enviada</b>.
            </DialogDescription>
          </DialogHeader>
          <div className="text-sm space-y-1.5 max-h-52 overflow-y-auto thin-scroll">
            {[...toDecide, ...automatic].map((p) => {
              const fit = fits[p.productId];
              return (
                <div key={p.productId} className="flex items-center gap-2">
                  <span className="flex-1 truncate">{p.productName}</span>
                  <span className="text-muted-foreground tabular-nums text-xs">
                    {p.suppliers.map((s, i) => `${s.supplierName.split(" ")[0]}: ${fmtQty(fit?.used[i] ?? 0)}`).join(" · ")}
                  </span>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>Voltar</Button>
            <Button onClick={apply} disabled={busy}>
              {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : "Confirmar e gerar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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

function EmptyState({ icon: Icon, title, hint }: { icon: React.ElementType; title: string; hint: string }) {
  return (
    <div className="p-8 max-w-3xl mx-auto">
      <div className="rounded-xl border border-dashed p-10 text-center space-y-2">
        <Icon className="w-8 h-8 mx-auto text-muted-foreground" />
        <div className="font-semibold text-sm">{title}</div>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}
