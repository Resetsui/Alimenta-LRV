"use client";

// ─── Contagem física do CD (v0.56) ───────────────────────────────────────────
// O diálogo em que a pessoa conta a prateleira: uma linha por item estocável,
// com o saldo do sistema ao lado e o campo "contado". A contagem NÃO mexe no
// saldo — só registra contado × sistema. A correção é feita depois, no
// detalhe da contagem, com aviso quando o contado fica abaixo do comprometido.
//
// Duas regras de digitação herdadas do bug v0.55 do lançamento (seta para cima
// passando pelas células apagava o conteúdo):
//   · NADA é gravado no blur. O que foi digitado é salvo sozinho (1,2s depois
//     da última tecla), ao fechar e ao concluir — sempre o pacote INTEIRO dos
//     campos ainda não confirmados, por uma fila que não deixa dois envios
//     cruzarem;
//   · Enter / ↓ vai para a linha de baixo e ↑ para a de cima, sem tocar no valor.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, fmtQty } from "@/store/app-store";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle, Check, ClipboardList, LoaderCircle, Search, X } from "lucide-react";
import { CatDot } from "@/lib/cat-tone";
import { normalizeSearch } from "@/lib/dashboard-pulse";
import { EmptyIllustration } from "@/components/empty-illustration";
import { MilestoneCheck } from "@/components/milestone-check";
import type { ContagemView } from "@/lib/contagem";

export interface StockRowLite {
  id: string; name: string; unit: string; category: string;
  physical: number; committed: number;
}

// "" → null (campo apagado: item volta a "não contado"); número ≥ 0 → contado;
// qualquer outra coisa → undefined (inválido: fica vermelho e NÃO é enviado)
export const toCount = (raw: string | undefined): number | null | undefined => {
  const t = (raw ?? "").trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n * 100) / 100;
};

export const dtPt = (iso: string): string =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

interface Linha { id: string; name: string; unit: string; category: string; sistema: number; comprometido: number }

export function StockCountDialog({ open, onOpenChange, countId, produtos, onSaved }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  countId: string | null;
  produtos: StockRowLite[];
  // chamado quando a contagem é concluída ou cancelada (a tela recarrega histórico e saldo)
  onSaved: (v: ContagemView) => void;
}) {
  const [detail, setDetail] = useState<ContagemView | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [obs, setObs] = useState("");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"todos" | "contados" | "diferentes">("todos");
  const [situacao, setSituacao] = useState<"carregando" | "salvando" | "fechando" | "pronto">("carregando");
  // campos digitados que o servidor ainda não confirmou
  const dirty = useRef(new Set<string>());
  const draftsRef = useRef<Record<string, string>>({});
  // fila de salvamento: cada envio espera o anterior terminar — um pacote
  // antigo nunca chega depois de um novo
  const fila = useRef<Promise<unknown>>(Promise.resolve());
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const idRef = useRef<string | null>(null);
  // D8 (v0.58): a observação viaja junto em cada salvamento (o flush roda fora
  // do ciclo do estado — por isso o espelho em ref)
  const obsRef = useRef("");
  // D5 (v0.58): cancelar a contagem daqui de dentro (motivo obrigatório)
  const [cancelando, setCancelando] = useState(false);
  const [motivoCancel, setMotivoCancel] = useState("");

  const digitar = (id: string, v: string) => {
    draftsRef.current = { ...draftsRef.current, [id]: v };
    setDrafts(draftsRef.current);
    dirty.current.add(id);
  };

  const flush = useCallback((): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      const id = idRef.current;
      const chaves = [...dirty.current];
      if (!id || chaves.length === 0) return true;
      for (const k of chaves) dirty.current.delete(k);
      // o inválido fica no campo (vermelho) e não viaja; se for corrigido, volta a entrar na fila
      const itens = chaves.flatMap((productId) => {
        const v = toCount(draftsRef.current[productId]);
        return v === undefined ? [] : [{ productId, contado: v }];
      });
      setSituacao("salvando");
      try {
        const r = await api<{ count: ContagemView }>("/api/stock/contagem", {
          method: "POST", body: JSON.stringify({ acao: "save", id, itens, observacao: obsRef.current }),
        });
        setDetail(r.count);
        return true;
      } catch (e) {
        for (const k of chaves) dirty.current.add(k); // tenta de novo no próximo salvamento
        toast.error((e as Error).message);
        return false;
      } finally {
        setSituacao("pronto");
      }
    };
    const p = fila.current.then(run, run);
    fila.current = p.catch(() => undefined);
    return p;
  }, []);

  // salvamento automático: 1,2s depois da última tecla
  useEffect(() => {
    if (!open || dirty.current.size === 0) return;
    const t = setTimeout(() => { void flush(); }, 1200);
    return () => clearTimeout(t);
  }, [drafts, open, flush]);

  // recarregar a página com campo ainda não salvo: o navegador pergunta
  useEffect(() => {
    const aviso = (e: BeforeUnloadEvent) => { if (dirty.current.size > 0 || situacao === "salvando") e.preventDefault(); };
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [situacao]);

  // abre: traz o que já foi contado nesta contagem
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const id = countId;
    idRef.current = id;
    dirty.current = new Set();
    (async () => {
      setBusca("");
      setFiltro("todos");
      setSituacao("carregando");
      if (!id) return;
      try {
        const r = await api<{ count: ContagemView }>(`/api/stock/contagem?id=${encodeURIComponent(id)}`);
        if (!alive || idRef.current !== r.count.id) return;
        const d: Record<string, string> = {};
        for (const it of r.count.items ?? []) d[it.productId] = fmtQty(it.contado);
        draftsRef.current = d;
        setDrafts(d);
        obsRef.current = r.count.note ?? "";
        setObs(obsRef.current);
        setDetail(r.count);
        setSituacao("pronto");
      } catch (e) {
        if (!alive) return;
        toast.error((e as Error).message);
        onOpenChange(false);
      }
    })();
    return () => { alive = false; };
  }, [open, countId, onOpenChange]);

  // fechar só depois de salvar o que foi digitado (X, Esc e clique fora passam por aqui)
  const fechar = useCallback(async () => {
    if (dirty.current.size > 0) {
      setSituacao("fechando");
      const deBoa = await flush();
      setSituacao("pronto");
      if (!deBoa) { toast.error("Não foi possível salvar o que você digitou — confira a conexão e tente fechar de novo."); return; }
    }
    onOpenChange(false);
  }, [flush, onOpenChange]);

  const concluir = async () => {
    const id = idRef.current;
    if (!id) return;
    setSituacao("fechando");
    if (!(await flush())) { setSituacao("pronto"); return; }
    try {
      const r = await api<{ count: ContagemView }>("/api/stock/contagem", {
        method: "POST", body: JSON.stringify({ acao: "finish", id, observacao: obs }),
      });
      toast.success(`Contagem nº ${r.count.number} concluída — compare com o sistema e corrija o que estiver diferente.`, {
        icon: <MilestoneCheck size={20} />,
      });
      dirty.current = new Set();
      onSaved(r.count);
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSituacao("pronto");
    }
  };

  // D5 (v0.58): cancelar a contagem aberta por engano — motivo obrigatório
  // (vai para a trilha). Antes de cancelar, deixa terminar qualquer salvamento
  // em curso, para não cruzar com a fila.
  const cancelar = async () => {
    const id = idRef.current;
    if (!id || !detail) return;
    setSituacao("fechando");
    await fila.current.catch(() => undefined);
    try {
      await api("/api/stock/contagem", {
        method: "POST", body: JSON.stringify({ acao: "cancel", id, motivo: motivoCancel.trim() }),
      });
      toast.success(`Contagem nº ${detail.number} cancelada.`);
      dirty.current = new Set();
      setCancelando(false);
      onSaved(detail);
    } catch (e) {
      toast.error((e as Error).message);
      setSituacao("pronto");
    }
  };

  // itens na ordem da tela de estoque; item contado que saiu da lista entra no fim
  const linhas = useMemo<Linha[]>(() => {
    const porId = new Map((detail?.items ?? []).map((it) => [it.productId, it]));
    const base: Linha[] = produtos.map((p) => {
      const it = porId.get(p.id);
      return { id: p.id, name: p.name, unit: p.unit, category: p.category, sistema: it?.sistema ?? p.physical, comprometido: it?.comprometido ?? p.committed };
    });
    for (const it of detail?.items ?? []) {
      if (!base.some((b) => b.id === it.productId)) {
        base.push({ id: it.productId, name: it.produto, unit: it.unit, category: it.category, sistema: it.sistema, comprometido: it.comprometido });
      }
    }
    return base;
  }, [produtos, detail]);
  const termo = normalizeSearch(busca.trim());
  const valorDe = (l: Linha): number | null => {
    const v = toCount(drafts[l.id]);
    return typeof v === "number" ? v : null;
  };
  const contados = linhas.map((l) => ({ l, v: valorDe(l) })).filter((x) => x.v !== null);
  const divergentes = contados.filter((x) => Math.abs((x.v as number) - x.l.sistema) >= 0.005);
  const abaixo = contados.filter((x) => (x.v as number) < x.l.comprometido - 0.005);
  const visiveis = linhas.filter((l) => {
    const val = valorDe(l);
    if (filtro === "contados" && val === null) return false;
    if (filtro === "diferentes" && (val === null || Math.abs(val - l.sistema) < 0.005)) return false;
    if (!termo) return true;
    return normalizeSearch(l.name).includes(termo) || normalizeSearch(l.category).includes(termo);
  });
  const ocioso = situacao === "pronto";

  const irPara = (id: string, passo: number) => {
    const i = visiveis.findIndex((l) => l.id === id);
    const alvoId = visiveis[i + passo]?.id;
    if (!alvoId) return;
    const el = inputs.current.get(alvoId);
    el?.focus();
    el?.select();
  };
  const teclar = (e: KeyboardEvent<HTMLInputElement>, id: string) => {
    if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); irPara(id, 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); irPara(id, -1); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) void fechar(); }}>
      {/* v0.57 — a largura precisa do prefixo sm: : o DialogContent padrão já
          traz sm:max-w-lg (512px) e, sem o prefixo, era ele que valia em telas
          ≥ 640px — a janela abria estreita e a tabela não cabia na horizontal.
          min(…) mantém 16px de margem quando a tela é menor que a janela. */}
      <DialogContent className="sm:max-w-[min(56rem,calc(100%-2rem))] max-h-[92vh] flex flex-col p-0 overflow-hidden gap-0 rounded-2xl">
        <div className="px-5 py-4 border-b border-border bg-gradient-to-br from-emerald-950/[0.05] via-transparent to-transparent dark:from-emerald-500/[0.09] shrink-0">
          <DialogHeader className="space-y-1.5 text-left pr-9">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <DialogTitle className="flex flex-wrap items-center gap-2.5 text-base font-bold tracking-tight">
                <span className="w-8 h-8 rounded-lg bg-primary/12 text-primary grid place-items-center shrink-0">
                  <ClipboardList className="w-4 h-4" />
                </span>
                Contagem física nº {detail?.number ?? "…"}
                {detail && <Badge variant="secondary" className="bg-amber-500/15 text-amber-700 dark:text-amber-400">em andamento</Badge>}
              </DialogTitle>
              <span
                className={cn(
                  "text-xs font-medium inline-flex items-center gap-1.5 tabular-nums",
                  ocioso ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground",
                )}
                aria-live="polite"
              >
                {situacao === "carregando" && <><LoaderCircle className="w-3.5 h-3.5 animate-spin" /> carregando…</>}
                {(situacao === "salvando" || situacao === "fechando") && <><LoaderCircle className="w-3.5 h-3.5 animate-spin" /> salvando…</>}
                {ocioso && <><Check className="w-3.5 h-3.5" /> salvo automaticamente</>}
              </span>
            </div>
            <DialogDescription className="text-xs leading-relaxed">
              Digite o que há na prateleira de cada item — conte <b>tudo</b> o que estiver no CD, inclusive o que já
              está reservado para as escolas. A contagem é salva sozinha e <b>não altera o saldo</b>: a correção é um
              passo à parte, depois de concluir.
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="flex-1 min-h-0 flex flex-col p-4 sm:p-5 gap-3">
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="relative flex-1 min-w-48">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar item ou categoria…"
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
                Todos ({linhas.length})
              </button>
              <button
                type="button"
                onClick={() => setFiltro("contados")}
                className={cn(
                  "h-8 px-2.5 rounded-md font-medium transition-colors tabular-nums",
                  filtro === "contados" ? "bg-card text-foreground shadow-xs font-semibold" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Contados ({contados.length})
              </button>
              <button
                type="button"
                onClick={() => setFiltro("diferentes")}
                className={cn(
                  "h-8 px-2.5 rounded-md font-medium transition-colors tabular-nums",
                  filtro === "diferentes"
                    ? "bg-card text-amber-700 dark:text-amber-400 shadow-xs font-semibold"
                    : divergentes.length > 0
                      ? "text-amber-700 dark:text-amber-400 hover:bg-amber-500/10"
                      : "text-muted-foreground hover:text-foreground",
                )}
              >
                Com diferença ({divergentes.length})
              </button>
            </div>
          </div>

          {abaixo.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex gap-2 shrink-0">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {abaixo.length} {abaixo.length === 1 ? "item contado abaixo" : "itens contados abaixo"} do comprometido com as escolas:{" "}
                {abaixo.slice(0, 4).map((x) => x.l.name).join(", ")}{abaixo.length > 4 ? ` +${abaixo.length - 4}` : ""}.
                {" "}Ao corrigir, o sistema vai pedir confirmação — vai faltar mercadoria para o que já foi reservado.
              </span>
            </div>
          )}

          <div className="overflow-auto thin-scroll border border-border rounded-xl min-h-0 flex-1 bg-card">
            {/* no celular (< 640px) Sistema e Comprometido viram legenda embaixo do
                nome — sobram 3 colunas e a grade cabe na tela sem rolar de lado */}
            <table className="text-sm tabular-nums w-full">
              <thead className="sticky top-0 bg-muted/95 backdrop-blur-xs z-10">
                <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="text-left px-3 py-2">Produto</th>
                  <th className="hidden sm:table-cell text-right px-2 py-2" title="Saldo físico que o sistema mostra agora">Sistema</th>
                  <th className="hidden sm:table-cell text-right px-2 py-2" title="Já reservado para semanas fechadas, ainda não despachado">Comprometido</th>
                  <th className="text-right px-2 py-2">Contado</th>
                  <th className="text-right px-2 sm:px-3 py-2" title="Contado − sistema" aria-label="Diferença (contado menos o sistema)">
                    {/* no celular o título encurta para a coluna caber */}
                    <span className="sm:hidden">Dif.</span><span className="hidden sm:inline">Diferença</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((l) => {
                  const v = toCount(drafts[l.id]);
                  const dif = typeof v === "number" ? Math.round((v - l.sistema) * 100) / 100 : null;
                  return (
                    <tr key={l.id} className="border-b border-border/60 last:border-0 hover:bg-muted/20 transition-colors">
                      {/* sem nowrap: nome comprido quebra a linha em vez de empurrar a tabela para o lado */}
                      <td className="px-3 py-1.5 font-medium min-w-24 sm:min-w-28">
                        {l.name} <span className="text-xs text-muted-foreground font-normal">{l.unit}</span>
                        <span className="block text-[10px] text-muted-foreground font-normal"><CatDot cat={l.category} className="mr-1" />{l.category}</span>
                        <span className="block text-[10px] text-muted-foreground font-normal sm:hidden">
                          sistema {fmtQty(l.sistema)} · comprometido {l.comprometido > 0.005 ? fmtQty(l.comprometido) : "—"}
                          {typeof v === "number" && v < l.comprometido - 0.005 && (
                            <AlertTriangle className="inline w-3 h-3 ml-0.5 text-amber-600" aria-label="contado abaixo do comprometido" />
                          )}
                        </span>
                      </td>
                      <td className="hidden sm:table-cell px-2 py-1.5 text-right">{fmtQty(l.sistema)}</td>
                      <td className="hidden sm:table-cell px-2 py-1.5 text-right text-amber-700 dark:text-amber-400">{l.comprometido > 0.005 ? fmtQty(l.comprometido) : "—"}</td>
                      <td className="px-2 py-1.5 text-right">
                        <Input
                          ref={(el) => { if (el) inputs.current.set(l.id, el); else inputs.current.delete(l.id); }}
                          type="text" inputMode="decimal" placeholder="—"
                          className={cn(
                            "qty-input h-9 w-20 sm:w-28 ml-auto",
                            v === undefined && "border-destructive focus-visible:ring-destructive",
                            typeof v === "number" && "font-semibold border-emerald-600/35 bg-emerald-50/40 dark:bg-emerald-950/20",
                          )}
                          value={drafts[l.id] ?? ""}
                          onChange={(e) => digitar(l.id, e.target.value)}
                          onKeyDown={(e) => teclar(e, l.id)}
                          disabled={situacao === "carregando"}
                        />
                      </td>
                      <td className={cn(
                        "px-2 sm:px-3 py-1.5 text-right font-semibold whitespace-nowrap",
                        dif === null && "text-muted-foreground font-normal",
                        dif !== null && dif < 0 && "text-red-600 dark:text-red-400",
                        dif !== null && dif > 0 && "text-emerald-700 dark:text-emerald-400",
                      )}>
                        {dif === null ? "—" : dif === 0 ? "igual" : `${dif > 0 ? "+" : "−"}${fmtQty(Math.abs(dif))}`}
                        {typeof v === "number" && v < l.comprometido - 0.005 && (
                          <AlertTriangle className="hidden sm:inline w-3.5 h-3.5 ml-1 text-amber-600" aria-label="contado abaixo do comprometido" />
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visiveis.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-6 py-10 text-center">
                      <EmptyIllustration variant={filtro !== "todos" ? "clipboard" : "search"} className="w-16 h-16 mb-2" />
                      <p className="text-sm font-medium text-foreground">
                        {filtro === "diferentes"
                          ? "Nenhuma diferença encontrada"
                          : filtro === "contados"
                            ? "Nenhum item contado ainda"
                            : `Nenhum item encontrado${termo ? ` para “${busca.trim()}”` : ""}`}
                      </p>
                      {(filtro !== "todos" || busca) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="mt-3 h-8 text-xs"
                          onClick={() => { setFiltro("todos"); setBusca(""); }}
                        >
                          Limpar filtros
                        </Button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="space-y-1 shrink-0">
            <p className="text-[11px] text-muted-foreground">
              Enter ou ↓ vai para o item de baixo · ↑ para o de cima · deixe em branco o que não foi contado.
            </p>
            <Textarea
              rows={2} value={obs} onChange={(e) => { obsRef.current = e.target.value; setObs(e.target.value); }}
              placeholder="Observação da contagem (opcional) — ex.: contagem de fechamento de mês"
              className="text-sm"
            />
          </div>
        </div>

        <DialogFooter className="px-5 py-3.5 border-t border-border bg-muted/25 shrink-0">
          <Button
            variant="outline" className="border-destructive/50 text-destructive hover:bg-destructive/10 sm:mr-auto"
            onClick={() => { setMotivoCancel(""); setCancelando(true); }} disabled={situacao !== "pronto"}
          >
            Cancelar contagem
          </Button>
          <Button variant="outline" onClick={() => void fechar()} disabled={situacao === "carregando"}>
            Salvar e continuar depois
          </Button>
          <Button onClick={() => void concluir()} disabled={situacao !== "pronto"}>
            {(situacao === "fechando" || situacao === "salvando") && <LoaderCircle className="w-4 h-4 animate-spin" />}
            Concluir contagem
          </Button>
        </DialogFooter>
      </DialogContent>

      {/* D5 (v0.58): cancelamento com motivo — o mesmo da faixa "em andamento" */}
      <Dialog open={cancelando} onOpenChange={(o) => { if (!o && situacao !== "fechando") setCancelando(false); }}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Cancelar a contagem nº {detail?.number ?? "…"}?</DialogTitle>
            <DialogDescription>
              Ela fica marcada como <b>cancelada</b> no histórico e os valores digitados nela são descartados. A contagem nunca altera o saldo.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            rows={2} value={motivoCancel} onChange={(e) => setMotivoCancel(e.target.value)}
            placeholder="Motivo do cancelamento (obrigatório — vai para a auditoria)"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelando(false)} disabled={situacao === "fechando"}>
              Manter contagem
            </Button>
            <Button variant="destructive" onClick={() => void cancelar()} disabled={motivoCancel.trim().length < 3 || situacao === "fechando"}>
              {situacao === "fechando" && <LoaderCircle className="w-4 h-4 animate-spin" />} Cancelar contagem
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
