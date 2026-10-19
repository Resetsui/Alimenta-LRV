"use client";

import { useEffect, useMemo, useState } from "react";
import { api, useApp, fmtQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  LoaderCircle, Split, AlertTriangle, CheckCircle2, Lock, RefreshCw, ChevronRight, Leaf, Info,
  ChevronDown, Boxes, Zap,
} from "lucide-react";

interface PlanSupplier {
  licitId: string; supplierId: string; supplierName: string; licitName: string | null;
  unit: string; balance: number; balanceTotal: number | null; capacity: number | null;
  quota: number; used: number; over: boolean;
}
interface PlanSchool { schoolId: string; schoolName: string; quantity: number; supplierKey: number; manual: boolean }
interface PlanProduct {
  productId: string; productName: string; unit: string; total: number; category: string;
  suppliers: PlanSupplier[]; schools: PlanSchool[]; overflow: number;
}
interface DistData {
  week: { id: string; label: string; status: string; dispatchFrom: string | null; dispatchTo: string | null; deliveryDate: string | null };
  pereciveis: PlanProduct[];
  estocaveis: { productId: string; name: string; unit: string; total: number; available: number }[];
  jaDistribuido: boolean;
  guiasConfirmadas: number;
}

export function DistribuicaoView() {
  const me = useApp((s) => s.me);
  const activeWeekId = useApp((s) => s.activeWeekId);
  const weekLabel = useApp((s) => s.weekLabel);
  const setView = useApp((s) => s.setView);
  const bumpWeeks = useApp((s) => s.bumpWeeks);

  const [data, setData] = useState<DistData | null>(null);
  const [plan, setPlan] = useState<PlanProduct[]>([]);
  const [onlyMulti, setOnlyMulti] = useState(true); // só itens com 2+ fornecedores
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!activeWeekId) return;
    try {
      const r = await api<DistData>(`/api/distribution?weekId=${activeWeekId}`);
      setData(r);
      setPlan(r.pereciveis);
    } catch (e) { toast.error((e as Error).message); }
  };
  useEffect(() => { load(); }, [activeWeekId]);

  const dirty = useMemo(
    () => JSON.stringify(plan) !== JSON.stringify(data?.pereciveis ?? []),
    [plan, data]
  );

  // separa: itens que realmente precisam de decisão (2+ fornecedores) dos automáticos
  const { toDecide, automatic } = useMemo(() => {
    const toDecide: PlanProduct[] = [];
    const automatic: PlanProduct[] = [];
    for (const p of plan) {
      if (p.suppliers.length >= 2) toDecide.push(p);
      else automatic.push(p); // 0 ou 1 fornecedor — sem escolha a fazer
    }
    return { toDecide, automatic };
  }, [plan]);

  const visiblePlan = onlyMulti ? toDecide : plan;

  const setQuota = (pi: number, si: number, raw: number) => {
    setPlan((p) => {
      const next = [...p];
      const prod = { ...next[pi], suppliers: [...next[pi].suppliers] };
      const sup = { ...prod.suppliers[si] };
      sup.quota = Math.max(0, Math.min(raw, sup.balance)); // trava dura: nunca acima do disponível
      prod.suppliers[si] = sup;
      next[pi] = prod;
      return next;
    });
  };

  const moveSchool = (pi: number, schoolIdx: number, toKey: number) => {
    setPlan((p) => {
      const next = [...p];
      const prod = { ...next[pi], schools: [...next[pi].schools] };
      prod.schools[schoolIdx] = { ...prod.schools[schoolIdx], supplierKey: toKey, manual: true };
      next[pi] = prod;
      return next;
    });
  };

  const apply = async () => {
    setBusy(true);
    try {
      const payload = plan.map((p) => ({
        productId: p.productId,
        suppliers: p.suppliers.map((s) => ({ licitId: s.licitId, quota: s.quota })),
        schools: p.schools.map((s) => ({
          schoolId: s.schoolId, quantity: s.quantity,
          supplierId: p.suppliers[s.supplierKey]?.supplierId ?? p.suppliers[0]?.supplierId,
          manual: s.manual,
        })).filter((s) => s.supplierId),
      })).filter((p) => p.schools.length > 0 && p.suppliers.length > 0);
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
    return <EmptyState icon={Lock} title="Acesso restrito" hint="A distribuição é definida pelo gestor." />;
  }
  if (!activeWeekId) return <EmptyState icon={Split} title="Escolha uma semana" hint="Selecione no topo da tela." />;
  if (!data) return <div className="p-8 grid place-items-center text-muted-foreground"><LoaderCircle className="w-6 h-6 animate-spin" /></div>;

  if (data.week.status === "ABERTA") {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-4">
        <Header title="Distribuição" sub={`${data.week.label} — precisa fechar antes de distribuir`} />
        <Card><CardContent className="p-8 text-center space-y-3">
          <Lock className="w-8 h-8 mx-auto text-muted-foreground" />
          <p className="text-sm text-muted-foreground">A semana ainda está aberta para lançamento. Feche no Painel para reservar o estoque e liberar a distribuição.</p>
          <Button onClick={() => setView("painel")}>Ir para o Painel</Button>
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
          <p className="text-sm text-muted-foreground">Esta semana já tem despacho físico confirmado. Para acrescentar algo, use lançamento extra em Impressos › Guias.</p>
          <Button variant="outline" onClick={() => setView("impressos")}>Ir para Impressos</Button>
        </CardContent></Card>
      </div>
    );
  }

  const totalOverflow = plan.reduce((s, p) => s + p.overflow, 0);

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4 pb-24">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[200px]">
          <h1 className="text-2xl font-bold tracking-tight">Distribuição</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {data.week.label} · só fornecedores (perecíveis) — estocáveis vão direto nas guias do CD
          </p>
        </div>
        {data.jaDistribuido && (
          <Badge variant="outline" className="text-amber-600 border-amber-400/60">
            <RefreshCw className="w-3 h-3" /> re-distribuição — pedidos saem como REV
          </Badge>
        )}
      </div>

      {/* filtro: só itens com mais de 1 fornecedor */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Switch id="only-multi" checked={onlyMulti} onCheckedChange={setOnlyMulti} />
          <Label htmlFor="only-multi" className="text-sm cursor-pointer">
            só itens com mais de 1 fornecedor
            <span className="text-muted-foreground font-normal"> — os de fornecedor único vão inteiros para ele</span>
          </Label>
        </div>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {toDecide.length} para decidir · {automatic.filter((a) => a.suppliers.length === 1).length} automáticos
        </span>
      </div>

      {/* automáticos (fornecedor único) — colapsado */}
      {automatic.filter((a) => a.suppliers.length === 1).length > 0 && (
        <Collapsible defaultOpen={false}>
          <Card>
            <CollapsibleTrigger className="w-full px-4 py-3 flex items-center gap-2 text-left">
              <Zap className="w-4 h-4 text-emerald-600" />
              <span className="text-sm font-semibold">
                Distribuição automática — {automatic.filter((a) => a.suppliers.length === 1).length} itens de fornecedor único
              </span>
              <ChevronDown className="w-4 h-4 text-muted-foreground ml-auto" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <CardContent className="px-4 pb-4 pt-0">
                <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3 text-sm">
                  {automatic.filter((a) => a.suppliers.length === 1).map((a) => (
                    <div key={a.productId} className="flex items-center justify-between rounded-lg border px-3 py-1.5">
                      <span className="truncate text-xs" title={a.productName}>{a.productName}</span>
                      <span className="text-xs text-muted-foreground tabular-nums shrink-0 ml-2">
                        {fmtQty(a.total)} {a.unit} → <b className="text-foreground">{a.suppliers[0].supplierName.split(" ")[0]}</b>
                      </span>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Não há escolha a fazer: tudo vai para o único fornecedor licitado. Eles entram nos pedidos normalmente.
                </p>
              </CardContent>
            </CollapsibleContent>
          </Card>
        </Collapsible>
      )}

      {/* sem licitação ativa — aviso permanente (não colapsa) */}
      {automatic.filter((a) => a.suppliers.length === 0).length > 0 && (
        <div className="rounded-xl border border-amber-400/50 bg-amber-500/5 px-4 py-2.5 text-sm">
          <span className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {automatic.filter((a) => a.suppliers.length === 0).length} {automatic.filter((a) => a.suppliers.length === 0).length === 1 ? "item sem licitação ativa" : "itens sem licitação ativa"} — não geram pedido
          </span>
          <span className="text-xs text-muted-foreground block mt-0.5">
            {automatic.filter((a) => a.suppliers.length === 0).slice(0, 5).map((a) => a.productName).join(" · ")}
            {automatic.filter((a) => a.suppliers.length === 0).length > 5 ? " …" : ""}
          </span>
        </div>
      )}

      {/* itens a decidir */}
      {visiblePlan.length === 0 && (
        <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">
          {plan.length === 0
            ? "Nenhum perecível pedido nesta semana."
            : "Todos os itens têm fornecedor único — nada para decidir aqui. Confirme a distribuição."}
        </CardContent></Card>
      )}

      {visiblePlan.map((p) => {
        const pi = plan.indexOf(p);
        return (
          <Card key={p.productId}>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">{p.productName}</CardTitle>
                <Badge variant="secondary">{p.category}</Badge>
                <span className="text-sm text-muted-foreground tabular-nums">
                  total <b className="text-foreground">{fmtQty(p.total)}</b> {p.unit}
                </span>
                {p.overflow > 0 && (
                  <Badge variant="outline" className="text-amber-600 border-amber-400/60">
                    <AlertTriangle className="w-3 h-3" /> cota excedida em {fmtQty(p.overflow)} {p.unit}
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* cotas com slider */}
              <div className="grid gap-3 sm:grid-cols-2">
                {p.suppliers.map((s, si) => {
                  const pct = s.quota > 0 ? Math.min(100, (s.used / s.quota) * 100) : 0;
                  const sliderMax = Math.max(s.balance, 1);
                  return (
                    <div key={s.licitId} className={cn("rounded-xl border p-3 space-y-2.5", s.over && "border-amber-400/70 bg-amber-500/5")}>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm">{s.supplierName}</span>
                        <Badge variant="outline" className="text-[10px] h-5">
                          {s.licitName ?? p.productName}
                        </Badge>
                      </div>
                      {/* saldos: disponível (trava) + licitado (teto) */}
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs">
                        <span className="text-muted-foreground">
                          disponível <b className="text-foreground tabular-nums">{fmtQty(s.balance)}</b> {p.unit}
                        </span>
                        {s.balanceTotal != null && (
                          <span className="text-muted-foreground">
                            · licitado <span className="tabular-nums">{fmtQty(s.balanceTotal)}</span> {p.unit}
                          </span>
                        )}
                        {s.balance <= 0.001 && s.balanceTotal != null && s.balanceTotal > 0 && (
                          <Badge variant="outline" className="text-[10px] h-5 text-amber-600 border-amber-400/60">
                            aguardando empenho
                          </Badge>
                        )}
                        {s.balance <= 0.001 && (s.balanceTotal == null || s.balanceTotal <= 0) && (
                          <Badge variant="outline" className="text-[10px] h-5 text-destructive border-destructive/40">
                            contrato esgotado
                          </Badge>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground w-8">cota</span>
                          <Input
                            type="number" min={0} max={s.balance} step="any"
                            className="qty-input h-8 w-24 text-right"
                            value={String(s.quota)}
                            onChange={(e) => setQuota(pi, si, Number(e.target.value) || 0)}
                          />
                          <span className="text-xs text-muted-foreground">{p.unit}</span>
                          <div className="flex-1 min-w-16 h-2 rounded-full bg-muted overflow-hidden">
                            <div
                              className={cn("h-full transition-all", s.over ? "bg-amber-500" : "bg-primary")}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className={cn("text-xs tabular-nums font-semibold w-20 text-right", s.over ? "text-amber-600" : "")}>
                            {fmtQty(s.used)}/{fmtQty(s.quota)}
                          </span>
                        </div>
                        {/* slider da cota — arraste no lugar de digitar */}
                        <div className="flex items-center gap-2">
                          <Slider
                            value={[Math.min(s.quota, sliderMax)]}
                            min={0}
                            max={sliderMax}
                            step={Math.max(1, Math.round(sliderMax / 200))}
                            onValueChange={([v]) => setQuota(pi, si, v)}
                            disabled={s.balance <= 0.001}
                            aria-label={`cota ${s.supplierName}`}
                          />
                          <span className="text-[10px] text-muted-foreground shrink-0 w-24 text-right">
                            máx {fmtQty(s.balance)}
                          </span>
                        </div>
                      </div>
                      {s.capacity !== null && (
                        <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                          <Info className="w-3 h-3" /> capacidade sugerida {fmtQty(s.capacity)} {p.unit} (default min(capacidade, disponível))
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* encaixe por escola — oculto por padrão */}
              {p.schools.length > 0 && (
                <Collapsible defaultOpen={false}>
                  <div className="rounded-lg border">
                    <CollapsibleTrigger className="w-full flex items-center gap-2 px-3 py-2 text-left">
                      <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                        Encaixe — {p.schools.length} escolas por fornecedor inteiro
                      </span>
                      <span className="text-[11px] text-muted-foreground">(abrir para trocar à mão)</span>
                      <ChevronDown className="w-4 h-4 text-muted-foreground ml-auto" />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="px-3 pb-3 space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {p.schools.map((sc, schoolIdx) => {
                            const sup = p.suppliers[sc.supplierKey];
                            const others = p.suppliers.map((x, xi) => ({ x, xi })).filter(({ xi }) => xi !== sc.supplierKey);
                            return (
                              <div key={sc.schoolId} className="inline-flex items-center rounded-lg border bg-card pl-2.5 h-8 text-xs overflow-hidden">
                                <span className="max-w-[10rem] truncate font-medium">{sc.schoolName}</span>
                                <span className="mx-1.5 tabular-nums text-muted-foreground">{fmtQty(sc.quantity)}</span>
                                {others.length > 0 ? (
                                  <select
                                    value={sc.supplierKey}
                                    onChange={(e) => moveSchool(pi, schoolIdx, Number(e.target.value))}
                                    className={cn(
                                      "h-8 border-0 rounded-r-lg pl-2 pr-1 text-[11px] font-semibold outline-none cursor-pointer",
                                      sc.manual ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"
                                    )}
                                  >
                                    <option value={sc.supplierKey}>{sup?.supplierName.split(" ")[0]}{sc.manual ? " ✎" : ""}</option>
                                    {others.map(({ x, xi }) => (
                                      <option key={xi} value={xi}>{x.supplierName.split(" ")[0]}</option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="h-8 grid place-items-center px-2 rounded-r-lg bg-primary/10 text-primary text-[11px] font-semibold">
                                    {sup?.supplierName.split(" ")[0]}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                          <Leaf className="w-3 h-3" /> rodízio automático: quem saiu com um fornecedor na última semana troca agora.
                        </div>
                      </div>
                    </CollapsibleContent>
                  </div>
                </Collapsible>
              )}
            </CardContent>
          </Card>
        );
      })}

      {/* barra de ação */}
      <div className="fixed bottom-0 inset-x-0 lg:left-[240px] border-t bg-card/95 backdrop-blur px-4 py-3 z-30 flex items-center gap-3">
        <div className="text-xs text-muted-foreground">
          {totalOverflow > 0 ? "Há cotas excedidas — a escola entra inteira mesmo assim (avisado no pedido)." : "Cotas equilibradas com rodízio."}
          {dirty && " · alterações não confirmadas"}
        </div>
        <div className="ml-auto flex gap-2">
          {dirty && (
            <Button variant="outline" onClick={load}>
              <RefreshCw className="w-4 h-4" /> Recalcular
            </Button>
          )}
          <Button disabled={busy || plan.every((p) => p.suppliers.length === 0)} onClick={() => setConfirmOpen(true)}>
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
              Gera os pedidos por fornecedor (A4){data.jaDistribuido ? " como REV" : ""} e as guias de despacho do CD.
              A semana passa para <b>enviada</b>.
            </DialogDescription>
          </DialogHeader>
          <div className="text-sm space-y-1.5 max-h-52 overflow-y-auto thin-scroll">
            {plan.filter((p) => p.suppliers.length > 0).map((p) => (
              <div key={p.productId} className="flex items-center gap-2">
                <span className="flex-1 truncate">{p.productName}</span>
                <span className="text-muted-foreground tabular-nums text-xs">
                  {p.suppliers.map((s) => `${s.supplierName.split(" ")[0]}: ${fmtQty(s.used)}`).join(" · ")}
                </span>
              </div>
            ))}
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
