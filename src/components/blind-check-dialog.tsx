"use client";

// LRV Alimenta v0.4 — Relançamento (conferência cega / 2ª digitação)
//
// O fluxo da checagem dupla da planilha, agora com o sistema segurando a régua:
//   1. a pessoa digita o pedido da escola UMA vez (1ª digitação, grade normal);
//   2. o relançamento abre a MESMA lista em BRANCO — quem confere digita de novo
//      sem ver os valores da 1ª (cego), direto do pedido original da escola;
//   3. o sistema compara célula a célula: iguais ✓ conferidos; diferentes → a
//      tela mostra os dois valores lado a lado e a pessoa escolhe o final.
// Pode relançar escola por escola logo após terminar de lançar (fluxo preferido)
// ou relançar tudo depois — os botões ficam na coluna e na conferência.

import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import { api, fmtQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  CheckCircle2, Clock, EyeOff, LoaderCircle, Search, ShieldCheck, TriangleAlert, X,
} from "lucide-react";
import { phaseOf } from "@/lib/phases";

export interface BlindProduct {
  id: string; name: string; unit: string; category: string; licitName: string | null;
}

interface CheckResult {
  ok: boolean;
  conferidos: number;
  divergentes: { productId: string; name: string; unit: string; q1: number; q2: number }[];
  faltaram: { productId: string; name: string; unit: string; q1: number }[];
}

type Step = "typing" | "result";

export function BlindCheckDialog({
  weekId, school, products, initial, open, onOpenChange, onDone,
}: {
  weekId: string;
  school: { id: string; name: string; phase: string } | null;
  products: BlindProduct[];
  initial?: Record<string, number>; // 2ª digitação já salva (quantity2) — retoma de onde parou
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [step, setStep] = useState<Step>("typing");
  const [values, setValues] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  // resolução: productId → valor final escolhido
  const [fixes, setFixes] = useState<Record<string, number>>({});
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  useEffect(() => {
    if (open) {
      setStep("typing");
      // v0.6.1 — retoma o que já foi digitado: o submit grava quantity2 no banco,
      // mas reabrir zerava o formulário "como se não tivesse salvo"
      setValues({ ...(initial ?? {}) });
      setSearch("");
      setResult(null);
      setFixes({});
    }
    // initial fica fora dos deps: a identidade muda a cada render do pai
  }, [open, school?.id]);

  const ph = phaseOf(school?.phase);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products.filter((p) => !term || p.name.toLowerCase().includes(term) || (p.licitName ?? "").toLowerCase().includes(term));
  }, [products, search]);

  const groups = useMemo(() => {
    const g = new Map<string, BlindProduct[]>();
    for (const p of visible) {
      const arr = g.get(p.category) ?? [];
      arr.push(p);
      g.set(p.category, arr);
    }
    return [...g.entries()];
  }, [visible]);

  const typedCount = Object.values(values).filter((v) => v > 0).length;

  const handleKey = (pIdx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    let target: string | null = null;
    if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = visible[pIdx + 1];
      if (next) target = next.id;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = visible[pIdx - 1];
      if (prev) target = prev.id;
    }
    if (target) inputRefs.current.get(target)?.focus();
  };

  const submit = async () => {
    if (!school) return;
    setBusy(true);
    try {
      const r = await api<CheckResult>("/api/entries", {
        method: "POST",
        body: JSON.stringify({ action: "check", weekId, schoolId: school.id, values }),
      });
      setResult(r);
      // padrões de resolução: divergência → 2ª digitação; faltou → mantém 1ª
      const base: Record<string, number> = {};
      for (const d of r.divergentes) base[d.productId] = d.q2;
      for (const f of r.faltaram) base[f.productId] = f.q1;
      setFixes(base);
      setStep("result");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const applyFixes = async () => {
    if (!school || !result) return;
    setBusy(true);
    try {
      await api("/api/entries", {
        method: "POST",
        body: JSON.stringify({
          action: "resolve", weekId, schoolId: school.id,
          fixes: Object.entries(fixes).map(([productId, final]) => ({ productId, final })),
        }),
      });
      toast.success("Conferência concluída — valores finais salvos");
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pendentes = result ? result.divergentes.length + result.faltaram.length : 0;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", ph.dot)} />
            <span className="truncate">{school?.name}</span>
            <Badge variant="secondary" className={cn("gap-1", ph.chip)}>
              <EyeOff className="w-3 h-3" /> 2ª digitação (cega)
            </Badge>
          </DialogTitle>
          <DialogDescription>
            {step === "typing"
              ? "Digite novamente o pedido desta escola, direto do papel — os valores da 1ª digitação ficam ocultos. No final o sistema compara tudo."
              : "Comparação da 2ª digitação com a 1ª. Escolha o valor final de cada divergência."}
          </DialogDescription>
        </DialogHeader>

        {step === "typing" && (
          <>
            <div className="relative shrink-0">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar produto…" className="pl-8 h-9"
              />
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto thin-scroll border rounded-lg">
              <table className="text-sm w-full">
                <tbody>
                  {groups.map(([cat, prods]) => (
                    <Fragment key={cat}>
                      <tr>
                        <td colSpan={2} className="px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground border-b bg-muted/60">
                          {cat}
                        </td>
                      </tr>
                      {prods.map((p) => (
                        <tr key={p.id} className="border-b border-border/50 hover:bg-muted/20">
                          <td className="px-3 py-1">
                            <div className="text-[13px] font-medium">{p.name}</div>
                            <div className="text-[10px] text-muted-foreground">{p.unit}</div>
                          </td>
                          <td className="px-2 py-1 w-28">
                            <Input
                              ref={(el) => { if (el) inputRefs.current.set(p.id, el); else inputRefs.current.delete(p.id); }}
                              type="number" inputMode="decimal" min={0} step="any"
                              className="qty-input h-8 text-sm font-semibold text-right"
                              value={values[p.id] ? String(values[p.id]) : ""}
                              placeholder="·"
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => {
                                const v = Number(e.target.value) || 0;
                                setValues((s) => { const n = { ...s }; if (v > 0) n[p.id] = v; else delete n[p.id]; return n; });
                              }}
                              onKeyDown={(e) => handleKey(visible.indexOf(p), e)}
                            />
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                  {visible.length === 0 && (
                    <tr><td colSpan={2} className="p-6 text-center text-sm text-muted-foreground">Nenhum produto encontrado.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-3 shrink-0 pt-1">
              <span className="text-sm text-muted-foreground">
                <b className="text-foreground tabular-nums">{typedCount}</b> {typedCount === 1 ? "item digitado" : "itens digitados"}
              </span>
              <div className="ml-auto flex gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
                {/* v0.6.1 — nada digitado não conclui: antes o submit vazio voltava
                    "tudo certo" e a escola entrava como conferida sem 2ª digitação */}
                <Button onClick={submit} disabled={busy || typedCount === 0}>
                  {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
                  <ShieldCheck className="w-4 h-4" /> Concluir conferência
                </Button>
              </div>
            </div>
          </>
        )}

        {step === "result" && result && (
          <>
            <div className="shrink-0 space-y-2">
              {pendentes === 0 ? (
                <div className="rounded-lg border border-emerald-600/40 bg-emerald-600/10 px-4 py-3 flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-5 h-5" />
                  Tudo confere — {result.conferidos} {result.conferidos === 1 ? "item" : "itens"} idênticos às duas digitações. Nada a corrigir.
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg border border-emerald-600/40 bg-emerald-600/10 px-2 py-1.5">
                    <div className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{result.conferidos}</div>
                    <div className="text-[10px] text-muted-foreground uppercase">conferidos ✓</div>
                  </div>
                  <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-2 py-1.5">
                    <div className="text-lg font-bold tabular-nums text-destructive">{result.divergentes.length}</div>
                    <div className="text-[10px] text-muted-foreground uppercase">valores diferentes</div>
                  </div>
                  <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-2 py-1.5">
                    <div className="text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400">{result.faltaram.length}</div>
                    <div className="text-[10px] text-muted-foreground uppercase">não digitados na 2ª</div>
                  </div>
                </div>
              )}
            </div>

            {pendentes > 0 && (
              <div className="flex-1 min-h-0 overflow-y-auto thin-scroll space-y-1.5 border rounded-lg p-2">
                {result.divergentes.map((d) => (
                  <div key={d.productId} className="rounded-lg border border-destructive/30 bg-destructive/[0.04] px-3 py-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <TriangleAlert className="w-4 h-4 text-destructive shrink-0" />
                      <span className="text-sm font-medium flex-1 min-w-0 truncate" title={d.name}>{d.name}</span>
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        1ª: {d.q1 > 0 ? fmtQty(d.q1) : "—"} · 2ª: {fmtQty(d.q2)} {d.unit}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                      <span className="text-[11px] text-muted-foreground mr-1">valor final:</span>
                      <FixChoice
                        a={d.q1} b={d.q2} unit={d.unit} showB
                        value={fixes[d.productId]}
                        onChange={(v) => setFixes((f) => ({ ...f, [d.productId]: v }))}
                        labelA="usar 1ª"
                        labelB="usar 2ª"
                      />
                    </div>
                  </div>
                ))}
                {result.faltaram.map((f) => (
                  <div key={f.productId} className="rounded-lg border border-amber-500/40 bg-amber-500/[0.05] px-3 py-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="text-sm font-medium flex-1 min-w-0 truncate" title={f.name}>{f.name}</span>
                      <span className="text-[11px] text-muted-foreground tabular-nums">1ª: {fmtQty(f.q1)} {f.unit} · fora da 2ª</span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                      <span className="text-[11px] text-muted-foreground mr-1">valor final:</span>
                      <FixChoice
                        a={f.q1} b={0} unit={f.unit} showB={false}
                        value={fixes[f.productId]}
                        onChange={(v) => setFixes((f) => ({ ...f, [f.productId]: v }))}
                        labelA="manter 1ª"
                        labelB="remover item"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2 shrink-0 pt-1">
              <span className="text-xs text-muted-foreground hidden sm:block">
                {pendentes > 0 ? "Salvar grava o valor final como o pedido oficial da escola." : "A escola está 100% conferida."}
              </span>
              <div className="ml-auto flex gap-2">
                {pendentes > 0 && (
                  <Button variant="outline" onClick={() => { onOpenChange(false); onDone(); }} disabled={busy}>
                    Resolver depois
                  </Button>
                )}
                <Button onClick={applyFixes} disabled={busy}>
                  {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
                  {pendentes > 0 ? `Salvar ${pendentes} ${pendentes === 1 ? "correção" : "correções"}` : "Concluir"}
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// escolha do valor final: botão A (1ª) · botão B (2ª/zerar) · campo livre
function FixChoice({
  a, b, unit, value, onChange, labelA, labelB, showB,
}: {
  a: number; b: number; unit: string; value: number | undefined;
  onChange: (v: number) => void; labelA: string; labelB: string; showB: boolean;
}) {
  const [custom, setCustom] = useState(false);
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <button
        onClick={() => { setCustom(false); onChange(a); }}
        className={cn(
          "h-7 px-2 rounded-md border text-xs font-semibold tabular-nums transition-colors",
          !custom && value === a ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent"
        )}
      >
        {labelA} · {fmtQty(a)}
      </button>
      <button
        onClick={() => { setCustom(false); onChange(b); }}
        className={cn(
          "h-7 px-2 rounded-md border text-xs font-semibold tabular-nums transition-colors",
          !custom && value === b ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent"
        )}
      >
        {showB ? `${labelB} · ${fmtQty(b)}` : labelB}
      </button>
      {!custom ? (
        <button
          onClick={() => { setCustom(true); onChange(0); }}
          className="h-7 px-2 rounded-md border text-xs text-muted-foreground hover:bg-accent transition-colors"
        >
          outro valor…
        </button>
      ) : (
        <div className="flex items-center gap-1">
          <Input
            autoFocus
            type="number" inputMode="decimal" min={0} step="any"
            className="qty-input h-7 w-20 text-xs text-right font-semibold"
            value={value ?? ""}
            onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
          />
          <button onClick={() => setCustom(false)} className="text-muted-foreground hover:text-foreground" title="voltar">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <span className="text-[10px] text-muted-foreground">{unit}</span>
    </div>
  );
}
