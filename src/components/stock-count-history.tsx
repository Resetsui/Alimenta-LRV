"use client";

// ─── Histórico das contagens + correção + ajuste manual (v0.56) ─────────────
// Três peças da tela Estoque CD:
//   · StockCountHistory      — a lista de todas as contagens (consultável);
//   · StockCountDetailDialog — contado × sistema × comprometido, item a item, e
//                              o botão que leva o estoque ao valor contado;
//   · ManualAdjustDialog     — o ajuste manual avulso, de USO EXCEPCIONAL.
// A correção é sensível porque pode haver item comprometido (reservado para
// semana fechada) ainda não despachado: se o contado fica abaixo do
// comprometido, nada é aplicado sem confirmação explícita.
// v0.6.12 — "Corrigir para o contado" (por item e em lote) e o Ajuste manual
// ficam SOMENTE no Adm: reescrevem o saldo físico sem nota. O servidor também
// barra (POST /api/stock/contagem) — aqui só escondemos o botão de quem não
// pode usá-lo.

import { useCallback, useEffect, useState } from "react";
import { api, fmtQty } from "@/store/app-store";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ProductCombobox } from "@/components/product-combobox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle, ClipboardList, LoaderCircle, Play, Search, X } from "lucide-react";
import { NutritionistLoader } from "@/components/nutritionist-loader";
import { EmptyIllustration } from "@/components/empty-illustration";
import { MilestoneCheck } from "@/components/milestone-check";
import { normalizeSearch } from "@/lib/dashboard-pulse";
import type { AvisoNegativo, ContagemItemView, ContagemLista, ContagemView } from "@/lib/contagem";
import { dtPt, toCount, type StockRowLite } from "@/components/stock-count-dialog";

const STATUS_CLS: Record<string, string> = {
  EM_ANDAMENTO: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  CONCLUIDA: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  CANCELADA: "bg-muted text-muted-foreground line-through",
};
const STATUS_TXT: Record<string, string> = { EM_ANDAMENTO: "em andamento", CONCLUIDA: "concluída", CANCELADA: "cancelada" };

// ─── lista (histórico) ───────────────────────────────────────────────────────
export function StockCountHistory({ contagens, onDetalhe, onContinuar, canMove }: {
  contagens: ContagemLista | null;
  onDetalhe: (c: ContagemView) => void;
  onContinuar: (c: ContagemView) => void;
  canMove: boolean;
}) {
  const linhas = [...(contagens?.atual ? [contagens.atual] : []), ...(contagens?.historico ?? [])];
  return (
    <div className="surface-panel rounded-2xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-border/80 bg-muted/20 flex items-center gap-2">
        <ClipboardList className="w-4 h-4 text-primary" />
        <h3 className="text-sm font-bold tracking-tight">Contagens físicas</h3>
        <span className="font-mono text-xs text-muted-foreground ml-auto tabular-nums">{linhas.length}</span>
      </div>
      <div>
        {linhas.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            Nenhuma contagem registrada ainda.
          </div>
        ) : (
          <div className="overflow-auto thin-scroll max-h-80">
            <table className="text-sm tabular-nums w-full" style={{ minWidth: 760 }}>
              <thead className="sticky top-0 bg-muted">
                <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="text-left px-4 py-2">Contagem</th>
                  <th className="text-left px-2 py-2">Situação</th>
                  <th className="text-left px-2 py-2">Iniciada</th>
                  <th className="text-left px-2 py-2">Concluída</th>
                  <th className="text-right px-2 py-2">Itens contados</th>
                  <th className="text-right px-2 py-2">Diferenças</th>
                  <th className="text-left px-2 py-2">Correção</th>
                  <th className="text-right px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {linhas.map((c) => (
                  <tr key={c.id} className="border-b last:border-0">
                    <td className="px-4 py-1.5 font-semibold">nº {c.number}</td>
                    <td className="px-2 py-1.5"><Badge variant="secondary" className={cn("text-[10px]", STATUS_CLS[c.status])}>{STATUS_TXT[c.status] ?? c.status}</Badge></td>
                    <td className="px-2 py-1.5 text-xs">{dtPt(c.startedAt)}<span className="block text-[10px] text-muted-foreground">{c.startedByName}</span></td>
                    <td className="px-2 py-1.5 text-xs">
                      {c.finishedAt ? <>{dtPt(c.finishedAt)}<span className="block text-[10px] text-muted-foreground">{c.finishedByName}</span></> : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-right">{c.contados}</td>
                    <td className={cn("px-2 py-1.5 text-right", c.divergentes > 0 && "font-semibold")}>
                      {c.divergentes}
                      {c.pendentes > 0 && <span className="block text-[10px] text-amber-700 dark:text-amber-400">{c.pendentes} sem corrigir</span>}
                    </td>
                    <td className="px-2 py-1.5 text-xs">
                      {c.status === "CANCELADA" ? "—" : c.divergentes === 0 ? <span className="text-muted-foreground">estoque bateu</span>
                        : c.pendentes === 0 ? <span className="text-emerald-700 dark:text-emerald-400">corrigida</span>
                          : <span className="text-amber-700 dark:text-amber-400">pendente</span>}
                    </td>
                    <td className="px-4 py-1.5 text-right whitespace-nowrap">
                      {canMove && c.status === "EM_ANDAMENTO" && (
                        <Button size="sm" variant="outline" className="h-7 mr-1" onClick={() => onContinuar(c)}><Play className="w-3 h-3" /> Continuar</Button>
                      )}
                      <Button size="sm" variant="ghost" className="h-7" onClick={() => onDetalhe(c)}><Search className="w-3 h-3" /> Detalhes</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── detalhe + correção ──────────────────────────────────────────────────────
export function StockCountDetailDialog({ count, onOpenChange, onCorrigido, canMove, adm }: {
  count: ContagemView | null;
  onOpenChange: (o: boolean) => void;
  onCorrigido: () => void;
  canMove: boolean;
  adm: boolean; // v0.6.12 — corrigir o estoque é só do Adm
}) {
  const [detail, setDetail] = useState<ContagemView | null>(null);
  const [busy, setBusy] = useState(false);
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "diferentes" | "pendentes">("todos");
  // o que vai ser corrigido: null = diálogo fechado; "tudo" = todas as diferenças; senão o productId
  const [alvo, setAlvo] = useState<null | "tudo" | string>(null);
  const [avisos, setAvisos] = useState<AvisoNegativo[] | null>(null);

  const carregar = useCallback(async () => {
    if (!count) return;
    try {
      const r = await api<{ count: ContagemView }>(`/api/stock/contagem?id=${encodeURIComponent(count.id)}`);
      setDetail(r.count);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [count]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setDetail(null);
      setAlvo(null);
      setAvisos(null);
      setBusca("");
      setFiltro("todos");
      if (!alive) return;
      await carregar();
    })();
    return () => { alive = false; };
  }, [carregar]);

  const pendentes = detail?.items?.filter((it) => it.ajustadoPara === null && Math.abs(it.diferenca) >= 0.005) ?? [];
  const alvoItens: ContagemItemView[] = alvo === "tudo" ? pendentes : alvo ? pendentes.filter((it) => it.productId === alvo) : [];
  const negativos = alvoItens.filter((it) => it.contado < it.comprometidoAgora - 0.005);

  const corrigir = async (confirmNeg: boolean) => {
    if (!count || !alvo) return;
    setBusy(true);
    try {
      const r = await api<{ aplicados: number }>("/api/stock/contagem", {
        method: "POST",
        body: JSON.stringify({ acao: "adjust", id: count.id, ...(alvo === "tudo" ? {} : { itens: [alvo] }), ...(confirmNeg ? { confirmNegativo: true } : {}) }),
      });
      toast.success(
        r.aplicados > 0
          ? `Estoque corrigido: ${r.aplicados} ${r.aplicados === 1 ? "item levado" : "itens levados"} ao valor contado.`
          : "Nenhuma diferença nova para corrigir.",
        r.aplicados > 0 ? { icon: <MilestoneCheck size={20} /> } : undefined,
      );
      setAlvo(null); setAvisos(null);
      await carregar();
      onCorrigido();
    } catch (e) {
      const err = e as Error & { data?: { code?: string; warnings?: AvisoNegativo[] } };
      // o servidor achou item que fica abaixo do comprometido: mostra e deixa confirmar
      if (err.data?.code === "AJUSTE_NEGATIVO" && err.data.warnings) { setAvisos(err.data.warnings); return; }
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const listaAvisos: AvisoNegativo[] = avisos ?? negativos.map((it) => ({
    productId: it.productId, produto: it.produto, unit: it.unit, contado: it.contado,
    fisicoAntes: it.fisicoAgora, fisicoDepois: Math.round((it.fisicoAgora + it.diferenca) * 100) / 100,
    comprometido: it.comprometidoAgora,
    disponivelDepois: Math.round((it.fisicoAgora + it.diferenca - it.comprometidoAgora) * 100) / 100,
  }));

  // D5 (v0.58): reabrir contagem concluída — só enquanto NENHUM item tiver
  // tido o estoque corrigido por ela (o servidor também barra)
  const podeReabrir = canMove && detail?.status === "CONCLUIDA"
    && (detail.items?.length ?? 0) > 0
    && (detail.items ?? []).every((it) => it.ajustadoPara === null);

  const reabrir = async () => {
    if (!count) return;
    setBusy(true);
    try {
      const r = await api<{ count: ContagemView }>("/api/stock/contagem", {
        method: "POST", body: JSON.stringify({ acao: "reopen", id: count.id }),
      });
      toast.success(`Contagem nº ${r.count.number} reaberta — voltou para “em andamento”.`);
      onOpenChange(false);
      onCorrigido();
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setBusy(false); }
  };

  const termo = normalizeSearch(busca.trim());
  const todosItens = detail?.items ?? [];
  const itensComDiferenca = todosItens.filter((it) => Math.abs(it.diferenca) >= 0.005);
  const itensVisiveis = todosItens.filter((it) => {
    const diverge = Math.abs(it.diferenca) >= 0.005;
    if (filtro === "diferentes" && !diverge) return false;
    if (filtro === "pendentes" && (!diverge || it.ajustadoPara !== null)) return false;
    if (!termo) return true;
    return normalizeSearch(it.produto).includes(termo) || normalizeSearch(it.category).includes(termo);
  });

  return (
    <Dialog open={count !== null} onOpenChange={(o) => !o && onOpenChange(false)}>
      {/* v0.57 — largura com o prefixo sm: (sem ele valia o sm:max-w-lg do padrão:
          512px para uma tabela de 7 colunas) */}
      <DialogContent className="sm:max-w-[min(64rem,calc(100%-2rem))] max-h-[92vh] flex flex-col p-0 overflow-hidden gap-0 rounded-2xl">
        <div className="px-5 py-4 border-b border-border bg-gradient-to-br from-emerald-950/[0.05] via-transparent to-transparent dark:from-emerald-500/[0.09] shrink-0">
          <DialogHeader className="space-y-1 text-left pr-9">
            <DialogTitle className="flex flex-wrap items-center gap-2.5 text-base font-bold tracking-tight">
              <span className="w-8 h-8 rounded-lg bg-primary/12 text-primary grid place-items-center shrink-0">
                <ClipboardList className="w-4 h-4" />
              </span>
              Contagem física nº {detail?.number ?? count?.number}
              {detail && <Badge variant="secondary" className={cn("text-[10px]", STATUS_CLS[detail.status])}>{STATUS_TXT[detail.status] ?? detail.status}</Badge>}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {detail ? (
                <>
                  Iniciada em {dtPt(detail.startedAt)} por {detail.startedByName}
                  {detail.finishedAt && <> · encerrada em {dtPt(detail.finishedAt)} por {detail.finishedByName}</>}
                  {detail.note && <> · observação: {detail.note}</>}
                </>
              ) : (
                "Consultando os itens registrados e comparando com o estoque atual do CD."
              )}
            </DialogDescription>
          </DialogHeader>
        </div>

        {!detail ? (
          <NutritionistLoader
            label="Carregando contagem…"
            hint="Buscando itens contados e saldos atuais."
            className="min-h-[280px] py-6"
          />
        ) : (
          <>
            <div className="flex-1 min-h-0 flex flex-col p-4 sm:p-5 gap-3">
              <div className="grid grid-cols-3 divide-x divide-border border border-border rounded-xl text-center bg-card shrink-0">
                <div className="py-2.5">
                  <div className="font-mono text-lg font-bold tabular-nums leading-none">{detail.contados}</div>
                  <div className="text-[11px] text-muted-foreground mt-1">Itens contados</div>
                </div>
                <div className="py-2.5">
                  <div className={cn("font-mono text-lg font-bold tabular-nums leading-none", detail.divergentes > 0 && "text-amber-700 dark:text-amber-400")}>{detail.divergentes}</div>
                  <div className="text-[11px] text-muted-foreground mt-1">Com diferença</div>
                </div>
                <div className="py-2.5">
                  <div className={cn("font-mono text-lg font-bold tabular-nums leading-none", detail.pendentes > 0 && "text-amber-700 dark:text-amber-400")}>{detail.pendentes}</div>
                  <div className="text-[11px] text-muted-foreground mt-1">Sem correção</div>
                </div>
              </div>

              {/* Busca + filtro rápido */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="relative flex-1 min-w-48">
                  <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Filtrar item contado…"
                    className="pl-8 pr-8 h-9"
                  />
                  {busca && (
                    <button
                      type="button"
                      aria-label="Limpar busca"
                      onClick={() => setBusca("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="inline-flex items-center rounded-lg border border-border bg-muted/35 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFiltro("todos")}
                    className={cn(
                      "h-8 px-2.5 rounded-md font-medium transition-colors tabular-nums",
                      filtro === "todos" ? "bg-card text-foreground shadow-xs font-semibold" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Todos ({todosItens.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFiltro("diferentes")}
                    className={cn(
                      "h-8 px-2.5 rounded-md font-medium transition-colors tabular-nums",
                      filtro === "diferentes" ? "bg-card text-amber-700 dark:text-amber-400 shadow-xs font-semibold" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Diferenças ({itensComDiferenca.length})
                  </button>
                  {pendentes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFiltro("pendentes")}
                      className={cn(
                        "h-8 px-2.5 rounded-md font-medium transition-colors tabular-nums",
                        filtro === "pendentes" ? "bg-card text-amber-700 dark:text-amber-400 shadow-xs font-semibold" : "text-amber-700 dark:text-amber-400 hover:bg-amber-500/10",
                      )}
                    >
                      Pendentes ({pendentes.length})
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-auto thin-scroll border border-border rounded-xl min-h-0 flex-1 bg-card">
                <table className="text-sm tabular-nums w-full" style={{ minWidth: 820 }}>
                  <thead className="sticky top-0 bg-muted/95 backdrop-blur-xs z-10">
                    <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="text-left px-3 py-2">Produto</th>
                      <th className="text-right px-2 py-2">Contado</th>
                      <th className="text-right px-2 py-2" title="Físico do sistema quando o item foi contado">Sistema na contagem</th>
                      <th className="text-right px-2 py-2">Diferença</th>
                      <th className="text-right px-2 py-2" title="Reservado para escolas, ainda não despachado">Comprometido</th>
                      <th className="text-right px-2 py-2" title="Físico do sistema agora">Sistema agora</th>
                      <th className="text-left px-3 py-2">Correção</th>
                    </tr>
                  </thead>
                  <tbody>
                    {itensVisiveis.map((it) => {
                      const diverge = Math.abs(it.diferenca) >= 0.005;
                      const mudou = Math.abs(it.fisicoAgora - it.sistema) >= 0.005;
                      const abaixo = it.contado < it.comprometidoAgora - 0.005;
                      return (
                        <tr key={it.productId} className="border-b border-border/60 last:border-0 hover:bg-muted/20 transition-colors">
                          {/* sem nowrap: nome comprido quebra a linha em vez de empurrar a tabela para o lado */}
                          <td className="px-3 py-1.5 font-medium min-w-44">{it.produto} <span className="text-xs text-muted-foreground font-normal">{it.unit}</span></td>
                          <td className="px-2 py-1.5 text-right font-semibold">{fmtQty(it.contado)}</td>
                          <td className="px-2 py-1.5 text-right">{fmtQty(it.sistema)}</td>
                          <td className={cn("px-2 py-1.5 text-right font-semibold", diverge && it.diferenca < 0 && "text-red-600 dark:text-red-400", diverge && it.diferenca > 0 && "text-emerald-700 dark:text-emerald-400", !diverge && "text-muted-foreground font-normal")}>
                            {!diverge ? "igual" : `${it.diferenca > 0 ? "+" : "−"}${fmtQty(Math.abs(it.diferenca))}`}
                          </td>
                          <td className="px-2 py-1.5 text-right text-amber-700 dark:text-amber-400">
                            {it.comprometidoAgora > 0.005 ? fmtQty(it.comprometidoAgora) : "—"}
                            {abaixo && <AlertTriangle className="inline w-3.5 h-3.5 ml-1" aria-label="contado abaixo do comprometido" />}
                          </td>
                          <td className={cn("px-2 py-1.5 text-right", mudou && "text-sky-700 dark:text-sky-400")} title={mudou ? "Houve movimento neste item depois da contagem: a correção aplica só a diferença." : undefined}>
                            {fmtQty(it.fisicoAgora)}{mudou && <span className="block text-[10px] font-normal">mudou desde a contagem</span>}
                          </td>
                          <td className="px-3 py-1.5 text-xs whitespace-nowrap">
                            {it.ajustadoPara !== null ? (
                              <span className="text-emerald-700 dark:text-emerald-400">
                                corrigido para {fmtQty(it.ajustadoPara)}{it.ajustadoEm && <span className="block text-[10px] font-normal">{dtPt(it.ajustadoEm)} · {it.ajustadoPor}</span>}
                              </span>
                            ) : diverge && adm && detail.status === "CONCLUIDA" ? (
                              <Button size="sm" variant="outline" className="h-7" onClick={() => { setAvisos(null); setAlvo(it.productId); }}>Corrigir para o contado</Button>
                            ) : diverge ? (
                              <span className="text-muted-foreground">{detail.status === "EM_ANDAMENTO" ? "conclua para corrigir" : adm ? "—" : "correção pelo Adm"}</span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {itensVisiveis.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-6 py-10 text-center">
                          <EmptyIllustration variant={todosItens.length === 0 ? "clipboard" : "search"} className="w-16 h-16 mb-2" />
                          <p className="text-sm font-medium text-foreground">
                            {todosItens.length === 0
                              ? "Nenhum item contado nesta contagem"
                              : "Nenhum item corresponde ao filtro atual"}
                          </p>
                          {(busca || filtro !== "todos") && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="mt-3 h-8 text-xs"
                              onClick={() => { setBusca(""); setFiltro("todos"); }}
                            >
                              Mostrar todos os itens
                            </Button>
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-border bg-muted/25 flex flex-wrap items-center gap-2 shrink-0">
              <p className="text-[11px] text-muted-foreground flex-1 min-w-48">
                A correção aplica a <b>diferença</b> (contado − sistema) sobre o saldo atual e nunca mexe no comprometido.
                {!adm && " Corrigir é função do Adm."}
              </p>
              {podeReabrir && (
                <Button size="sm" variant="outline" onClick={() => void reabrir()} disabled={busy}>
                  Reabrir contagem
                </Button>
              )}
              {adm && detail.status === "CONCLUIDA" && pendentes.length > 0 && (
                <Button size="sm" onClick={() => { setAvisos(null); setAlvo("tudo"); }}>
                  Corrigir todas as diferenças ({pendentes.length})
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>

      {/* confirmação da correção — vira aviso quando há item abaixo do comprometido */}
      <Dialog open={alvo !== null} onOpenChange={(o) => { if (!o && !busy) { setAlvo(null); setAvisos(null); } }}>
        <DialogContent className="sm:max-w-[min(32rem,calc(100%-2rem))] max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {listaAvisos.length > 0 && <AlertTriangle className="w-5 h-5 text-amber-600" />}
              {listaAvisos.length > 0 ? "Atenção: item contado abaixo do comprometido" : "Corrigir o estoque para o valor contado?"}
            </DialogTitle>
            <DialogDescription>
              {alvoItens.length === 0 && avisos === null
                ? "Nada a corrigir nestes itens."
                : `${alvoItens.length || avisos?.length || 0} ${alvoItens.length === 1 ? "item será levado" : "itens serão levados"} ao valor contado.`}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-56 overflow-y-auto thin-scroll divide-y text-sm">
            {alvoItens.map((it) => (
              <div key={it.productId} className="flex items-center justify-between gap-3 py-1.5">
                <span className="font-medium truncate">{it.produto}</span>
                <span className="tabular-nums text-xs whitespace-nowrap text-muted-foreground">
                  sistema {fmtQty(it.fisicoAgora)} → <b className="text-foreground">{fmtQty(Math.round((it.fisicoAgora + it.diferenca) * 100) / 100)}</b> {it.unit}
                </span>
              </div>
            ))}
          </div>
          {listaAvisos.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 space-y-1">
              <p className="font-semibold">O valor contado é menor que o comprometido com as escolas:</p>
              {listaAvisos.map((a) => (
                <p key={a.productId}>
                  <b>{a.produto}</b>: será {fmtQty(a.fisicoDepois)} {a.unit}, mas há {fmtQty(a.comprometido)} {a.unit} reservados — disponível depois: <b>{fmtQty(a.disponivelDepois)}</b>.
                </p>
              ))}
              <p>Vai faltar mercadoria para as semanas fechadas. Confirme só se a contagem estiver certa.</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setAlvo(null); setAvisos(null); }} disabled={busy}>Agora não</Button>
            <Button
              variant={listaAvisos.length > 0 ? "outline" : "default"}
              className={cn(listaAvisos.length > 0 && "border-amber-500 text-amber-700 dark:text-amber-400 hover:bg-amber-500/10")}
              onClick={() => void corrigir(listaAvisos.length > 0)}
              disabled={busy || (alvoItens.length === 0 && avisos === null)}
            >
              {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
              {listaAvisos.length > 0 ? "Corrigir mesmo assim" : "Corrigir"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}

// ─── ajuste manual (USO EXCEPCIONAL) ─────────────────────────────────────────
export function ManualAdjustDialog({ open, onOpenChange, produtos, onAjustado }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  produtos: StockRowLite[];
  onAjustado: () => void;
}) {
  const [productId, setProductId] = useState("");
  const [novo, setNovo] = useState("");
  const [motivo, setMotivo] = useState("");
  const [ciente, setCiente] = useState(false);
  const [busy, setBusy] = useState(false);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setProductId("");
      setNovo("");
      setMotivo("");
      setCiente(false);
    }
  }

  const p = produtos.find((x) => x.id === productId);
  const v = toCount(novo);
  const para = typeof v === "number" ? v : null;
  const delta = p && para !== null ? Math.round((para - p.physical) * 100) / 100 : null;
  const negativo = p && para !== null && para - p.committed < -0.005;

  const enviar = async () => {
    if (!p) return toast.error("Escolha o produto");
    if (para === null || v === undefined) return toast.error("Informe o novo estoque físico (0 ou mais)");
    if (delta === 0) return toast.error(`O estoque físico de ${p.name} já é ${fmtQty(p.physical)} ${p.unit} — nada a ajustar`);
    if (motivo.trim().length < 3) return toast.error("Descreva o motivo do ajuste (mínimo 3 letras)");
    setBusy(true);
    try {
      await api("/api/stock/contagem", {
        method: "POST",
        body: JSON.stringify({ acao: "manual", productId, novoFisico: para, motivo, ...(negativo ? { confirmNegativo: true } : {}) }),
      });
      toast.success(`Ajuste manual registrado: ${p.name} de ${fmtQty(p.physical)} para ${fmtQty(para)} ${p.unit}.`);
      onOpenChange(false);
      onAjustado();
    } catch (e) {
      const err = e as Error & { data?: { code?: string } };
      toast.error(err.data?.code === "AJUSTE_NEGATIVO" ? "O novo valor fica abaixo do comprometido — marque a confirmação e tente de novo." : err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onOpenChange(false)}>
      <DialogContent className="sm:max-w-[min(30rem,calc(100%-2rem))] max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0 rounded-2xl">
        <div className="px-6 py-4 border-b border-border bg-gradient-to-br from-amber-500/[0.09] via-transparent to-transparent shrink-0">
          <DialogHeader className="space-y-1 text-left pr-8">
            <DialogTitle className="flex items-center gap-2.5 text-base font-bold tracking-tight">
              <span className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-400 grid place-items-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </span>
              Ajuste manual de saldo
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Define diretamente o estoque físico de um item.
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-6 space-y-4">
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
            <p className="font-semibold">Uso excepcional.</p>
            <p className="mt-0.5 leading-relaxed">
              O ajuste manual muda o saldo sem contar e sem nota fiscal, e fica na auditoria com o motivo. Use só quando não
              der para corrigir por uma <b>contagem física</b> (ex.: lançamento antigo errado). No dia a dia do CD, prefira
              Contagem física, Entrada, Perda/baixa ou Devolução.
            </p>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Produto</Label>
              {/* v0.63 — seletor com busca (era só rolagem) */}
              <ProductCombobox value={productId} onChange={setProductId} products={produtos} />
            </div>
            {p && (
              <div className="grid grid-cols-3 divide-x divide-border border border-border rounded-xl text-center text-xs bg-card">
                <div className="py-2"><div className="text-muted-foreground">físico</div><div className="font-mono font-semibold tabular-nums mt-0.5">{fmtQty(p.physical)}</div></div>
                <div className="py-2"><div className="text-muted-foreground">comprometido</div><div className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">{fmtQty(p.committed)}</div></div>
                <div className="py-2"><div className="text-muted-foreground">disponível</div><div className="font-mono font-semibold tabular-nums mt-0.5">{fmtQty(p.physical - p.committed)}</div></div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Novo estoque físico {p && <span className="text-muted-foreground font-normal">(em {p.unit})</span>}</Label>
              <Input
                type="text" inputMode="decimal" className="qty-input h-10"
                value={novo} onChange={(e) => setNovo(e.target.value)} placeholder="0"
              />
              {p && para !== null && delta !== null && delta !== 0 && (
                <p className="text-xs text-muted-foreground tabular-nums">
                  de {fmtQty(p.physical)} para <b className="text-foreground">{fmtQty(para)}</b> ({delta > 0 ? "+" : "−"}{fmtQty(Math.abs(delta))})
                  {" "}· disponível depois: <b className={negativo ? "text-destructive" : "text-foreground"}>{fmtQty(para - p.committed)}</b>
                </p>
              )}
            </div>
            {negativo && (
              <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <Checkbox
                  id="ciente-negativo" className="mt-0.5" checked={ciente} onCheckedChange={(v) => setCiente(v === true)}
                />
                <label htmlFor="ciente-negativo" className="cursor-pointer">
                  O novo valor fica abaixo do comprometido ({fmtQty(p?.committed ?? 0)} {p?.unit} reservados para escolas). Confirmo que a contagem está certa e
                  assumo que vai faltar mercadoria para as semanas fechadas.
                </label>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Motivo do ajuste (obrigatório — vai para a auditoria)</Label>
              <Textarea rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: saldo inicial lançado errado em 10/03" />
            </div>
          </div>
        </div>

        <DialogFooter className="px-6 py-3.5 border-t border-border bg-muted/25 shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={() => void enviar()} disabled={busy || (negativo && !ciente)}>
            {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
            {negativo ? "Aplicar mesmo assim" : "Aplicar ajuste"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
