"use client";

import { useState } from "react";
import { api, fmtQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Info,
  LoaderCircle,
  Lock,
  PackageX,
  School,
  ShieldCheck,
} from "lucide-react";
import { MilestoneCheck } from "@/components/milestone-check";

interface CloseCheck {
  deficits: {
    name: string;
    unit: string;
    total: number;
    balance: number;
    deficit: number;
    isStockable: boolean;
  }[];
  semLicitacao: { name: string; unit: string; total: number }[];
  escolasSemLancamento: { name: string }[];
  escolasNaoConferidas: {
    schoolId: string;
    name: string;
    itens: number;
    conferidos: number;
    divergentes: number;
    naoConferidos: number;
  }[];
  escolasComLancamento: number;
  itens: number;
  warnings: number;
}

export function CloseWeekDialog({
  weekId,
  label,
  open,
  onOpenChange,
  onClosed,
  onGoConference,
}: {
  weekId: string;
  label: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onClosed: () => void;
  /** Atalho opcional para abrir a conferência (ou direto na escola clicada) quando o fechamento estiver bloqueado */
  onGoConference?: (schoolId?: string) => void;
}) {
  const [check, setCheck] = useState<CloseCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [openWeekId, setOpenWeekId] = useState("");
  const [prevOpen, setPrevOpen] = useState(false);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setOpenWeekId(weekId);
      setCheck(null);
    }
  }

  const attempt = async (acknowledge: boolean) => {
    if (!openWeekId) return;
    setBusy(true);
    try {
      const r = await api<{
        ok?: boolean;
        requiresAck?: boolean;
        check?: CloseCheck;
        reservas?: number;
      }>("/api/weeks", {
        method: "POST",
        body: JSON.stringify({ action: "close", weekId: openWeekId, acknowledge }),
      });
      if (r.requiresAck && r.check) {
        setCheck(r.check);
      } else if (r.ok) {
        toast.success(
          `Semana fechada — ${r.reservas ?? 0} reservas de estoque criadas`,
          { icon: <MilestoneCheck size={20} /> },
        );
        onOpenChange(false);
        onClosed();
      }
    } catch (e) {
      const msg = (e as Error).message ?? "";
      if (/não está aberta/i.test(msg)) {
        toast.info("Esta semana já estava fechada — atualizando…");
        onOpenChange(false);
        onClosed();
      } else {
        toast.error(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const blocked = check ? check.escolasNaoConferidas.length > 0 : false;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[min(38rem,calc(100%-2rem))] max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0 rounded-2xl">
        {/* Cabeçalho unificado */}
        <div
          className={cn(
            "px-6 py-4 border-b border-border shrink-0",
            blocked
              ? "bg-gradient-to-br from-destructive/[0.08] via-transparent to-transparent"
              : check
                ? "bg-gradient-to-br from-amber-500/[0.09] via-transparent to-transparent"
                : "bg-gradient-to-br from-emerald-950/[0.05] via-transparent to-transparent dark:from-emerald-500/[0.09]",
          )}
        >
          <DialogHeader className="space-y-1 text-left pr-8">
            <DialogTitle className="flex items-center gap-2.5 text-base font-bold tracking-tight">
              <span
                className={cn(
                  "w-8 h-8 rounded-lg grid place-items-center shrink-0",
                  blocked
                    ? "bg-destructive/12 text-destructive"
                    : check
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                      : "bg-primary/12 text-primary",
                )}
              >
                {blocked ? (
                  <ShieldCheck className="w-4 h-4" />
                ) : check ? (
                  <AlertTriangle className="w-4 h-4" />
                ) : (
                  <Lock className="w-4 h-4" />
                )}
              </span>
              {blocked
                ? "Conferência pendente"
                : check
                  ? "Revisar avisos antes de fechar"
                  : `Fechar ${label}?`}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {blocked
                ? "Todas as escolas com lançamento precisam concluir a 2ª digitação cega antes do fechamento."
                : check
                  ? "Revise os pontos abaixo antes de confirmar a reserva do estoque."
                  : "Reserva os itens estocáveis no CD e libera a etapa de distribuição."}
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-6 space-y-4">
          {!check && (
            <div className="rounded-xl border border-border/80 bg-muted/25 px-4 py-3 text-xs text-muted-foreground leading-relaxed flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <span>
                A verificação de saldos, licitações e conferência das escolas é executada
                automaticamente antes de concluir o fechamento.
              </span>
            </div>
          )}

          {check && (
            <>
              {/* Resumo em barra limpa com divisórias */}
              <div className="grid grid-cols-3 divide-x divide-border rounded-xl border border-border bg-card text-center overflow-hidden">
                <div className="px-3 py-2.5">
                  <div className="font-mono text-lg font-bold tabular-nums leading-none">
                    {check.escolasComLancamento}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-1">Escolas</div>
                </div>
                <div className="px-3 py-2.5">
                  <div className="font-mono text-lg font-bold tabular-nums leading-none">
                    {check.itens}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-1">Itens</div>
                </div>
                <div className="px-3 py-2.5">
                  <div
                    className={cn(
                      "font-mono text-lg font-bold tabular-nums leading-none",
                      check.warnings > 0
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-emerald-700 dark:text-emerald-400",
                    )}
                  >
                    {check.warnings}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-1">Avisos</div>
                </div>
              </div>

              {/* Bloqueio: escolas sem conferência — lista completa com atalho */}
              {check.escolasNaoConferidas.length > 0 && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/[0.05] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-destructive flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      {check.escolasNaoConferidas.length}{" "}
                      {check.escolasNaoConferidas.length === 1
                        ? "escola sem conferência"
                        : "escolas sem conferência"}{" "}
                      — bloqueia o fechamento
                    </div>
                  </div>
                  <div className="max-h-48 overflow-y-auto thin-scroll rounded-lg border border-destructive/20 bg-card divide-y divide-border/60">
                    {check.escolasNaoConferidas.map((s) => (
                      <div
                        key={s.schoolId}
                        className="px-3 py-2 flex items-center gap-2 text-xs"
                      >
                        <span className="font-medium text-foreground truncate flex-1">
                          {s.name}
                        </span>
                        {s.divergentes > 0 ? (
                          <span className="text-destructive font-semibold font-mono tabular-nums shrink-0">
                            {s.divergentes}{" "}
                            {s.divergentes === 1 ? "divergência" : "divergências"}
                          </span>
                        ) : (
                          <span className="text-muted-foreground font-mono tabular-nums shrink-0">
                            {s.conferidos}/{s.itens} conferidos
                          </span>
                        )}
                        {onGoConference && (
                          <button
                            type="button"
                            onClick={() => onGoConference(s.schoolId)}
                            className="ml-1 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-primary hover:bg-primary/10 transition-colors shrink-0 cursor-pointer"
                          >
                            Conferir
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Aviso: itens acima do saldo — leitura clara Pedido / Saldo / Falta */}
              {check.deficits.length > 0 && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {check.deficits.length}{" "}
                    {check.deficits.length === 1
                      ? "item acima do saldo"
                      : "itens acima do saldo"}
                  </div>
                  <div className="max-h-44 overflow-y-auto thin-scroll rounded-lg border border-amber-500/20 bg-card divide-y divide-border/60">
                    {check.deficits.map((d) => (
                      <div
                        key={d.name}
                        className="px-3 py-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs"
                      >
                        <span className="font-medium text-foreground truncate min-w-0">
                          {d.name}
                        </span>
                        <div className="flex items-baseline gap-2.5 font-mono tabular-nums shrink-0 ml-auto">
                          <span className="text-muted-foreground">
                            Pedido <strong className="text-foreground">{fmtQty(d.total)}</strong>
                          </span>
                          <span className="text-muted-foreground">
                            Saldo {d.isStockable ? "CD" : "fornec."}{" "}
                            <strong className="text-foreground">{fmtQty(d.balance)}</strong>{" "}
                            {d.unit}
                          </span>
                          <span className="font-semibold text-amber-700 dark:text-amber-400">
                            Falta {fmtQty(d.deficit)} {d.unit}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Aviso: itens sem fornecedor licitado */}
              {check.semLicitacao.length > 0 && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <PackageX className="w-3.5 h-3.5 shrink-0" />
                    {check.semLicitacao.length}{" "}
                    {check.semLicitacao.length === 1
                      ? "item sem fornecedor licitado"
                      : "itens sem fornecedor licitado"}
                  </div>
                  <div className="max-h-36 overflow-y-auto thin-scroll rounded-lg border border-amber-500/20 bg-card divide-y divide-border/60">
                    {check.semLicitacao.map((d) => (
                      <div
                        key={d.name}
                        className="px-3 py-1.5 text-xs flex items-baseline justify-between gap-2"
                      >
                        <span className="font-medium truncate">{d.name}</span>
                        <span className="text-muted-foreground font-mono tabular-nums shrink-0">
                          {fmtQty(d.total)} {d.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Informativo: escolas sem lançamento */}
              {check.escolasSemLancamento.length > 0 && (
                <div className="rounded-xl border border-border/80 bg-muted/20 p-3.5 space-y-1.5">
                  <div className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                    <School className="w-3.5 h-3.5 shrink-0" />
                    {check.escolasSemLancamento.length}{" "}
                    {check.escolasSemLancamento.length === 1
                      ? "escola sem lançamento"
                      : "escolas sem lançamento"}
                  </div>
                  <div className="text-xs text-muted-foreground leading-relaxed max-h-24 overflow-y-auto thin-scroll">
                    {check.escolasSemLancamento.map((s) => s.name).join(" · ")}
                  </div>
                </div>
              )}

              {check.warnings === 0 &&
                check.escolasSemLancamento.length === 0 &&
                check.escolasNaoConferidas.length === 0 && (
                  <div className="rounded-xl border border-emerald-600/30 bg-emerald-600/[0.08] px-3.5 py-2.5 flex items-center gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    <Info className="w-4 h-4 shrink-0" /> Nenhum aviso encontrado — pronto
                    para fechar.
                  </div>
                )}
            </>
          )}
        </div>

        <DialogFooter className="px-6 py-3.5 border-t border-border bg-muted/25 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Voltar
          </Button>
          {blocked && onGoConference ? (
            <Button
              type="button"
              onClick={() => onGoConference()}
              disabled={busy}
              className="gap-1.5"
            >
              Ir para conferência
              <ArrowRight className="w-4 h-4" />
            </Button>
          ) : (
            <Button
              type="button"
              onClick={() => attempt(!!check)}
              disabled={busy || blocked}
            >
              {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
              {check
                ? blocked
                  ? "Conferir escolas primeiro"
                  : check.warnings > 0
                    ? `Fechar mesmo assim (${check.warnings} ${check.warnings === 1 ? "aviso" : "avisos"})`
                    : "Confirmar fechamento"
                : "Fechar semana"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
