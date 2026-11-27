"use client";

import { useEffect, useState } from "react";
import { api, fmtQty } from "@/store/app-store";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle, CheckCircle2, Info, LoaderCircle, PackageX, School, ShieldCheck } from "lucide-react";

// Fechamento com checagem (v0.2): a 1ª chamada devolve os avisos (déficits,
// sem licitação, escolas sem lançar); o admin vê TUDO e confirma com os olhos abertos.
// v0.4: também mostra o estado da conferência cega (2ª digitação) por escola.
// v0.6.1: escola com lançamento não conferida TRAVA o fechamento (não há
// "fechar mesmo assim" para isso); itens acima do saldo / sem saldo
// (empenho pendente) seguem como aviso contornável.
interface CloseCheck {
  deficits: { name: string; unit: string; total: number; balance: number; deficit: number; isStockable: boolean }[];
  semLicitacao: { name: string; unit: string; total: number }[];
  escolasSemLancamento: { name: string }[];
  escolasNaoConferidas: { schoolId: string; name: string; itens: number; conferidos: number; divergentes: number; naoConferidos: number }[];
  escolasComLancamento: number;
  itens: number;
  warnings: number;
}

export function CloseWeekDialog({
  weekId, label, open, onOpenChange, onClosed,
}: {
  weekId: string; label: string; open: boolean;
  onOpenChange: (o: boolean) => void; onClosed: () => void;
}) {
  const [check, setCheck] = useState<CloseCheck | null>(null);
  const [busy, setBusy] = useState(false);
  // v0.46 — a semana é CAPTURADA na abertura: com a semana ativa sincronizada
  // entre abas (v0.45), trocar a semana num atalho enquanto o diálogo está
  // aberto não pode redirecionar o fechamento para outra semana
  const [openWeekId, setOpenWeekId] = useState("");

  useEffect(() => {
    if (open) {
      setOpenWeekId(weekId);
      setCheck(null);
    }
  }, [open, weekId]);

  const attempt = async (acknowledge: boolean) => {
    if (!openWeekId) return;
    setBusy(true);
    try {
      const r = await api<{ ok?: boolean; requiresAck?: boolean; check?: CloseCheck; reservas?: number }>("/api/weeks", {
        method: "POST",
        body: JSON.stringify({ action: "close", weekId: openWeekId, acknowledge }),
      });
      if (r.requiresAck && r.check) {
        setCheck(r.check); // mostra os avisos — não fechou ainda
      } else if (r.ok) {
        toast.success(`Semana fechada — ${r.reservas ?? 0} reservas de estoque criadas`);
        onOpenChange(false);
        onClosed();
      }
    } catch (e) {
      const msg = (e as Error).message ?? "";
      // auto-correção: a semana JÁ estava fechada (ex.: fechou em outra aba/janela)
      // — em vez de erro, sincroniza a tela e segue o fluxo.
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

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[min(32rem,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {check ? <AlertTriangle className="w-5 h-5 text-amber-500" /> : <CheckCircle2 className="w-5 h-5 text-primary" />}
            {check ? "Fechamento com avisos" : `Fechar ${label}?`}
          </DialogTitle>
          <DialogDescription>
            {check
              ? "O fechamento reserva o estoque agora. Revise os avisos abaixo antes de confirmar — não precisa reabrir depois para procurar erro."
              : "Reserva o estoque dos estocáveis e libera a distribuição para os fornecedores."}
          </DialogDescription>
        </DialogHeader>

        {!check && (
          <div className="text-sm text-muted-foreground">
            Confere lançamentos, saldos e escolas… a checagem roda antes de fechar.
          </div>
        )}

        {check && (
          <div className="space-y-3 max-h-[52vh] overflow-y-auto thin-scroll pr-1">
            {/* resumo */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg border px-2 py-1.5">
                <div className="text-lg font-bold tabular-nums">{check.escolasComLancamento}</div>
                <div className="text-[10px] text-muted-foreground uppercase">escolas lançaram</div>
              </div>
              <div className="rounded-lg border px-2 py-1.5">
                <div className="text-lg font-bold tabular-nums">{check.itens}</div>
                <div className="text-[10px] text-muted-foreground uppercase">itens lançados</div>
              </div>
              <div className={check.warnings > 0 ? "rounded-lg border border-amber-400/60 bg-amber-500/10 px-2 py-1.5" : "rounded-lg border px-2 py-1.5"}>
                <div className="text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">{check.warnings}</div>
                <div className="text-[10px] text-muted-foreground uppercase">avisos</div>
              </div>
            </div>

            {check.deficits.length > 0 && (
              <div className="rounded-lg border border-amber-400/60 bg-amber-500/5 p-3 space-y-1.5">
                <div className="text-xs font-semibold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {check.deficits.length} {check.deficits.length === 1 ? "item acima do saldo" : "itens acima do saldo"} (a cobrir com entrada futura)
                </div>
                {check.deficits.slice(0, 6).map((d) => (
                  <div key={d.name} className="flex items-baseline gap-2 text-xs">
                    <span className="font-medium">{d.name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      pedido {fmtQty(d.total)} · {d.isStockable ? "disp. CD" : "saldo fornec."} {fmtQty(d.balance)} {d.unit}
                    </span>
                    <span className="ml-auto tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                      −{fmtQty(d.deficit)} {d.unit}
                    </span>
                  </div>
                ))}
                {check.deficits.length > 6 && (
                  <div className="text-[11px] text-muted-foreground">+ {check.deficits.length - 6} outros</div>
                )}
              </div>
            )}

            {check.semLicitacao.length > 0 && (
              <div className="rounded-lg border border-amber-400/60 bg-amber-500/5 p-3 space-y-1.5">
                <div className="text-xs font-semibold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                  <PackageX className="w-3.5 h-3.5" />
                  {check.semLicitacao.length} {check.semLicitacao.length === 1 ? "item sem fornecedor licitado" : "itens sem fornecedor licitado"} — não geram pedido
                </div>
                {check.semLicitacao.slice(0, 4).map((d) => (
                  <div key={d.name} className="text-xs">
                    <span className="font-medium">{d.name}</span>{" "}
                    <span className="text-muted-foreground tabular-nums">{fmtQty(d.total)} {d.unit}</span>
                  </div>
                ))}
                {check.semLicitacao.length > 4 && (
                  <div className="text-[11px] text-muted-foreground">+ {check.semLicitacao.length - 4} outros</div>
                )}
              </div>
            )}

            {check.escolasNaoConferidas.length > 0 && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-1.5">
                <div className="text-xs font-semibold text-destructive flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {check.escolasNaoConferidas.length} {check.escolasNaoConferidas.length === 1 ? "escola sem conferência" : "escolas sem conferência"} (2ª digitação) — bloqueia o fechamento
                </div>
                <div className="text-xs text-muted-foreground leading-relaxed">
                  {check.escolasNaoConferidas.slice(0, 6).map((s) => (
                    <span key={s.schoolId} className="inline-flex items-baseline gap-1 mr-3">
                      <span className="font-medium text-foreground">{s.name}</span>
                      {s.divergentes > 0
                        ? <span className="text-destructive font-semibold">{s.divergentes} diverg.</span>
                        : <span>{s.conferidos}/{s.itens} conferidos</span>}
                    </span>
                  ))}
                  {check.escolasNaoConferidas.length > 6 && (
                    <span>+{check.escolasNaoConferidas.length - 6} outras</span>
                  )}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Relance essas escolas no Lançamento e volte para fechar.
                </div>
              </div>
            )}

            {check.escolasSemLancamento.length > 0 && (
              <div className="rounded-lg border p-3 space-y-1.5">
                <div className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                  <School className="w-3.5 h-3.5" />
                  {check.escolasSemLancamento.length} {check.escolasSemLancamento.length === 1 ? "escola sem lançamento" : "escolas sem lançamento"}
                </div>
                <div className="text-xs text-muted-foreground leading-relaxed">
                  {check.escolasSemLancamento.slice(0, 8).map((s) => s.name).join(" · ")}
                  {check.escolasSemLancamento.length > 8 ? ` +${check.escolasSemLancamento.length - 8}` : ""}
                </div>
              </div>
            )}

            {check.warnings === 0 && check.escolasSemLancamento.length === 0 && check.escolasNaoConferidas.length === 0 && (
              <div className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
                <Info className="w-4 h-4" /> Tudo certo — nenhum aviso. Pode fechar tranquilo.
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Voltar</Button>
          <Button
            onClick={() => attempt(!!check)}
            disabled={busy || (check ? check.escolasNaoConferidas.length > 0 : false)}
          >
            {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
            {check
              ? check.escolasNaoConferidas.length > 0
                ? "Conferir as escolas primeiro"
                : check.warnings > 0
                  ? `Fechar mesmo assim (${check.warnings} ${check.warnings === 1 ? "aviso" : "avisos"})`
                  : "Confirmar fechamento"
              : "Fechar a semana"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
