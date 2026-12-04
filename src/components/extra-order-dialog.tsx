"use client";

// ─── Pedido Extra Fornecedor (diálogo compartilhado) ─────────────────────────
// Usado tanto em Lançamento quanto em Impressos para gerar pedido adicional a
// um fornecedor fora do ciclo semanal (POST /api/orders { action: "extra" }).

import { useEffect, useMemo, useState } from "react";
import { api, fmtQty, parseQty } from "@/store/app-store";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FilePlus2,
  Filter,
  LoaderCircle,
  Package,
  Search,
  X,
} from "lucide-react";
import { phaseSeqOf, shortSchool } from "@/lib/school-format";
import { normalizeSearch } from "@/lib/dashboard-pulse";
import { EmptyIllustration } from "@/components/empty-illustration";
import { MilestoneCheck } from "@/components/milestone-check";

export type ExtraOrderMode = "fornecedor" | "estocavel";

interface LicitRow {
  productId: string;
  product: string;
  unit: string;
  licitName: string | null;
  active: boolean;
  isStockable: boolean;
}
interface SupRow {
  id: string;
  name: string;
  active: boolean;
  licitations: LicitRow[];
}

export function ExtraOrderDialog({
  open,
  onOpenChange,
  weekId,
  mode = "fornecedor",
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  weekId: string;
  mode?: ExtraOrderMode;
  onCreated?: () => void;
}) {
  const [suppliers, setSuppliers] = useState<SupRow[]>([]);
  const [allSchools, setAllSchools] = useState<
    { id: string; name: string; phase: string | null }[]
  >([]);
  const [xSupplier, setXSupplier] = useState("");
  const [xItems, setXItems] = useState<Record<string, Record<string, number>>>({});
  const [xDrafts, setXDrafts] = useState<Record<string, string>>({});
  const [xReason, setXReason] = useState("");
  const [xCd, setXCd] = useState(false);
  const [xDest, setXDest] = useState<Record<string, boolean>>({});
  const [schoolSearch, setSchoolSearch] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [onlyFilled, setOnlyFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openWeekId, setOpenWeekId] = useState("");
  const [prevOpen, setPrevOpen] = useState(false);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setXSupplier("");
      setXItems({});
      setXReason("");
      setXDrafts({});
      setXCd(mode === "estocavel");
      setXDest({});
      setSchoolSearch("");
      setProductSearch("");
      setOnlyFilled(false);
      setOpenWeekId(weekId);
    }
  }

  useEffect(() => {
    api<{ suppliers: SupRow[] }>("/api/suppliers")
      .then((r) => setSuppliers(r.suppliers.filter((s) => s.active)))
      .catch(() => {});
    api<{ schools: { id: string; name: string; phase: string | null }[] }>("/api/schools")
      .then((r) =>
        setAllSchools(
          [...r.schools].sort(
            (a, b) =>
              phaseSeqOf(a.name, a.phase) - phaseSeqOf(b.name, b.phase) ||
              a.name.localeCompare(b.name),
          ),
        ),
      )
      .catch(() => {});
  }, []);

  const supList = useMemo(
    () =>
      mode === "estocavel"
        ? suppliers.filter((s) =>
            s.licitations.some((l) => l.active && l.isStockable),
          )
        : suppliers,
    [suppliers, mode],
  );
  const licitsOf = (s: SupRow | undefined) =>
    (s?.licitations ?? []).filter(
      (l) => l.active && (mode !== "estocavel" || l.isStockable),
    );

  const xDests = useMemo(
    () => [
      ...(xCd ? [{ key: "CD", label: "CD", full: "CD — reposição de estoque" }] : []),
      ...allSchools
        .filter((s) => xDest[s.id])
        .map((s) => ({ key: s.id, label: shortSchool(s.name, 14), full: s.name })),
    ],
    [xCd, xDest, allSchools],
  );

  const visibleSchools = useMemo(() => {
    const q = normalizeSearch(schoolSearch.trim());
    if (!q) return allSchools;
    return allSchools.filter((s) => normalizeSearch(s.name).includes(q));
  }, [allSchools, schoolSearch]);

  const selectedSchoolsCount = useMemo(
    () => allSchools.filter((s) => xDest[s.id]).length,
    [allSchools, xDest],
  );

  const filledItemsCount = useMemo(
    () =>
      Object.values(xItems).filter((byDest) =>
        xDests.some((d) => (byDest[d.key] ?? 0) > 0),
      ).length,
    [xItems, xDests],
  );

  const sup = suppliers.find((s) => s.id === xSupplier);
  const licits = licitsOf(sup);

  const visibleLicits = useMemo(() => {
    const q = normalizeSearch(productSearch.trim());
    return licits.filter((l) => {
      if (onlyFilled) {
        const byDest = xItems[l.productId] ?? {};
        if (!xDests.some((d) => (byDest[d.key] ?? 0) > 0)) return false;
      }
      if (!q) return true;
      return (
        normalizeSearch(l.product).includes(q) ||
        normalizeSearch(l.licitName ?? "").includes(q) ||
        normalizeSearch(l.unit).includes(q)
      );
    });
  }, [licits, productSearch, onlyFilled, xItems, xDests]);

  const submit = async () => {
    if (!xSupplier) return toast.error("Escolha o fornecedor");
    if (mode === "fornecedor" && !xCd && xDests.length === 0) {
      return toast.error(
        "Informe o destino — marque o CD ou a(s) unidade(s) que vai(vão) receber",
      );
    }
    const items = Object.entries(xItems).flatMap(([productId, byDest]) =>
      xDests
        .filter((d) => (byDest[d.key] ?? 0) > 0)
        .map((d) => ({
          productId,
          schoolId: d.key === "CD" ? null : d.key,
          quantity: byDest[d.key],
        })),
    );
    if (items.length === 0)
      return toast.error("Acrescente pelo menos 1 item na matriz");
    if (xReason.trim().length < 3)
      return toast.error("Descreva o motivo (mínimo 3 letras)");
    setBusy(true);
    try {
      await api("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          action: "extra",
          weekId: openWeekId,
          supplierId: xSupplier,
          items,
          reason: xReason.trim(),
          cd: mode === "estocavel" ? true : xCd,
          schoolIds:
            mode === "estocavel"
              ? []
              : xDests.filter((d) => d.key !== "CD").map((d) => d.key),
        }),
      });
      toast.success("Pedido extra gerado — disponível em Impressos", {
        icon: <MilestoneCheck size={20} />,
      });
      onOpenChange(false);
      onCreated?.();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[min(52rem,calc(100%-2rem))] max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0 rounded-2xl">
        {/* Cabeçalho unificado */}
        <div className="px-6 py-4 border-b border-border bg-gradient-to-br from-emerald-950/[0.05] via-transparent to-transparent dark:from-emerald-500/[0.09] shrink-0">
          <DialogHeader className="space-y-1 text-left pr-8">
            <DialogTitle className="flex items-center gap-2.5 text-base font-bold tracking-tight">
              <span className="w-8 h-8 rounded-lg bg-primary/12 text-primary grid place-items-center shrink-0">
                {mode === "estocavel" ? (
                  <Package className="w-4 h-4" />
                ) : (
                  <FilePlus2 className="w-4 h-4" />
                )}
              </span>
              {mode === "estocavel"
                ? "Pedido Extra Estocável"
                : "Pedido Extra Fornecedor"}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {mode === "estocavel"
                ? "Reposição de estocáveis junto ao fornecedor com entrega direta no CD."
                : "Pedido complementar emitido em documento próprio, sem alterar os pedidos regulares da semana."}
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-6 space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Fornecedor</Label>
            <Select
              value={xSupplier}
              onValueChange={(v) => {
                setXSupplier(v);
                setXItems({});
                setXDrafts({});
                setProductSearch("");
                setOnlyFilled(false);
              }}
            >
              <SelectTrigger className="h-10 bg-background/70">
                <SelectValue placeholder="Escolher fornecedor" />
              </SelectTrigger>
              <SelectContent>
                {supList.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                    {licitsOf(s).length === 0
                      ? mode === "estocavel"
                        ? ""
                        : " (sem itens licitados)"
                      : ""}
                  </SelectItem>
                ))}
                {supList.length === 0 && (
                  <div className="px-3 py-2 text-xs text-muted-foreground">
                    Nenhum fornecedor ativo com itens licitados.
                  </div>
                )}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-semibold">Destino da entrega</Label>
              {mode === "fornecedor" && (selectedSchoolsCount > 0 || xCd) && (
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="font-mono text-muted-foreground tabular-nums">
                    {xDests.length}{" "}
                    {xDests.length === 1 ? "destino marcado" : "destinos marcados"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setXCd(false);
                      setXDest({});
                    }}
                    className="text-muted-foreground hover:text-destructive transition-colors"
                  >
                    Limpar
                  </button>
                </div>
              )}
            </div>

            {mode === "estocavel" ? (
              <div className="flex items-center gap-2 text-xs rounded-xl border border-border/80 px-3 h-9 bg-muted/35">
                <Package className="w-3.5 h-3.5 shrink-0 text-primary" />
                <span>
                  <strong>CD — reposição de estoque</strong> (destino fixo)
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    className={cn(
                      "flex items-center gap-2.5 rounded-xl border px-3 h-9 cursor-pointer transition-colors shrink-0",
                      xCd
                        ? "border-primary/45 bg-primary/[0.06]"
                        : "border-border/80 bg-background/50 hover:border-border",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="accent-primary w-4 h-4"
                      checked={xCd}
                      onChange={(e) => setXCd(e.target.checked)}
                    />
                    <span className="text-xs font-semibold">
                      CD — reposição de estoque
                    </span>
                  </label>

                  <div className="relative flex-1 min-w-44">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={schoolSearch}
                      onChange={(e) => setSchoolSearch(e.target.value)}
                      placeholder="Filtrar escola…"
                      className="pl-8 pr-8 h-9 text-xs bg-background/70"
                    />
                    {schoolSearch && (
                      <button
                        type="button"
                        aria-label="Limpar busca de escola"
                        onClick={() => setSchoolSearch("")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-40 overflow-y-auto thin-scroll pr-0.5">
                  {visibleSchools.map((s) => {
                    const checked = xDest[s.id] ?? false;
                    return (
                      <label
                        key={s.id}
                        className={cn(
                          "flex items-center gap-2 rounded-xl border px-2.5 h-8 cursor-pointer transition-colors",
                          checked
                            ? "border-primary/45 bg-primary/[0.06]"
                            : "border-border/80 bg-background/50 hover:border-border",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="accent-primary w-3.5 h-3.5 shrink-0"
                          checked={checked}
                          onChange={(e) =>
                            setXDest((d) => ({ ...d, [s.id]: e.target.checked }))
                          }
                        />
                        <span className="text-xs truncate" title={s.name}>
                          {s.name}
                        </span>
                      </label>
                    );
                  })}
                  {visibleSchools.length === 0 && (
                    <div className="col-span-full py-4 text-center text-xs text-muted-foreground rounded-xl border border-dashed">
                      Nenhuma escola encontrada para “{schoolSearch.trim()}”.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {xSupplier && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold">
                  Itens licitados por destino
                </Label>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {filledItemsCount}{" "}
                  {filledItemsCount === 1 ? "item preenchido" : "itens preenchidos"}
                </span>
              </div>

              {xDests.length === 0 ? (
                <p className="text-xs text-muted-foreground rounded-xl border border-dashed border-border p-4 text-center">
                  Marque o CD ou ao menos uma unidade acima para preencher as
                  quantidades.
                </p>
              ) : (
                <>
                  {licits.length > 0 && (
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          value={productSearch}
                          onChange={(e) => setProductSearch(e.target.value)}
                          placeholder="Filtrar produto licitado…"
                          className="pl-8 pr-8 h-8 text-xs bg-background/70"
                        />
                        {productSearch && (
                          <button
                            type="button"
                            aria-label="Limpar busca de produto"
                            onClick={() => setProductSearch("")}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setOnlyFilled((v) => !v)}
                        className={cn(
                          "h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap",
                          onlyFilled
                            ? "border-primary bg-primary/10 text-primary font-semibold"
                            : "border-border bg-background/70 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Filter className="w-3 h-3" />
                        Só preenchidos ({filledItemsCount})
                      </button>
                    </div>
                  )}

                  <div className="overflow-auto thin-scroll rounded-xl border border-border max-h-60 bg-card">
                    <table
                      className="text-xs tabular-nums border-separate border-spacing-0 w-full"
                      style={{ minWidth: 220 + xDests.length * 78 + 74 }}
                    >
                      <thead className="sticky top-0 z-20">
                        <tr className="bg-muted text-[11px] text-muted-foreground">
                          <th className="text-left px-3 py-2 border-r border-b border-border sticky left-0 z-30 bg-muted min-w-[190px] font-semibold">
                            Produto
                          </th>
                          {xDests.map((d) => (
                            <th
                              key={d.key}
                              className="px-1.5 py-2 border-r border-b border-border min-w-[78px] font-semibold"
                              title={d.full}
                            >
                              <span className="block text-[10px] leading-[1.2] text-center line-clamp-2">
                                {d.label}
                              </span>
                            </th>
                          ))}
                          <th className="px-2.5 py-2 text-right sticky right-0 z-30 bg-muted border-l border-b border-border min-w-[74px] font-bold text-primary">
                            TOTAL
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleLicits.map((l) => {
                          const byDest = xItems[l.productId] ?? {};
                          const tot = xDests.reduce(
                            (s, d) => s + (byDest[d.key] ?? 0),
                            0,
                          );
                          return (
                            <tr
                              key={l.productId}
                              className="hover:bg-muted/25 transition-colors"
                            >
                              <td
                                className="px-3 py-1.5 border-r border-b border-border/60 sticky left-0 z-10 bg-card"
                                title={l.licitName ?? l.product}
                              >
                                <div className="font-medium text-foreground leading-snug">
                                  {l.licitName ?? l.product}
                                </div>
                                <div className="text-[10px] font-mono text-muted-foreground">
                                  {l.unit}
                                </div>
                              </td>
                              {xDests.map((d) => {
                                const dkey = `${l.productId}:${d.key}`;
                                return (
                                  <td
                                    key={d.key}
                                    className="border-r border-b border-border/60 px-1 py-1"
                                  >
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      autoComplete="off"
                                      placeholder="0"
                                      aria-label={`${l.product} para ${d.full} em ${l.unit}`}
                                      className="qty-input h-7 w-full text-xs font-mono text-right bg-background/70"
                                      value={xDrafts[dkey] ?? (byDest[d.key] ?? "")}
                                      onChange={(e) => {
                                        setXDrafts((s) => ({
                                          ...s,
                                          [dkey]: e.target.value,
                                        }));
                                        const v = parseQty(e.target.value);
                                        setXItems((s) => ({
                                          ...s,
                                          [l.productId]: {
                                            ...(s[l.productId] ?? {}),
                                            [d.key]: v,
                                          },
                                        }));
                                      }}
                                    />
                                  </td>
                                );
                              })}
                              <td className="px-2.5 py-1.5 text-right font-mono font-bold sticky right-0 z-10 bg-card border-l border-b border-border/60 whitespace-nowrap">
                                {tot > 0 ? (
                                  <>
                                    {fmtQty(tot)}{" "}
                                    <span className="text-[10px] font-normal text-muted-foreground">
                                      {l.unit}
                                    </span>
                                  </>
                                ) : (
                                  "·"
                                )}
                              </td>
                            </tr>
                          );
                        })}
                        {visibleLicits.length === 0 && licits.length > 0 && (
                          <tr>
                            <td
                              colSpan={xDests.length + 2}
                              className="px-4 py-7 text-center"
                            >
                              <EmptyIllustration
                                variant={onlyFilled ? "clipboard" : "search"}
                                className="w-14 h-14 mb-1.5"
                              />
                              <p className="text-xs font-medium text-foreground">
                                {onlyFilled
                                  ? "Nenhum item preenchido ainda."
                                  : "Nenhum produto licitado encontrado."}
                              </p>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="mt-2.5 h-7 text-xs"
                                onClick={() => {
                                  setProductSearch("");
                                  setOnlyFilled(false);
                                }}
                              >
                                Limpar filtros
                              </Button>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {licits.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Nenhum item licitado ativo para este fornecedor.
                </p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="x-reason" className="text-xs font-semibold">
              Motivo{" "}
              <span className="font-normal text-muted-foreground">
                (registrado na auditoria)
              </span>
            </Label>
            <Textarea
              id="x-reason"
              rows={2}
              value={xReason}
              onChange={(e) => setXReason(e.target.value)}
              className="bg-background/70 text-sm"
              placeholder="Ex.: reposição emergencial, evento na escola, item faltante…"
            />
          </div>
        </div>

        <DialogFooter className="px-6 py-3.5 border-t border-border bg-muted/25 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancelar
          </Button>
          <Button type="button" onClick={submit} disabled={busy}>
            {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
            Gerar pedido extra
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
