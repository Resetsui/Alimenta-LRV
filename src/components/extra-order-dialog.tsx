"use client";

// ─── Pedido Extra (diálogo compartilhado) · v0.42 ────────────────────────────
// O diálogo de pedido extra que vivia só no Impressos, agora aberto também do
// Lançamento — UMA implementação para as duas views (nada de cópia de regra
// divergindo). Dois modos:
//   · "fornecedor" — igual ao de sempre: fornecedor + itens licitados dele,
//     destino CD e/ou unidades, cada destino com a sua quantidade;
//   · "estocavel"  — reposição do estoque do CD: destino FIXO "CD — reposição
//     de estoque" e só itens licitados ESTOCÁVEIS do fornecedor.
// Grava via POST /api/orders { action: "extra" } — o pedido sai no Impressos
// no mesmo formato do pedido semanal, sem tocar nos pedidos da semana.

import { useEffect, useMemo, useState } from "react";
import { api, fmtQty, parseQty } from "@/store/app-store";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FilePlus2, LoaderCircle, Package } from "lucide-react";
import { phaseSeqOf, shortSchool } from "@/lib/school-format";

export type ExtraOrderMode = "fornecedor" | "estocavel";

interface LicitRow {
  productId: string; product: string; unit: string; licitName: string | null;
  active: boolean; isStockable: boolean;
}
interface SupRow { id: string; name: string; active: boolean; licitations: LicitRow[] }

export function ExtraOrderDialog({ open, onOpenChange, weekId, mode, onCreated }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  weekId: string;
  mode: ExtraOrderMode;
  onCreated?: () => void;
}) {
  const [suppliers, setSuppliers] = useState<SupRow[]>([]);
  const [allSchools, setAllSchools] = useState<{ id: string; name: string; phase: string | null }[]>([]);
  const [xSupplier, setXSupplier] = useState("");
  // v0.25 — quantidade POR DESTINO: productId → (chave do destino → qtd).
  // A chave "CD" é o estoque; o demais é o id da escola/unidade marcada.
  const [xItems, setXItems] = useState<Record<string, Record<string, number>>>({});
  // v0.45 — digitação bruta por célula ("productId:destKey" → string): o input
  // não re-deriva o valor do estado numérico (Number(x)||0 comia o separador)
  const [xDrafts, setXDrafts] = useState<Record<string, string>>({});
  const [xReason, setXReason] = useState("");
  // destino do pedido extra: CD e/ou escolas/unidades que vão receber
  const [xCd, setXCd] = useState(false);
  const [xDest, setXDest] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  // v0.46 — semana capturada na abertura (ver useEffect acima)
  const [openWeekId, setOpenWeekId] = useState("");

  // fornecedores + itens licitados + unidades — carrega 1x (o diálogo vive
  // montado na view; abre e fecha sem refetch)
  useEffect(() => {
    api<{ suppliers: SupRow[] }>("/api/suppliers")
      .then((r) => setSuppliers(r.suppliers.filter((s) => s.active)))
      .catch(() => {});
    api<{ schools: { id: string; name: string; phase: string | null }[] }>("/api/schools")
      .then((r) => setAllSchools(
        [...r.schools].sort((a, b) => phaseSeqOf(a.name, a.phase) - phaseSeqOf(b.name, b.phase) || a.name.localeCompare(b.name)),
      ))
      .catch(() => {});
  }, []);

  // estado limpo a cada abertura (o gatilho antigo do impressos fazia igual);
  // modo estocável nasce com o CD marcado — o destino dele é sempre o CD
  useEffect(() => {
    if (open) {
      setXSupplier(""); setXItems({}); setXReason("");
      setXDrafts({});
      setXCd(mode === "estocavel"); setXDest({});
      // v0.46 — a semana é CAPTURADA na abertura: o weekId é prop viva e, com
      // a semana ativa sincronizada entre abas (v0.45), trocar a semana num
      // atalho não pode redirecionar o pedido extra para a semana errada
      setOpenWeekId(weekId);
    }
  }, [open, mode, weekId]);

  // estocável: só fornecedores com licitação ATIVA de estocável
  const supList = useMemo(
    () => mode === "estocavel"
      ? suppliers.filter((s) => s.licitations.some((l) => l.active && l.isStockable))
      : suppliers,
    [suppliers, mode],
  );
  const licitsOf = (s: SupRow | undefined) =>
    (s?.licitations ?? []).filter((l) => l.active && (mode !== "estocavel" || l.isStockable));

  // destinos ativos (CD + unidades marcadas, na ordem da rede) — viram as
  // colunas da matriz de digitação e as colunas do impresso
  const xDests = useMemo(
    () => [
      ...(xCd ? [{ key: "CD", label: "CD", full: "CD — reposição de estoque" }] : []),
      ...allSchools.filter((s) => xDest[s.id]).map((s) => ({ key: s.id, label: shortSchool(s.name, 14), full: s.name })),
    ],
    [xCd, xDest, allSchools],
  );

  const submit = async () => {
    if (!xSupplier) return toast.error("Escolha o fornecedor");
    if (mode === "fornecedor" && !xCd && xDests.length === 0) {
      return toast.error("Informe o destino — marque o CD ou a(s) escola(s)/unidade(s) que vai(vão) receber");
    }
    // achata a matriz produto × destino em 1 linha por célula preenchida
    const items = Object.entries(xItems).flatMap(([productId, byDest]) =>
      xDests
        .filter((d) => (byDest[d.key] ?? 0) > 0)
        .map((d) => ({ productId, schoolId: d.key === "CD" ? null : d.key, quantity: byDest[d.key] })),
    );
    if (items.length === 0) return toast.error("Acrescente pelo menos 1 item — digite a quantidade nas células da matriz");
    if (xReason.trim().length < 3) return toast.error("Descreva o motivo (mínimo 3 letras)");
    setBusy(true);
    try {
      await api("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          action: "extra", weekId: openWeekId, supplierId: xSupplier, items, reason: xReason.trim(),
          cd: mode === "estocavel" ? true : xCd,
          schoolIds: mode === "estocavel" ? [] : xDests.filter((d) => d.key !== "CD").map((d) => d.key),
        }),
      });
      toast.success("Pedido extra gerado — documento no Impressos › Pedidos extras");
      onOpenChange(false);
      onCreated?.();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const sup = suppliers.find((s) => s.id === xSupplier);
  const licits = licitsOf(sup);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[min(48rem,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {mode === "estocavel" ? <Package className="w-4 h-4" /> : <FilePlus2 className="w-4 h-4" />}
            {mode === "estocavel" ? "Pedido Extra Estocável" : "Pedido Extra Fornecedor"}
          </DialogTitle>
          <DialogDescription>
            {mode === "estocavel"
              ? "Reposição do estoque do CD fora do ciclo semanal — sai em documento próprio com a cara do pedido semanal, com destino fixo no CD."
              : "Acréscimo ou reposição fora do ciclo semanal — sai em documento próprio com a cara do pedido semanal, sem mexer nos pedidos da semana. Cada destino marcado recebe a sua própria quantidade de cada produto."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 max-h-[60vh] overflow-y-auto thin-scroll pr-1">
          <div className="space-y-1.5">
            <Label>Fornecedor</Label>
            <Select value={xSupplier} onValueChange={(v) => { setXSupplier(v); setXItems({}); }}>
              <SelectTrigger className="h-10"><SelectValue placeholder="Escolher fornecedor" /></SelectTrigger>
              <SelectContent>
                {supList.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}{licitsOf(s).length === 0 ? (mode === "estocavel" ? "" : " (sem itens licitados)") : ""}
                  </SelectItem>
                ))}
                {supList.length === 0 && (
                  <div className="px-3 py-2 text-xs text-muted-foreground">
                    {mode === "estocavel"
                      ? "Nenhum fornecedor com item estocável licitado ativo — cadastre em Cadastros › Fornecedores."
                      : "Nenhum fornecedor ativo com itens licitados."}
                  </div>
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Destino — quem vai receber</Label>
            {mode === "estocavel" ? (
              <p className="flex items-center gap-2 text-xs rounded-lg border px-3 h-9 bg-muted/40">
                <Package className="w-3.5 h-3.5 shrink-0" />
                <span><b>CD — reposição de estoque</b> (destino fixo deste pedido)</span>
              </p>
            ) : (
              <>
                <label className="flex items-center gap-2 rounded-lg border px-2 h-9 cursor-pointer">
                  <input
                    type="checkbox" className="accent-primary w-4 h-4"
                    checked={xCd}
                    onChange={(e) => setXCd(e.target.checked)}
                  />
                  <span className="text-xs font-medium">CD — reposição de estoque</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {allSchools.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 rounded-lg border px-2 h-9 cursor-pointer">
                      <input
                        type="checkbox" className="accent-primary w-4 h-4 shrink-0"
                        checked={xDest[s.id] ?? false}
                        onChange={(e) => setXDest((d) => ({ ...d, [s.id]: e.target.checked }))}
                      />
                      <span className="text-xs truncate" title={s.name}>{s.name}</span>
                    </label>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Marque o CD e/ou a(s) unidade(s) — pode ser mais de uma. Cada destino vira uma coluna na matriz abaixo e no documento impresso.
                </p>
              </>
            )}
          </div>
          {xSupplier && (
            <div className="space-y-1.5">
              <Label>Itens licitados — quantidade por destino</Label>
              {xDests.length === 0 ? (
                <p className="text-xs text-muted-foreground rounded-lg border border-dashed p-3">
                  Marque acima o CD e/ou as unidades que vão receber para digitar as quantidades.
                </p>
              ) : (
                <div className="overflow-x-auto thin-scroll rounded-lg border max-h-64">
                  <table className="text-xs tabular-nums" style={{ minWidth: 150 + xDests.length * 74 + 58 }}>
                    <thead className="bg-muted sticky top-0 z-10">
                      <tr>
                        <th className="text-left px-2 py-1.5 border-r sticky left-0 z-20 bg-muted min-w-[150px]">Produto</th>
                        {xDests.map((d) => (
                          <th key={d.key} className="px-1.5 py-1.5 border-r min-w-[74px]" title={d.full}>
                            <span className="block text-[10px] leading-[1.2] text-center line-clamp-2">{d.label}</span>
                          </th>
                        ))}
                        <th className="px-2 py-1.5 text-right sticky right-0 z-20 bg-muted border-l min-w-[58px]">TOTAL</th>
                      </tr>
                    </thead>
                    <tbody>
                      {licits.map((l) => {
                        const byDest = xItems[l.productId] ?? {};
                        const tot = xDests.reduce((s, d) => s + (byDest[d.key] ?? 0), 0);
                        return (
                          <tr key={l.productId} className="border-t">
                            <td className="px-2 py-1 border-r font-medium sticky left-0 z-10 bg-card" title={l.licitName ?? l.product}>{l.licitName ?? l.product}</td>
                            {xDests.map((d) => {
                              const dkey = `${l.productId}:${d.key}`;
                              return (
                                <td key={d.key} className="border-r px-1 py-0.5">
                                  <Input
                                    // v0.45 — string bruta até o parseQty
                                    type="text" inputMode="decimal" autoComplete="off" placeholder="0"
                                    className="qty-input h-7 w-full text-xs"
                                    value={xDrafts[dkey] ?? (byDest[d.key] ?? "")}
                                    onChange={(e) => {
                                      setXDrafts((s) => ({ ...s, [dkey]: e.target.value }));
                                      const v = parseQty(e.target.value);
                                      setXItems((s) => ({ ...s, [l.productId]: { ...(s[l.productId] ?? {}), [d.key]: v } }));
                                    }}
                                  />
                                </td>
                              );
                            })}
                            <td className="px-2 py-1 text-right font-bold sticky right-0 z-10 bg-card border-l">{tot > 0 ? fmtQty(tot) : ""}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {licits.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  {mode === "estocavel"
                    ? "Nenhum item estocável licitado ativo para este fornecedor — cadastre em Cadastros › Fornecedores."
                    : "Nenhum item licitado ativo para este fornecedor — cadastre em Cadastros › Fornecedores."}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                {Object.values(xItems).filter((byDest) => xDests.some((d) => (byDest[d.key] ?? 0) > 0)).length} itens com quantidade
              </p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="x-reason">Motivo (obrigatório — vai para a auditoria)</Label>
            <Textarea
              id="x-reason" rows={2} value={xReason}
              onChange={(e) => setXReason(e.target.value)}
              placeholder={mode === "estocavel"
                ? "Ex.: repor estoque do CD, compra emergencial de estocável…"
                : "Ex.: repor estoque do CD, evento na escola, faltou no pedido semanal…"}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : "Gerar pedido extra"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
