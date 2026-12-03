"use client";

// ─── Pedido Extra Estoque (diálogo compartilhado) ────────────────────────────
// Componente único usado tanto em Lançamento quanto em Impressos para gerar
// guia suplementar de itens estocáveis direto do CD (POST /api/guides
// { action: "supplement" }), garantindo comportamento, rótulo e validação
// 100% idênticos nas duas telas.

import { useEffect, useMemo, useState } from "react";
import { api, parseQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Filter, LoaderCircle, PackagePlus, Search, X } from "lucide-react";
import { phaseSeqOf } from "@/lib/school-format";
import { normalizeSearch } from "@/lib/dashboard-pulse";

interface SchoolOpt {
  id: string;
  name: string;
  phase?: string | null;
}

interface StockProductOpt {
  id: string;
  name: string;
  unit: string;
  isStockable?: boolean;
  active?: boolean;
}

export function ExtraStockDialog({
  open,
  onOpenChange,
  weekId,
  schools: providedSchools,
  stockProducts: providedProducts,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  weekId: string;
  schools?: SchoolOpt[];
  stockProducts?: StockProductOpt[];
  onCreated?: () => void;
}) {
  const [fetchedSchools, setFetchedSchools] = useState<SchoolOpt[]>([]);
  const [fetchedProducts, setFetchedProducts] = useState<StockProductOpt[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const [items, setItems] = useState<Record<string, number>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const [onlyFilled, setOnlyFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openWeekId, setOpenWeekId] = useState("");
  const [prevOpen, setPrevOpen] = useState(false);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setSchoolId("");
      setItems({});
      setDrafts({});
      setReason("");
      setSearch("");
      setOnlyFilled(false);
      setOpenWeekId(weekId);
    }
  }

  // Carrega escolas e estocáveis quando o chamador não os fornecer
  useEffect(() => {
    if (providedSchools && providedProducts) return;
    if (!providedSchools) {
      api<{ schools: (SchoolOpt & { active?: boolean })[] }>("/api/schools")
        .then((r) => {
          const active = r.schools.filter((s) => s.active !== false);
          active.sort((a, b) => phaseSeqOf(a.name, a.phase ?? null) - phaseSeqOf(b.name, b.phase ?? null) || a.name.localeCompare(b.name));
          setFetchedSchools(active);
        })
        .catch(() => {});
    }
    if (!providedProducts) {
      api<{ products: StockProductOpt[] }>("/api/products")
        .then((r) => setFetchedProducts(r.products.filter((p) => p.active !== false && p.isStockable)))
        .catch(() => {});
    }
  }, [providedSchools, providedProducts]);

  const schools = providedSchools ?? fetchedSchools;
  const products = providedProducts ?? fetchedProducts;

  const filledCount = useMemo(
    () => Object.values(items).filter((v) => v > 0).length,
    [items],
  );

  const visibleProducts = useMemo(() => {
    const q = normalizeSearch(search.trim());
    return products.filter((p) => {
      if (onlyFilled && !(items[p.id] > 0)) return false;
      if (!q) return true;
      return normalizeSearch(p.name).includes(q) || normalizeSearch(p.unit).includes(q);
    });
  }, [products, search, onlyFilled, items]);

  const submit = async () => {
    if (!schoolId) return toast.error("Escolha a escola");
    const list = Object.entries(items)
      .filter(([, q]) => q > 0)
      .map(([productId, quantity]) => ({ productId, quantity }));
    if (list.length === 0) return toast.error("Acrescente pelo menos 1 item");
    if (reason.trim().length < 3) return toast.error("Descreva o motivo (mínimo 3 letras)");
    setBusy(true);
    try {
      const r = await api<{ ok: boolean; guideId: string; applied: number }>("/api/guides", {
        method: "POST",
        body: JSON.stringify({
          action: "supplement",
          weekId: openWeekId,
          schoolId,
          items: list,
          reason: reason.trim(),
        }),
      });
      toast.success(`${r.applied} item${r.applied > 1 ? "s" : ""} aplicado${r.applied > 1 ? "s" : ""} — guia suplementar gerada com baixa no estoque`);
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
      <DialogContent className="sm:max-w-[min(38rem,calc(100%-2rem))] max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0">
        {/* Cabeçalho unificado */}
        <div className="px-6 py-4 border-b border-border bg-gradient-to-br from-emerald-950/[0.05] via-transparent to-transparent dark:from-emerald-500/[0.09] shrink-0">
          <DialogHeader className="space-y-1 text-left">
            <DialogTitle className="flex items-center gap-2 text-base font-bold tracking-tight">
              <span className="w-8 h-8 rounded-lg bg-primary/12 text-primary grid place-items-center shrink-0">
                <PackagePlus className="w-4 h-4" />
              </span>
              Pedido Extra Estoque
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Guia suplementar de estocáveis do CD para uma unidade — sem alterar guias já despachadas, com baixa imediata no estoque físico.
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-6 space-y-4">
          {/* Escola destino */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Unidade escolar</Label>
            <Select value={schoolId} onValueChange={setSchoolId}>
              <SelectTrigger className="h-10 bg-background/70">
                <SelectValue placeholder="Escolher unidade" />
              </SelectTrigger>
              <SelectContent>
                {schools.map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Lista de estocáveis com busca */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-semibold">Itens estocáveis do CD</Label>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {filledCount} {filledCount === 1 ? "selecionado" : "selecionados"}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filtrar produto estocável…"
                  className="pl-8 pr-8 h-8 text-xs bg-background/70"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Limpar busca"
                    onClick={() => setSearch("")}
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
                Só preenchidos ({filledCount})
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-60 overflow-y-auto thin-scroll pr-0.5">
              {visibleProducts.map((p) => {
                const hasVal = (items[p.id] ?? 0) > 0;
                return (
                  <div
                    key={p.id}
                    className={cn(
                      "flex items-center gap-2 rounded-xl border px-2.5 h-9 transition-colors",
                      hasVal
                        ? "border-primary/40 bg-primary/[0.06]"
                        : "border-border/80 bg-background/50 hover:border-border",
                    )}
                  >
                    <span className="text-xs font-medium truncate flex-1" title={p.name}>{p.name}</span>
                    <Input
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0"
                      className="qty-input h-7 w-16 text-xs font-mono text-right bg-card"
                      value={drafts[p.id] ?? (items[p.id] ?? "")}
                      onChange={(e) => {
                        setDrafts((s) => ({ ...s, [p.id]: e.target.value }));
                        const v = parseQty(e.target.value);
                        setItems((s) => ({ ...s, [p.id]: v }));
                      }}
                    />
                    <span className="text-[10px] font-mono text-muted-foreground w-6 shrink-0">{p.unit}</span>
                  </div>
                );
              })}
              {visibleProducts.length === 0 && (
                <div className="col-span-full py-6 text-center text-xs text-muted-foreground rounded-xl border border-dashed">
                  {onlyFilled ? "Nenhum item preenchido ainda." : "Nenhum produto estocável encontrado."}
                </div>
              )}
            </div>
          </div>

          {/* Motivo */}
          <div className="space-y-1.5">
            <Label htmlFor="extra-stock-reason" className="text-xs font-semibold">
              Motivo <span className="font-normal text-muted-foreground">(registrado na auditoria)</span>
            </Label>
            <Textarea
              id="extra-stock-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex.: acréscimo de turma, faltou no lote original, evento escolar…"
              className="bg-background/70 text-sm"
            />
          </div>
        </div>

        <DialogFooter className="px-6 py-3.5 border-t border-border bg-muted/25 shrink-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button type="button" onClick={submit} disabled={busy}>
            {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
            Gerar guia suplementar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
