"use client";

import { useEffect, useState } from "react";
import { api, useApp, fmtBR } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ArrowRight, AlertTriangle, Boxes, Truck, PencilLine, Split, Printer,
  CheckCircle2, Clock, Link2, LoaderCircle,
} from "lucide-react";

interface LiveWeek {
  id: string; label: string; status: string; closeDue: string; closeLate: boolean;
  dispatchFrom: string | null; dispatchTo: string | null; deliveryDate: string | null; note: string | null;
}
interface Pend { kind: string; label: string; weekId?: string }
interface AlertStock { name: string; available: number; unit: string }

const STATUS_BADGE: Record<string, { txt: string; cls: string }> = {
  ABERTA: { txt: "em lançamento", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  FECHADA: { txt: "fechada", cls: "bg-primary/15 text-primary" },
  ENVIADA: { txt: "enviada", cls: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400" },
};

export function DashboardView() {
  const me = useApp((s) => s.me);
  const setView = useApp((s) => s.setView);
  const setWeek = useApp((s) => s.setWeek);
  const bumpWeeks = useApp((s) => s.bumpWeeks);
  const [data, setData] = useState<{
    weeks: LiveWeek[]; pendencias: Pend[]; estoqueAlertas: AlertStock[];
    contrato: { status: string; hint: string };
  } | null>(null);
  const [busy, setBusy] = useState("");

  const load = async () => {
    try {
      setData(await api("/api/dashboard"));
    } catch (e) { toast.error((e as Error).message); }
  };
  useEffect(() => { load(); }, []);

  const goWeek = (w: LiveWeek, view: "lancamento" | "distribuicao" | "impressos") => {
    setWeek(w.id, w.label);
    setView(view);
  };

  const closeWeek = async (id: string) => {
    setBusy(id);
    try {
      await api("/api/weeks", { method: "POST", body: JSON.stringify({ action: "close", weekId: id }) });
      toast.success("Semana fechada — estoque reservado");
      bumpWeeks();
      load();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(""); }
  };

  if (!data) {
    return <div className="p-8 grid place-items-center text-muted-foreground"><LoaderCircle className="w-6 h-6 animate-spin" /></div>;
  }

  const vivas = data.weeks.filter((w) => ["ABERTA", "FECHADA"].includes(w.status) || true).slice(0, 6);

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Painel</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Semana por semana — do lançamento ao consumo. {me?.name?.split(" ")[0]}, bem-vindo de volta.
        </p>
      </div>

      {/* Semanas vivas */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Semanas vivas</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {vivas.map((w) => {
            const st = STATUS_BADGE[w.status] ?? STATUS_BADGE.ABERTA;
            return (
              <Card key={w.id} className={cn("relative overflow-hidden", w.closeLate && "border-amber-400/60")}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold tracking-tight">{w.label}</div>
                    <Badge variant="secondary" className={st.cls}>{st.txt}</Badge>
                  </div>
                  <div className="text-xs space-y-1 text-muted-foreground">
                    <div className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      {w.status === "ABERTA" ? (
                        w.closeLate ? (
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">
                            fechamento atrasado — fecha {fmtBR(w.closeDue)}
                          </span>
                        ) : <>fecha <b className="text-foreground">{fmtBR(w.closeDue)}</b> 17h</>
                      ) : (
                        <>fechada em {fmtBR(w.closeDue)}</>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5" />
                      vans {w.dispatchFrom ? `${fmtBR(w.dispatchFrom)} e ${fmtBR(w.dispatchTo ?? w.dispatchFrom)}` : "—"}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      consumo {fmtBR(w.deliveryDate ? new Date(w.deliveryDate) : new Date())} {w.note ? `· ${w.note}` : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {w.status === "ABERTA" && (
                      <Button size="sm" variant="outline" onClick={() => goWeek(w, "lancamento")}>
                        <PencilLine className="w-3.5 h-3.5" /> Lançar
                      </Button>
                    )}
                    {w.status === "ABERTA" && me?.role === "ADMIN" && (
                      <Button size="sm" disabled={busy === w.id} onClick={() => closeWeek(w.id)}>
                        {busy === w.id ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        Fechar
                      </Button>
                    )}
                    {w.status === "FECHADA" && me?.role === "ADMIN" && (
                      <Button size="sm" onClick={() => goWeek(w, "distribuicao")}>
                        <Split className="w-3.5 h-3.5" /> Distribuir
                      </Button>
                    )}
                    {w.status === "ENVIADA" && (
                      <Button size="sm" variant="outline" onClick={() => goWeek(w, "impressos")}>
                        <Printer className="w-3.5 h-3.5" /> Guias e pedidos
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Pendências */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2"><CardTitle className="text-base">Pendências</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {data.pendencias.length === 0 && (
              <p className="text-sm text-muted-foreground">Nada pendente. Tudo no lugar. 🌿</p>
            )}
            {data.pendencias.map((p, i) => (
              <button
                key={i}
                onClick={() => {
                  const w = data.weeks.find((x) => x.id === p.weekId);
                  if (w) goWeek(w, p.kind === "lancamento" ? "lancamento" : p.kind === "distribuir" ? "distribuicao" : "impressos");
                }}
                className="w-full flex items-center gap-3 text-left rounded-lg border px-3 py-2.5 hover:bg-accent/50 transition-colors text-sm"
              >
                {p.kind === "lancamento" && <PencilLine className="w-4 h-4 text-amber-600 shrink-0" />}
                {p.kind === "distribuir" && <Split className="w-4 h-4 text-primary shrink-0" />}
                {p.kind === "despacho" && <Truck className="w-4 h-4 text-emerald-600 shrink-0" />}
                <span className="flex-1">{p.label}</span>
                <ArrowRight className="w-4 h-4 text-muted-foreground" />
              </button>
            ))}
          </CardContent>
        </Card>

        <div className="space-y-4">
          {/* Semáforo contratos */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Link2 className="w-4 h-4" /> Sistema de contratos
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground leading-relaxed">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                <span className="font-medium text-foreground">Aguardando integração</span>
              </div>
              <p className="mt-2">{data.contrato.hint}</p>
            </CardContent>
          </Card>

          {/* Estoque */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Boxes className="w-4 h-4" /> Estoque CD
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-1.5">
              {data.estoqueAlertas.length === 0 ? (
                <p className="text-muted-foreground">Disponível positivo em todos os itens.</p>
              ) : (
                data.estoqueAlertas.map((a) => (
                  <div key={a.name} className="flex items-center gap-2 text-sm">
                    <AlertTriangle className="w-3.5 h-3.5 text-destructive shrink-0" />
                    <span className="flex-1">{a.name}</span>
                    <span className="font-semibold text-destructive">
                      {a.available < 0 ? `${a.available.toLocaleString("pt-BR")} ${a.unit} (a cobrir)` : "esgotado"}
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
