"use client";

import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import { api, fmtQty, parseQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { AnimatePresence, motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Check, CheckCircle2, Clock, EyeOff, Filter, LoaderCircle, Search,
  ShieldCheck, Trash2, TriangleAlert, X,
} from "lucide-react";
import { phaseOf } from "@/lib/phases";
import { CatChip } from "@/lib/cat-tone";
import { normalizeSearch } from "@/lib/dashboard-pulse";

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
  initial?: Record<string, number>;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [step, setStep] = useState<Step>("typing");
  const [values, setValues] = useState<Record<string, number>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [onlyTyped, setOnlyTyped] = useState(false);
  const [focusedPid, setFocusedPid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [fixes, setFixes] = useState<Record<string, number>>({});
  const [openWeekId, setOpenWeekId] = useState("");
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const initialRef = useRef(initial);
  useEffect(() => { initialRef.current = initial; }, [initial]);

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      setOpenWeekId(weekId);
      setStep("typing");
      setValues({ ...(initialRef.current ?? {}) });
      setDrafts({});
      setSearch("");
      setOnlyTyped(false);
      setFocusedPid(null);
      setResult(null);
      setFixes({});
    });
    const timer = window.setTimeout(() => {
      const first = inputRefs.current.values().next().value;
      first?.focus();
    }, 130);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [open, school?.id, weekId]);

  const ph = phaseOf(school?.phase);

  const visible = useMemo(() => {
    const term = normalizeSearch(search.trim());
    return products.filter((p) => {
      if (onlyTyped && !(values[p.id] > 0)) return false;
      if (!term) return true;
      return normalizeSearch(p.name).includes(term) || (p.licitName ? normalizeSearch(p.licitName).includes(term) : false);
    });
  }, [products, search, onlyTyped, values]);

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
    if (!school || !openWeekId) return;
    setBusy(true);
    try {
      const r = await api<CheckResult>("/api/entries", {
        method: "POST",
        body: JSON.stringify({ action: "check", weekId: openWeekId, schoolId: school.id, values }),
      });
      setResult(r);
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
          action: "resolve", weekId: openWeekId, schoolId: school.id,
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
      <DialogContent className="sm:max-w-[min(46rem,calc(100%-2rem))] max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0 rounded-2xl">
        {/* Cabeçalho imersivo do Modo Cego */}
        <div className="px-5 py-4 border-b border-border bg-gradient-to-br from-emerald-950/[0.06] via-transparent to-transparent dark:from-emerald-500/[0.1] shrink-0">
          <DialogHeader className="space-y-1.5 text-left">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-primary">
              <EyeOff className="w-3.5 h-3.5" />
              <span>Modo 2ª digitação cega</span>
              <span aria-hidden="true" className="text-muted-foreground/50">·</span>
              <span className={cn("normal-case tracking-normal font-medium", ph.text)}>{ph.label}</span>
            </div>
            <DialogTitle className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
              <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", ph.dot)} />
              <span className="truncate">{school?.name}</span>
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {step === "typing"
                ? "Digite novamente o pedido direto do papel — os valores da 1ª digitação ficam ocultos para garantir conferência imparcial."
                : "Resultado da comparação entre a 1ª e a 2ª digitação. Confirme ou escolha o valor final de cada divergência."}
            </DialogDescription>
          </DialogHeader>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {step === "typing" && (
            <motion.div
              key="step-typing"
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="flex-1 min-h-0 flex flex-col p-4 sm:p-5 gap-3"
            >
              {/* Busca + filtro só digitados */}
              <div className="flex items-center gap-2 shrink-0">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar produto…"
                    className="pl-8 pr-8 h-9"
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
                <button
                  type="button"
                  onClick={() => setOnlyTyped((v) => !v)}
                  className={cn(
                    "h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap",
                    onlyTyped
                      ? "border-primary bg-primary/10 text-primary font-semibold"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Filter className="w-3.5 h-3.5" />
                  Só digitados ({typedCount})
                </button>
              </div>

              {/* Lista de digitação com mira ativa */}
              <div className="flex-1 min-h-0 overflow-y-auto thin-scroll border border-border rounded-xl bg-card">
                <table className="text-sm w-full border-collapse">
                  <tbody>
                    {groups.map(([cat, prods]) => (
                      <Fragment key={cat}>
                        <tr>
                          <td colSpan={2} className="px-3.5 py-1.5 border-b border-border/80 bg-muted/55">
                            <CatChip cat={cat} count={prods.length} />
                          </td>
                        </tr>
                        {prods.map((p) => {
                          const isFocused = focusedPid === p.id;
                          const hasVal = (values[p.id] ?? 0) > 0;
                          return (
                            <tr
                              key={p.id}
                              className={cn(
                                "border-b border-border/50 transition-colors",
                                isFocused ? "bg-primary/[0.07]" : hasVal ? "bg-emerald-500/[0.03]" : "hover:bg-muted/25",
                              )}
                            >
                              <td className="relative px-3.5 py-1.5">
                                {isFocused && <span className="absolute inset-y-0 left-0 w-[3px] bg-primary" />}
                                <div className="text-[13px] font-semibold text-foreground">{p.name}</div>
                                <div className="text-[10px] font-mono text-muted-foreground">{p.unit}</div>
                              </td>
                              <td className="px-2.5 py-1.5 w-32">
                                <Input
                                  ref={(el) => { if (el) inputRefs.current.set(p.id, el); else inputRefs.current.delete(p.id); }}
                                  type="text"
                                  inputMode="decimal"
                                  autoComplete="off"
                                  className={cn(
                                    "qty-input h-8 text-sm font-mono font-bold text-right transition-all",
                                    isFocused && "ring-2 ring-primary/50 border-primary bg-background",
                                    hasVal && !isFocused && "border-emerald-600/35 bg-emerald-50/50 dark:bg-emerald-950/25",
                                  )}
                                  value={drafts[p.id] ?? (values[p.id] ? fmtQty(values[p.id]) : "")}
                                  placeholder="·"
                                  onFocus={(e) => { setFocusedPid(p.id); e.currentTarget.select(); }}
                                  onBlur={() => setFocusedPid((cur) => (cur === p.id ? null : cur))}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setDrafts((d) => ({ ...d, [p.id]: raw }));
                                    const v = parseQty(raw);
                                    setValues((s) => { const n = { ...s }; if (v > 0) n[p.id] = v; else delete n[p.id]; return n; });
                                  }}
                                  onKeyDown={(e) => handleKey(visible.indexOf(p), e)}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    ))}
                    {visible.length === 0 && (
                      <tr>
                        <td colSpan={2} className="p-8 text-center text-sm text-muted-foreground">
                          {onlyTyped ? "Nenhum item digitado ainda nesta 2ª conferência." : "Nenhum produto encontrado."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Rodapé */}
              <div className="flex items-center gap-3 shrink-0 pt-1">
                <div className="text-xs text-muted-foreground">
                  <strong className="font-mono text-sm text-foreground tabular-nums">{typedCount}</strong>{" "}
                  {typedCount === 1 ? "item digitado" : "itens digitados"}
                  <span className="hidden sm:inline text-[11px] ml-2 text-muted-foreground/80">· Enter/↓ próximo</span>
                </div>
                <div className="ml-auto flex gap-2">
                  <Button type="button" variant="outline" size="sm" className="h-9" onClick={() => onOpenChange(false)} disabled={busy}>
                    Cancelar
                  </Button>
                  <Button type="button" size="sm" className="h-9 gap-1.5 shadow-xs" onClick={submit} disabled={busy || typedCount === 0}>
                    {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                    Concluir conferência
                  </Button>
                </div>
              </div>
            </motion.div>
          )}

          {step === "result" && result && (
            <motion.div
              key="step-result"
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 16 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="flex-1 min-h-0 flex flex-col p-4 sm:p-5 gap-3.5"
            >
              {/* Resumo / Celebração */}
              <div className="shrink-0">
                {pendentes === 0 ? (
                  <div className="rounded-2xl border border-emerald-600/35 bg-emerald-600/[0.08] px-5 py-6 flex flex-col items-center text-center gap-2.5">
                    <motion.div
                      initial={{ scale: 0.5, rotate: -15 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{ type: "spring", stiffness: 360, damping: 20 }}
                      className="w-12 h-12 rounded-2xl bg-emerald-600 text-white grid place-items-center shadow-sm"
                    >
                      <CheckCircle2 className="w-7 h-7" />
                    </motion.div>
                    <div className="text-base font-bold text-emerald-800 dark:text-emerald-300">
                      100% Conferido — nada a corrigir
                    </div>
                    <p className="text-xs text-muted-foreground max-w-md">
                      Todos os <strong className="font-mono text-foreground">{result.conferidos}</strong>{" "}
                      {result.conferidos === 1 ? "item bateu" : "itens bateram"} exatamente entre a 1ª e a 2ª digitação cega.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2.5 text-center">
                    <div className="rounded-xl border border-emerald-600/30 bg-emerald-600/[0.07] px-3 py-2.5">
                      <div className="font-mono text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {result.conferidos}
                      </div>
                      <div className="text-[11px] font-medium text-muted-foreground">Conferidos ✓</div>
                    </div>
                    <div className="rounded-xl border border-destructive/35 bg-destructive/[0.07] px-3 py-2.5">
                      <div className="font-mono text-xl font-bold tabular-nums text-destructive">
                        {result.divergentes.length}
                      </div>
                      <div className="text-[11px] font-medium text-muted-foreground">Valores diferentes</div>
                    </div>
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/[0.07] px-3 py-2.5">
                      <div className="font-mono text-xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
                        {result.faltaram.length}
                      </div>
                      <div className="text-[11px] font-medium text-muted-foreground">Só na 1ª digitação</div>
                    </div>
                  </div>
                )}
              </div>

              {/* Estúdio de resolução de divergências */}
              {pendentes > 0 && (
                <div className="flex-1 min-h-0 overflow-y-auto thin-scroll border border-border rounded-xl p-3 space-y-3 bg-muted/20">
                  {result.divergentes.length > 0 && (
                    <div className="space-y-2">
                      <div className="px-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-destructive">
                        <TriangleAlert className="w-3.5 h-3.5" /> Valores diferentes — escolha o valor final
                      </div>
                      {result.divergentes.map((d) => (
                        <div key={d.productId} className="rounded-xl border border-destructive/25 bg-card p-3 space-y-2 shadow-xs">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold flex-1 min-w-0 truncate" title={d.name}>{d.name}</span>
                            <div className="flex items-center gap-2 font-mono text-xs tabular-nums shrink-0">
                              <span className="px-2 py-0.5 rounded bg-muted text-muted-foreground">
                                1ª: <strong className="text-foreground">{d.q1 > 0 ? fmtQty(d.q1) : "—"}</strong>
                              </span>
                              <span className="px-2 py-0.5 rounded bg-primary/10 text-primary">
                                2ª: <strong>{fmtQty(d.q2)} {d.unit}</strong>
                              </span>
                            </div>
                          </div>
                          <ValuePicker
                            unit={d.unit}
                            value={fixes[d.productId]}
                            onChange={(v) => setFixes((prev) => ({ ...prev, [d.productId]: v }))}
                            options={d.q1 > 0
                              ? [{ value: d.q1, sub: "1ª" }, { value: d.q2, sub: "2ª" }]
                              : [{ value: d.q2, sub: "2ª" }, { value: 0, label: "remover item", destructive: true }]}
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {result.faltaram.length > 0 && (
                    <div className="space-y-2">
                      <div className="px-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                        <Clock className="w-3.5 h-3.5" /> Digitados só na 1ª — ficaram de fora da 2ª
                      </div>
                      {result.faltaram.map((f) => (
                        <div key={f.productId} className="rounded-xl border border-amber-500/35 bg-card p-3 space-y-2 shadow-xs">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold flex-1 min-w-0 truncate" title={f.name}>{f.name}</span>
                            <span className="px-2 py-0.5 rounded bg-amber-500/10 font-mono text-xs text-amber-800 dark:text-amber-300 tabular-nums shrink-0">
                              1ª: <strong>{fmtQty(f.q1)} {f.unit}</strong> · fora da 2ª
                            </span>
                          </div>
                          <ValuePicker
                            unit={f.unit}
                            value={fixes[f.productId]}
                            onChange={(v) => setFixes((prev) => ({ ...prev, [f.productId]: v }))}
                            options={[{ value: f.q1, sub: "manter 1ª" }, { value: 0, label: "remover item", destructive: true }]}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Rodapé do resultado */}
              <div className="flex items-center gap-2 shrink-0 pt-1">
                <span className="text-xs text-muted-foreground hidden sm:block">
                  {pendentes > 0 ? "Salvar grava o valor final como pedido oficial da escola." : "A escola está 100% conferida e liberada."}
                </span>
                <div className="ml-auto flex gap-2">
                  {pendentes > 0 && (
                    <Button type="button" variant="outline" size="sm" className="h-9" onClick={() => { onOpenChange(false); onDone(); }} disabled={busy}>
                      Resolver depois
                    </Button>
                  )}
                  <Button type="button" size="sm" className="h-9 gap-1.5 shadow-xs" onClick={applyFixes} disabled={busy}>
                    {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
                    {pendentes > 0 ? `Salvar ${pendentes} ${pendentes === 1 ? "correção" : "correções"}` : "Concluir"}
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}

type PickOpt = { value: number; label?: string; sub?: string; destructive?: boolean };

function ValuePicker({
  unit, options, value, onChange,
}: {
  unit: string; options: PickOpt[]; value: number | undefined; onChange: (v: number) => void;
}) {
  const [custom, setCustom] = useState(false);
  const [raw, setRaw] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-[11px] font-medium text-muted-foreground shrink-0">Valor final:</span>
      <div className="inline-flex h-8 rounded-lg border border-border overflow-hidden divide-x divide-border bg-muted/30">
        {options.map((o) => {
          const sel = !custom && value === o.value;
          return (
            <button
              key={`${o.value}-${o.label ?? ""}`}
              type="button"
              onClick={() => { setCustom(false); setRaw(null); onChange(o.value); }}
              className={cn(
                "px-3 flex items-center gap-1.5 text-xs font-mono font-bold tabular-nums transition-colors",
                sel
                  ? o.destructive ? "bg-destructive text-white" : "bg-primary text-primary-foreground"
                  : o.destructive ? "text-destructive hover:bg-destructive/10" : "hover:bg-accent text-foreground",
              )}
            >
              {o.destructive && <Trash2 className="w-3 h-3" />}
              <span>{o.label ?? fmtQty(o.value)}</span>
              {o.sub && <span className={cn("font-sans text-[10px] font-semibold", sel ? "opacity-80" : "text-muted-foreground")}>{o.sub}</span>}
              {sel && <Check className="w-3 h-3" />}
            </button>
          );
        })}
      </div>
      {custom ? (
        <div className="flex items-center gap-1">
          <Input
            autoFocus
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className="qty-input h-8 w-20 text-xs font-mono text-right font-bold"
            value={raw ?? (value === undefined ? "" : fmtQty(value))}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => { setRaw(e.target.value); onChange(parseQty(e.target.value)); }}
          />
          <button
            type="button"
            onClick={() => setCustom(false)}
            className="p-1 text-muted-foreground hover:text-foreground"
            title="Voltar às opções"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setCustom(true)}
          className="h-8 px-2.5 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
        >
          Outro valor…
        </button>
      )}
      <span className="text-[11px] font-mono text-muted-foreground">{unit}</span>
    </div>
  );
}
