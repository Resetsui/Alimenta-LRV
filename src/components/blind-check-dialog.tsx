"use client";

import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import { api, fmtQty, parseQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { AnimatePresence, motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Clock,
  Eraser,
  EyeOff,
  Filter,
  LoaderCircle,
  PencilLine,
  PlusCircle,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { MilestoneCheck } from "@/components/milestone-check";
import { EmptyIllustration } from "@/components/empty-illustration";
import { phaseOf } from "@/lib/phases";
import { CatChip, CatDot, catRowWash } from "@/lib/cat-tone";
import { normalizeSearch } from "@/lib/dashboard-pulse";
import {
  applyBulkChoice,
  buildDefaultFixes,
  formatQtyDelta,
  getBulkSelectionState,
  partitionCheckResult,
  resolveDifferentChoice,
  resolveOnlyFirstChoice,
  resolveOnlySecondChoice,
  summarizeFixes,
  type CheckResult,
} from "@/lib/blind-check";

export interface BlindProduct {
  id: string;
  name: string;
  unit: string;
  category: string;
  licitName: string | null;
}

type Step = "typing" | "result";

export function BlindCheckDialog({
  weekId,
  school,
  products,
  initial,
  open,
  onOpenChange,
  onDone,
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
  const [bulkVersion, setBulkVersion] = useState(0);
  const [openWeekId, setOpenWeekId] = useState("");
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const initialRef = useRef(initial);
  useEffect(() => {
    initialRef.current = initial;
  }, [initial]);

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
      setBulkVersion(0);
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

  const productById = useMemo(() => {
    const map = new Map<string, BlindProduct>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const visible = useMemo(() => {
    const term = normalizeSearch(search.trim());
    return products.filter((p) => {
      if (onlyTyped && !(values[p.id] > 0)) return false;
      if (!term) return true;
      return (
        normalizeSearch(p.name).includes(term) ||
        (p.licitName ? normalizeSearch(p.licitName).includes(term) : false)
      );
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

  const partitioned = useMemo(
    () => (result ? partitionCheckResult(result) : null),
    [result],
  );

  const summary = useMemo(
    () => (result ? summarizeFixes(result, fixes) : null),
    [result, fixes],
  );

  const bulkState = useMemo(
    () => (partitioned ? getBulkSelectionState(fixes, partitioned.different) : "mixed"),
    [fixes, partitioned],
  );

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

  const clearTyped = () => {
    setValues({});
    setDrafts({});
    setOnlyTyped(false);
  };

  const submit = async () => {
    if (!school || !openWeekId) return;
    setBusy(true);
    try {
      const r = await api<CheckResult>("/api/entries", {
        method: "POST",
        body: JSON.stringify({
          action: "check",
          weekId: openWeekId,
          schoolId: school.id,
          values,
        }),
      });
      setResult(r);
      setFixes(buildDefaultFixes(r));
      setBulkVersion((v) => v + 1);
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
          action: "resolve",
          weekId: openWeekId,
          schoolId: school.id,
          fixes: Object.entries(fixes).map(([productId, final]) => ({
            productId,
            final,
          })),
        }),
      });
      toast.success("Conferência concluída — valores finais salvos", {
        icon: <MilestoneCheck size={20} />,
      });
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleBulk = (source: "first" | "second") => {
    if (!partitioned) return;
    setFixes((prev) => applyBulkChoice(prev, partitioned.different, source));
    setBulkVersion((v) => v + 1);
  };

  const totalPending = partitioned?.totalPending ?? 0;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[min(48rem,calc(100%-2rem))] max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0 rounded-2xl">
        {/* Cabeçalho com trilha limpa de 2 etapas */}
        <div className="px-5 py-4 border-b border-border bg-gradient-to-br from-emerald-950/[0.05] via-transparent to-transparent dark:from-emerald-500/[0.09] shrink-0">
          <DialogHeader className="space-y-2 text-left pr-10">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-primary">
                <EyeOff className="w-3.5 h-3.5 shrink-0" />
                <span>Conferência cega</span>
                <span aria-hidden="true" className="text-muted-foreground/45">·</span>
                <span className={cn("normal-case tracking-normal font-medium", ph.text)}>
                  {ph.label}
                </span>
              </div>

              {/* Indicador editorial de etapas */}
              <div className="flex items-center gap-1.5 text-[11px] font-medium">
                <button
                  type="button"
                  disabled={step === "typing" || busy}
                  onClick={() => step === "result" && setStep("typing")}
                  className={cn(
                    "inline-flex items-center gap-1.5 transition-colors",
                    step === "typing"
                      ? "text-foreground font-semibold cursor-default"
                      : "text-primary hover:underline cursor-pointer",
                  )}
                >
                  <span
                    className={cn(
                      "w-4 h-4 rounded-full inline-flex items-center justify-center text-[10px] font-mono font-bold",
                      step === "typing"
                        ? "bg-primary text-primary-foreground"
                        : "bg-primary/15 text-primary",
                    )}
                  >
                    {step === "result" ? <Check className="w-2.5 h-2.5" /> : "1"}
                  </span>
                  <span>2ª digitação</span>
                </button>
                <span aria-hidden="true" className="text-muted-foreground/40">→</span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5",
                    step === "result"
                      ? "text-foreground font-semibold"
                      : "text-muted-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "w-4 h-4 rounded-full inline-flex items-center justify-center text-[10px] font-mono font-bold",
                      step === "result"
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    2
                  </span>
                  <span>Confirmação</span>
                </span>
              </div>
            </div>

            <DialogTitle className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
              <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", ph.dot)} />
              <span className="truncate">{school?.name}</span>
            </DialogTitle>

            <DialogDescription className="text-xs leading-relaxed">
              {step === "typing"
                ? "Digite o pedido direto do papel — os valores da 1ª digitação ficam ocultos para garantir conferência imparcial."
                : totalPending === 0
                  ? "Todos os itens conferidos bateram exatamente entre a 1ª e a 2ª digitação."
                  : "Revise os itens com diferença e confirme qual quantidade vale. As sugestões já vêm pré-selecionadas."}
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
              {/* Barra de busca + filtros */}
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

                {typedCount > 0 && (
                  <button
                    type="button"
                    onClick={clearTyped}
                    title="Limpar todos os valores digitados"
                    className="h-9 px-2.5 rounded-lg border border-border bg-card text-xs text-muted-foreground hover:text-destructive hover:border-destructive/40 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Limpar</span>
                  </button>
                )}
              </div>

              {/* Lista de digitação com faixas de categoria */}
              <div className="flex-1 min-h-0 overflow-y-auto thin-scroll border border-border rounded-xl bg-card">
                <table className="text-sm w-full border-collapse">
                  <tbody>
                    {groups.map(([cat, prods]) => (
                      <Fragment key={cat}>
                        <tr>
                          <td
                            colSpan={2}
                            className={cn(
                              "px-3.5 py-1.5 border-b border-border/80",
                              catRowWash(cat),
                            )}
                          >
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
                                isFocused
                                  ? "bg-primary/[0.07]"
                                  : hasVal
                                    ? "bg-emerald-500/[0.035]"
                                    : "hover:bg-muted/25",
                              )}
                            >
                              <td className="relative px-3.5 py-2">
                                {isFocused && (
                                  <span className="absolute inset-y-0 left-0 w-[3px] bg-primary" />
                                )}
                                <div
                                  className="text-[13px] font-semibold text-foreground leading-snug"
                                  title={p.licitName ?? undefined}
                                >
                                  {p.name}
                                </div>
                              </td>
                              <td className="px-3 py-1.5 w-36">
                                <div className="flex items-center justify-end gap-1.5">
                                  <Input
                                    ref={(el) => {
                                      if (el) inputRefs.current.set(p.id, el);
                                      else inputRefs.current.delete(p.id);
                                    }}
                                    type="text"
                                    inputMode="decimal"
                                    autoComplete="off"
                                    aria-label={`Quantidade de ${p.name} em ${p.unit}`}
                                    className={cn(
                                      "qty-input h-8 w-24 text-sm font-mono font-bold text-right transition-all tabular-nums",
                                      isFocused && "ring-2 ring-primary/50 border-primary bg-background",
                                      hasVal &&
                                        !isFocused &&
                                        "border-emerald-600/35 bg-emerald-50/50 dark:bg-emerald-950/25",
                                    )}
                                    value={drafts[p.id] ?? (values[p.id] ? fmtQty(values[p.id]) : "")}
                                    placeholder="·"
                                    onFocus={(e) => {
                                      setFocusedPid(p.id);
                                      e.currentTarget.select();
                                    }}
                                    onBlur={() =>
                                      setFocusedPid((cur) => (cur === p.id ? null : cur))
                                    }
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      setDrafts((d) => ({ ...d, [p.id]: raw }));
                                      const v = parseQty(raw);
                                      setValues((s) => {
                                        const n = { ...s };
                                        if (v > 0) n[p.id] = v;
                                        else delete n[p.id];
                                        return n;
                                      });
                                    }}
                                    onKeyDown={(e) => handleKey(visible.indexOf(p), e)}
                                  />
                                  <span className="text-[11px] font-mono text-muted-foreground w-7 text-left shrink-0">
                                    {p.unit}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    ))}
                    {visible.length === 0 && (
                      <tr>
                        <td colSpan={2} className="px-6 py-10 text-center">
                          <EmptyIllustration
                            variant={onlyTyped ? "clipboard" : "search"}
                            className="w-16 h-16 mb-2"
                          />
                          <p className="text-sm font-medium text-foreground">
                            {onlyTyped
                              ? "Nenhum item digitado ainda"
                              : "Nenhum produto encontrado"}
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {onlyTyped
                              ? "Desative o filtro para voltar à lista completa de produtos."
                              : "Tente buscar por outro termo ou limpe a pesquisa."}
                          </p>
                          {(onlyTyped || search) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="mt-3 h-8 text-xs"
                              onClick={() => {
                                setOnlyTyped(false);
                                setSearch("");
                              }}
                            >
                              Mostrar todos os produtos
                            </Button>
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Rodapé etapa 1 */}
              <div className="flex items-center gap-3 shrink-0 pt-1">
                <div className="text-xs text-muted-foreground">
                  <strong className="font-mono text-sm text-foreground tabular-nums">
                    {typedCount}
                  </strong>{" "}
                  {typedCount === 1 ? "item digitado" : "itens digitados"}
                  <span className="hidden sm:inline text-[11px] ml-2 text-muted-foreground/80">
                    · Enter/↓ próximo
                  </span>
                </div>
                <div className="ml-auto flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9"
                    onClick={() => onOpenChange(false)}
                    disabled={busy}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-9 gap-1.5 shadow-xs"
                    onClick={submit}
                    disabled={busy || typedCount === 0}
                  >
                    {busy ? (
                      <LoaderCircle className="w-4 h-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-4 h-4" />
                    )}
                    Concluir conferência
                  </Button>
                </div>
              </div>
            </motion.div>
          )}

          {step === "result" && result && partitioned && summary && (
            <motion.div
              key="step-result"
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 16 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="flex-1 min-h-0 flex flex-col p-4 sm:p-5 gap-3.5"
            >
              {/* Resumo limpo ou celebração */}
              <div className="shrink-0">
                {totalPending === 0 ? (
                  <div className="rounded-2xl border border-emerald-600/30 bg-emerald-600/[0.06] dark:bg-emerald-500/[0.1] px-5 py-7 flex flex-col items-center text-center gap-2.5">
                    <MilestoneCheck size={54} />
                    <div className="text-base font-bold text-emerald-900 dark:text-emerald-300">
                      100% conferido — nenhuma divergência
                    </div>
                    <p className="text-xs text-muted-foreground max-w-md leading-relaxed">
                      Todos os{" "}
                      <strong className="font-mono text-foreground tabular-nums">
                        {result.conferidos}
                      </strong>{" "}
                      {result.conferidos === 1 ? "item bateu" : "itens bateram"}{" "}
                      exatamente entre a 1ª e a 2ª digitação cega.
                    </p>
                  </div>
                ) : (
                  <div
                    className={cn(
                      "grid rounded-xl border border-border bg-card divide-x divide-border overflow-hidden",
                      partitioned.onlySecond.length > 0 ? "grid-cols-4" : "grid-cols-3",
                    )}
                  >
                    <MetricCell
                      label="Conferidos"
                      value={result.conferidos}
                      tone="emerald"
                    />
                    <MetricCell
                      label="Diferentes"
                      value={partitioned.different.length}
                      tone={partitioned.different.length > 0 ? "destructive" : "muted"}
                    />
                    <MetricCell
                      label="Só na 1ª"
                      value={partitioned.onlyFirst.length}
                      tone={partitioned.onlyFirst.length > 0 ? "amber" : "muted"}
                    />
                    {partitioned.onlySecond.length > 0 && (
                      <MetricCell
                        label="Só na 2ª"
                        value={partitioned.onlySecond.length}
                        tone="sky"
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Estúdio de decisão — 3 seções claras com cartões lado a lado */}
              {totalPending > 0 && (
                <div className="flex-1 min-h-0 overflow-y-auto thin-scroll space-y-5 pr-1 py-0.5">
                  {/* 1. Valores diferentes (presente nas duas digitações) */}
                  {partitioned.different.length > 0 && (
                    <section className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap px-0.5">
                        <div className="flex items-center gap-2">
                          <ArrowLeftRight className="w-3.5 h-3.5 text-destructive shrink-0" />
                          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                            Valores diferentes
                          </h3>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            ({partitioned.different.length})
                          </span>
                        </div>

                        {partitioned.different.length >= 2 && (
                          <div className="flex items-center gap-1 text-[11px]">
                            <span className="text-muted-foreground mr-1 hidden sm:inline">
                              Aplicar a todos:
                            </span>
                            <button
                              type="button"
                              onClick={() => handleBulk("first")}
                              className={cn(
                                "px-2 py-1 rounded-md font-medium transition-colors",
                                bulkState === "first"
                                  ? "bg-primary/12 text-primary font-semibold"
                                  : "text-muted-foreground hover:text-foreground hover:bg-muted",
                              )}
                            >
                              Usar 1ª
                            </button>
                            <span aria-hidden="true" className="text-border">·</span>
                            <button
                              type="button"
                              onClick={() => handleBulk("second")}
                              className={cn(
                                "px-2 py-1 rounded-md font-medium transition-colors",
                                bulkState === "second"
                                  ? "bg-primary/12 text-primary font-semibold"
                                  : "text-muted-foreground hover:text-foreground hover:bg-muted",
                              )}
                            >
                              Usar 2ª
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="space-y-2.5">
                        {partitioned.different.map((item) => {
                          const prod = productById.get(item.productId);
                          const delta = formatQtyDelta(item.q1, item.q2);
                          return (
                            <DifferentItemCard
                              key={`${item.productId}-${bulkVersion}`}
                              name={item.name}
                              licitName={prod?.licitName ?? null}
                              category={prod?.category ?? null}
                              unit={item.unit}
                              q1={item.q1}
                              q2={item.q2}
                              deltaLabel={`${delta.label} ${item.unit}`}
                              value={fixes[item.productId]}
                              onChange={(v) =>
                                setFixes((prev) => ({ ...prev, [item.productId]: v }))
                              }
                            />
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* 2. Só na 2ª digitação */}
                  {partitioned.onlySecond.length > 0 && (
                    <section className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 px-0.5">
                        <div className="flex items-center gap-2">
                          <PlusCircle className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                            Lançados só na 2ª digitação
                          </h3>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            ({partitioned.onlySecond.length})
                          </span>
                        </div>
                        <span className="text-[11px] text-muted-foreground hidden sm:inline">
                          Não existiam na 1ª digitação
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {partitioned.onlySecond.map((item) => {
                          const prod = productById.get(item.productId);
                          return (
                            <OnlySecondItemCard
                              key={item.productId}
                              name={item.name}
                              licitName={prod?.licitName ?? null}
                              category={prod?.category ?? null}
                              unit={item.unit}
                              q2={item.q2}
                              value={fixes[item.productId]}
                              onChange={(v) =>
                                setFixes((prev) => ({ ...prev, [item.productId]: v }))
                              }
                            />
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* 3. Só na 1ª digitação */}
                  {partitioned.onlyFirst.length > 0 && (
                    <section className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 px-0.5">
                        <div className="flex items-center gap-2">
                          <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                            Ficaram de fora da 2ª digitação
                          </h3>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            ({partitioned.onlyFirst.length})
                          </span>
                        </div>
                        <span className="text-[11px] text-muted-foreground hidden sm:inline">
                          Existiam apenas na 1ª digitação
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {partitioned.onlyFirst.map((item) => {
                          const prod = productById.get(item.productId);
                          return (
                            <OnlyFirstItemCard
                              key={item.productId}
                              name={item.name}
                              licitName={prod?.licitName ?? null}
                              category={prod?.category ?? null}
                              unit={item.unit}
                              q1={item.q1}
                              value={fixes[item.productId]}
                              onChange={(v) =>
                                setFixes((prev) => ({ ...prev, [item.productId]: v }))
                              }
                            />
                          );
                        })}
                      </div>
                    </section>
                  )}
                </div>
              )}

              {/* Rodapé etapa 2 */}
              <div className="flex items-center gap-2 shrink-0 pt-2 border-t border-border/70 flex-wrap">
                {totalPending > 0 ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-9 px-2.5 gap-1.5 text-muted-foreground hover:text-foreground"
                      onClick={() => setStep("typing")}
                      disabled={busy}
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Voltar à digitação
                    </Button>

                    <div className="hidden md:flex items-center gap-1.5 text-xs text-muted-foreground ml-1">
                      <span className="font-mono font-semibold text-foreground tabular-nums">
                        {summary.keptCount}
                      </span>
                      <span>
                        {summary.keptCount === 1 ? "confirmado" : "confirmados"}
                      </span>
                      {summary.removedCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-border">·</span>
                          <span className="text-destructive font-medium tabular-nums">
                            {summary.removedCount}{" "}
                            {summary.removedCount === 1 ? "removido" : "removidos"}
                          </span>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground hidden sm:block">
                    A escola está 100% conferida e liberada.
                  </span>
                )}

                <div className="ml-auto flex items-center gap-2">
                  {totalPending > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-9"
                      onClick={() => {
                        onOpenChange(false);
                        onDone();
                      }}
                      disabled={busy}
                    >
                      Resolver depois
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    className="h-9 gap-1.5 shadow-xs"
                    onClick={applyFixes}
                    disabled={busy}
                  >
                    {busy ? (
                      <LoaderCircle className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    {totalPending > 0
                      ? `Confirmar e salvar (${totalPending})`
                      : "Concluir"}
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

/* ── Blocos internos de decisão ─────────────────────────────────────────── */

function MetricCell({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "emerald" | "destructive" | "amber" | "sky" | "muted";
}) {
  const toneClass = {
    emerald: "text-emerald-700 dark:text-emerald-400",
    destructive: "text-destructive",
    amber: "text-amber-700 dark:text-amber-400",
    sky: "text-sky-700 dark:text-sky-400",
    muted: "text-muted-foreground/60",
  }[tone];

  return (
    <div className="px-3 py-2.5 text-center">
      <div className={cn("font-mono text-xl font-bold tabular-nums leading-none", toneClass)}>
        {value}
      </div>
      <div className="text-[11px] font-medium text-muted-foreground mt-1">
        {label}
      </div>
    </div>
  );
}

function ItemCardHeader({
  name,
  licitName,
  category,
  meta,
}: {
  name: string;
  licitName: string | null;
  category: string | null;
  meta: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0">
        {category && <CatDot cat={category} />}
        <span
          className="text-[14px] font-semibold text-foreground truncate"
          title={licitName ?? name}
        >
          {name}
        </span>
      </div>
      <span className="text-[11px] font-mono text-muted-foreground tabular-nums shrink-0">
        {meta}
      </span>
    </div>
  );
}

function DecisionTile({
  label,
  valueText,
  unit,
  selected,
  destructive,
  onClick,
}: {
  label: string;
  valueText: string;
  unit?: string;
  selected: boolean;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "group relative flex flex-col justify-between gap-1.5 rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
        selected
          ? destructive
            ? "border-destructive/75 bg-destructive/[0.08] dark:bg-destructive/[0.15] ring-1 ring-destructive/25"
            : "border-primary bg-primary/[0.08] dark:bg-primary/[0.14] ring-1 ring-primary/30"
          : destructive
            ? "border-border bg-muted/20 hover:border-destructive/45 hover:bg-destructive/[0.04]"
            : "border-border bg-muted/20 hover:border-foreground/25 hover:bg-muted/45",
      )}
    >
      <div className="flex items-center justify-between gap-2 w-full">
        <span
          className={cn(
            "text-[11px] font-medium leading-none",
            selected
              ? destructive
                ? "text-destructive font-semibold"
                : "text-primary font-semibold"
              : "text-muted-foreground",
          )}
        >
          {label}
        </span>
        <span
          className={cn(
            "w-4 h-4 rounded-full border inline-flex items-center justify-center shrink-0 transition-colors",
            selected
              ? destructive
                ? "border-destructive bg-destructive text-white"
                : "border-primary bg-primary text-primary-foreground"
              : "border-border/90 bg-background/70 group-hover:border-muted-foreground/50",
          )}
        >
          {selected && (destructive ? <Trash2 className="w-2.5 h-2.5" /> : <Check className="w-2.5 h-2.5" />)}
        </span>
      </div>

      <div className="flex items-baseline gap-1 min-w-0">
        <span
          className={cn(
            "font-mono text-[15px] font-bold tabular-nums leading-tight truncate",
            destructive
              ? selected
                ? "text-destructive"
                : "text-destructive/80"
              : "text-foreground",
          )}
        >
          {valueText}
        </span>
        {unit && (
          <span className="text-[11px] font-mono text-muted-foreground shrink-0">
            {unit}
          </span>
        )}
      </div>
    </button>
  );
}

function CustomValueTile({
  unit,
  selected,
  value,
  raw,
  onActivate,
  onChangeRaw,
}: {
  unit: string;
  selected: boolean;
  value: number | undefined;
  raw: string | null;
  onActivate: () => void;
  onChangeRaw: (nextRaw: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (selected) {
      const id = requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [selected]);

  if (!selected) {
    return (
      <button
        type="button"
        aria-pressed={false}
        onClick={onActivate}
        className="group flex flex-col justify-between gap-1.5 rounded-xl border border-dashed border-border bg-muted/10 px-3 py-2.5 text-left transition-all cursor-pointer hover:border-foreground/30 hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
      >
        <div className="flex items-center justify-between gap-2 w-full">
          <span className="text-[11px] font-medium text-muted-foreground leading-none">
            Outro valor
          </span>
          <PencilLine className="w-3.5 h-3.5 text-muted-foreground/70 group-hover:text-foreground transition-colors" />
        </div>
        <span className="text-xs font-medium text-muted-foreground group-hover:text-foreground transition-colors">
          Digitar quantidade…
        </span>
      </button>
    );
  }

  return (
    <div className="flex flex-col justify-between gap-1.5 rounded-xl border border-primary bg-primary/[0.08] dark:bg-primary/[0.14] ring-1 ring-primary/30 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-primary leading-none">
          Outro valor
        </span>
        <span className="w-4 h-4 rounded-full bg-primary text-primary-foreground inline-flex items-center justify-center shrink-0">
          <Check className="w-2.5 h-2.5" />
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <Input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-label={`Outro valor em ${unit}`}
          placeholder="0"
          className="qty-input h-7 px-2 text-sm font-mono font-bold text-left tabular-nums bg-background/95 dark:bg-background/80 border-primary/40"
          value={raw ?? (value !== undefined ? fmtQty(value) : "")}
          onChange={(e) => onChangeRaw(e.target.value)}
        />
        <span className="text-[11px] font-mono text-muted-foreground shrink-0">
          {unit}
        </span>
      </div>
    </div>
  );
}

function DifferentItemCard({
  name,
  licitName,
  category,
  unit,
  q1,
  q2,
  deltaLabel,
  value,
  onChange,
}: {
  name: string;
  licitName: string | null;
  category: string | null;
  unit: string;
  q1: number;
  q2: number;
  deltaLabel: string;
  value: number | undefined;
  onChange: (v: number) => void;
}) {
  const [customOpen, setCustomOpen] = useState(false);
  const [raw, setRaw] = useState<string | null>(null);
  const choice = resolveDifferentChoice({ q1, q2 }, value, customOpen);

  return (
    <div className="rounded-xl border border-border bg-card p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      <ItemCardHeader
        name={name}
        licitName={licitName}
        category={category}
        meta={`Diferença: ${deltaLabel}`}
      />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <DecisionTile
          label="1ª digitação"
          valueText={fmtQty(q1)}
          unit={unit}
          selected={choice === "first"}
          onClick={() => {
            setCustomOpen(false);
            setRaw(null);
            onChange(q1);
          }}
        />
        <DecisionTile
          label="2ª digitação"
          valueText={fmtQty(q2)}
          unit={unit}
          selected={choice === "second"}
          onClick={() => {
            setCustomOpen(false);
            setRaw(null);
            onChange(q2);
          }}
        />
        <CustomValueTile
          unit={unit}
          selected={choice === "custom"}
          value={value}
          raw={raw}
          onActivate={() => {
            setCustomOpen(true);
            setRaw(value !== undefined ? fmtQty(value) : "");
          }}
          onChangeRaw={(nextRaw) => {
            setRaw(nextRaw);
            onChange(parseQty(nextRaw));
          }}
        />
      </div>
    </div>
  );
}

function OnlySecondItemCard({
  name,
  licitName,
  category,
  unit,
  q2,
  value,
  onChange,
}: {
  name: string;
  licitName: string | null;
  category: string | null;
  unit: string;
  q2: number;
  value: number | undefined;
  onChange: (v: number) => void;
}) {
  const [customOpen, setCustomOpen] = useState(false);
  const [raw, setRaw] = useState<string | null>(null);
  const choice = resolveOnlySecondChoice({ q2 }, value, customOpen);

  return (
    <div className="rounded-xl border border-border bg-card p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      <ItemCardHeader
        name={name}
        licitName={licitName}
        category={category}
        meta="Só na 2ª digitação"
      />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <DecisionTile
          label="Incluir pedido"
          valueText={fmtQty(q2)}
          unit={unit}
          selected={choice === "include"}
          onClick={() => {
            setCustomOpen(false);
            setRaw(null);
            onChange(q2);
          }}
        />
        <DecisionTile
          label="Não lançar"
          valueText="Descartar"
          destructive
          selected={choice === "discard"}
          onClick={() => {
            setCustomOpen(false);
            setRaw(null);
            onChange(0);
          }}
        />
        <CustomValueTile
          unit={unit}
          selected={choice === "custom"}
          value={value}
          raw={raw}
          onActivate={() => {
            setCustomOpen(true);
            setRaw(value && value > 0 ? fmtQty(value) : fmtQty(q2));
          }}
          onChangeRaw={(nextRaw) => {
            setRaw(nextRaw);
            onChange(parseQty(nextRaw));
          }}
        />
      </div>
    </div>
  );
}

function OnlyFirstItemCard({
  name,
  licitName,
  category,
  unit,
  q1,
  value,
  onChange,
}: {
  name: string;
  licitName: string | null;
  category: string | null;
  unit: string;
  q1: number;
  value: number | undefined;
  onChange: (v: number) => void;
}) {
  const [customOpen, setCustomOpen] = useState(false);
  const [raw, setRaw] = useState<string | null>(null);
  const choice = resolveOnlyFirstChoice({ q1 }, value, customOpen);

  return (
    <div className="rounded-xl border border-border bg-card p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      <ItemCardHeader
        name={name}
        licitName={licitName}
        category={category}
        meta="Ausente na 2ª"
      />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <DecisionTile
          label="Manter da 1ª"
          valueText={fmtQty(q1)}
          unit={unit}
          selected={choice === "keep"}
          onClick={() => {
            setCustomOpen(false);
            setRaw(null);
            onChange(q1);
          }}
        />
        <DecisionTile
          label="Remover item"
          valueText="Zerar pedido"
          destructive
          selected={choice === "remove"}
          onClick={() => {
            setCustomOpen(false);
            setRaw(null);
            onChange(0);
          }}
        />
        <CustomValueTile
          unit={unit}
          selected={choice === "custom"}
          value={value}
          raw={raw}
          onActivate={() => {
            setCustomOpen(true);
            setRaw(value && value > 0 ? fmtQty(value) : fmtQty(q1));
          }}
          onChangeRaw={(nextRaw) => {
            setRaw(nextRaw);
            onChange(parseQty(nextRaw));
          }}
        />
      </div>
    </div>
  );
}
