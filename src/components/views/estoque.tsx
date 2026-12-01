"use client";

import { useEffect, useState } from "react";
import { api, fmtQty, parseQty, useApp } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertTriangle, LoaderCircle, PackagePlus, PackageMinus, ClipboardList, ArrowDownUp, Info, Search, Truck,
  PackageCheck, Boxes, Play,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { CatDot } from "@/lib/cat-tone";
import { canMoveStock } from "@/lib/roles";
import type { ContagemLista, ContagemView } from "@/lib/contagem";
import { StockCountDialog } from "@/components/stock-count-dialog";
import {
  ManualAdjustDialog, StockCountDetailDialog, StockCountHistory,
} from "@/components/stock-count-history";
import { ProductCombobox } from "@/components/product-combobox";

interface StockRow {
  id: string; name: string; unit: string; category: string; licitCode: string | null; active: boolean;
  approvedBrand: string | null;
  physical: number; committed: number; available: number; toDispatch: number;
}
interface Movement { id: string; type: string; quantity: number; note: string | null; nf: string | null; createdAt: string; product: string; unit: string; by: string }
// v0.24 — a ponte do contratos (o que foi conferido LÁ e o que está a caminho)
interface RecebimentoRow {
  id: string; produto: string; casado: boolean; stockable: boolean; ativo: boolean;
  fornecedor: string; quantity: number; enteredQty: number; nf: string | null;
  semana: string | null; entrega: string | null; status: string; at: string;
}
interface TransitoRow {
  produto: string; local: boolean; fornecedor: string; pendente: number; recebida: number;
  entrega: string; semana: string | null; status: string;
}

const TYPE_LABEL: Record<string, string> = {
  INVENTARIO: "inventário", ENTRADA: "entrada", PERDA: "perda", BAIXA: "baixa",
  DEVOLUCAO: "devolução", RESERVA: "reserva (fechamento)", RESERVA_RELEASE: "liberação (despacho)", DESPACHO: "despacho",
  // v0.56 — correção aplicada a partir de uma contagem física concluída
  AJUSTE_POS: "correção para cima", AJUSTE_NEG: "correção para baixo",
};
const TYPE_CLS: Record<string, string> = {
  INVENTARIO: "bg-muted text-muted-foreground", ENTRADA: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  PERDA: "bg-red-500/15 text-red-700 dark:text-red-400", BAIXA: "bg-red-500/15 text-red-700 dark:text-red-400",
  DEVOLUCAO: "bg-sky-500/15 text-sky-700 dark:text-sky-400", RESERVA: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  RESERVA_RELEASE: "bg-amber-500/15 text-amber-700 dark:text-amber-400", DESPACHO: "bg-primary/15 text-primary",
  AJUSTE_POS: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400", AJUSTE_NEG: "bg-red-500/15 text-red-700 dark:text-red-400",
};

type Dlg = "ENTRADA" | "PERDA" | "BAIXA" | "DEVOLUCAO";

export function EstoqueView() {
  const me = useApp((s) => s.me);
  // v0.52 — POST /api/stock exige Adm/estoquista; v0.56 — a Nutrição também
  const canMove = canMoveStock(me);
  const [data, setData] = useState<{ products: StockRow[]; movements: Movement[]; recebimentos: RecebimentoRow[]; emTransito: TransitoRow[]; syncAt: string | null } | null>(null);
  const [dlg, setDlg] = useState<Dlg | null>(null);
  // v0.63 — o botão "Perda / baixa" sempre registrava PERDA (seção 3 do
  // relatório): o tipo BAIXA já existia na API e no histórico, mas nenhuma
  // tela oferecia a escolha. Agora o diálogo escolhe o tipo de verdade.
  const [tipoBaixa, setTipoBaixa] = useState<"PERDA" | "BAIXA">("PERDA");
  const [form, setForm] = useState({ productId: "", quantity: "", nf: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [soPendentes, setSoPendentes] = useState(false);
  // v0.56 — contagens físicas: a lista (histórico consultável), o diálogo de
  // contar, o detalhe com correção e o ajuste manual (excepcional)
  const [contagens, setContagens] = useState<ContagemLista | null>(null);
  const [contando, setContando] = useState<ContagemView | null>(null);
  const [detalhe, setDetalhe] = useState<ContagemView | null>(null);
  const [ajusteManual, setAjusteManual] = useState(false);
  const [abrindo, setAbrindo] = useState(false);
  // D5 (v0.58): cancelar a contagem em andamento direto da faixa (motivo → trilha)
  const [cancelando, setCancelando] = useState<ContagemView | null>(null);
  const [motivoCancel, setMotivoCancel] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);

  const load = async () => {
    const [estoque, lista] = await Promise.all([
      api<{ products: StockRow[]; movements: Movement[]; recebimentos: RecebimentoRow[]; emTransito: TransitoRow[]; syncAt: string | null }>("/api/stock"),
      api<ContagemLista>("/api/stock/contagem").catch((e: Error) => { toast.error(e.message); return null; }),
    ]);
    setData(estoque);
    setContagens(lista);
  };
  // só o histórico (depois de concluir/corrigir/ajustar) + o saldo, sem derrubar a tela
  const recarregarTudo = () => {
    void load().catch((e: Error) => toast.error(e.message));
  };
  useEffect(() => {
    load().catch((e: Error) => toast.error((e as Error).message));
  }, []);

  const openDlg = (type: Dlg) => {
    setForm({ productId: "", quantity: "", nf: "", note: "" });
    if (type === "PERDA" || type === "BAIXA") setTipoBaixa(type === "BAIXA" ? "BAIXA" : "PERDA");
    setDlg(type);
  };

  // começa (ou retoma) uma contagem e abre a grade de contagem
  const iniciarContagem = async () => {
    setAbrindo(true);
    try {
      const r = await api<{ count: ContagemView; retomada: boolean }>("/api/stock/contagem", {
        method: "POST", body: JSON.stringify({ acao: "start" }),
      });
      if (r.retomada) toast.info(`Já havia a contagem nº ${r.count.number} em andamento — ela foi retomada.`);
      setContando(r.count);
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setAbrindo(false); }
  };

  // D5 (v0.58): cancelamento pela faixa — motivo obrigatório, vai para a trilha
  const cancelarContagem = async () => {
    if (!cancelando) return;
    setCancelBusy(true);
    try {
      await api("/api/stock/contagem", {
        method: "POST", body: JSON.stringify({ acao: "cancel", id: cancelando.id, motivo: motivoCancel.trim() }),
      });
      toast.success(`Contagem nº ${cancelando.number} cancelada.`);
      setCancelando(null);
      recarregarTudo();
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setCancelBusy(false); }
  };

  const submit = async () => {
    if (!dlg) return;
    if (!form.productId) return toast.error("Escolha o produto");
    const q = parseQty(form.quantity); // v0.53 — régua v0.45: vírgula decimal em teclado en-US
    if (!(q > 0)) return toast.error("Quantidade inválida");
    // v0.63 — no diálogo "Perda / baixa" o tipo é o que foi ESCOLHIDO lá
    const tipo = dlg === "PERDA" || dlg === "BAIXA" ? tipoBaixa : dlg;
    setBusy(true);
    try {
      await api("/api/stock", {
        method: "POST",
        body: JSON.stringify({ productId: form.productId, type: tipo, quantity: q, nf: form.nf || undefined, note: form.note || undefined }),
      });
      toast.success(`${TYPE_LABEL[tipo]} registrado`);
      setDlg(null);
      recarregarTudo();
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setBusy(false); }
  };

  if (!data) {
    // v0.30 — skeleton no lugar do spinner
    return (
      <div className="p-4 sm:p-6 space-y-4">
        <div className="h-8 w-56 rounded-md bg-accent animate-pulse" />
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-20 rounded-xl bg-accent animate-pulse" />)}
        </div>
        <div className="h-80 rounded-xl bg-accent animate-pulse" />
      </div>
    );
  }

  // contagens que dizem algo ao gestor — SOMAR quantidades de produtos
  // diferentes (kg + un + L…) não produz informação; CONTAR itens sim
  const itensFalta = data.products.filter((p) => p.available <= 0).length;
  const itensDespachar = data.products.filter((p) => p.toDispatch > 0).length;
  // D9 (v0.58): a faixa diz "disponível negativo" — item com disponível
  // exatamente 0 (sem estoque e sem reserva) não tem nada a cobrir
  const negativos = data.products.filter((p) => p.available < 0);

  // v0.56 — faixas da contagem: uma em andamento, e a última concluída que
  // ainda tem diferença sem correção
  const emAndamento = contagens?.atual ?? null;
  const pendenteCorrecao = contagens?.historico.find((c) => c.status === "CONCLUIDA" && c.pendentes > 0
    && c.id !== emAndamento?.id) ?? null;

  // filtro: busca por nome/código/categoria + alternador "só pendências"
  const term = search.trim().toLowerCase();
  const visibleProducts = data.products.filter((p) => {
    const hit = !term || p.name.toLowerCase().includes(term)
      || (p.licitCode ?? "").toLowerCase().includes(term)
      || p.category.toLowerCase().includes(term);
    return hit && (!soPendentes || p.available <= 0);
  });

  // v0.24 — resumo da ponte: entradas que nasceram do contratos e o que vem
  const entradasAuto = data.recebimentos.filter((r) => r.enteredQty > 0).length;
  const transito = data.emTransito;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
      <PageHeader icon={Boxes} title="Estoque CD" desc="4 camadas por evento — físico, comprometido (reservas das semanas fechadas), a despachar e disponível. Nunca converge sozinho." className="w-full">
        {/* v0.56 — a contagem de prateleira é pelo botão “Contagem física” (grade
            com todos os itens, histórico e correção). O antigo “Inventário”
            (um item por vez, que SOMAVA ao saldo) saiu. */}
        {canMove && <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void iniciarContagem()} disabled={abrindo}>
            {abrindo ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <ClipboardList className="w-3.5 h-3.5" />} Contagem física
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAjusteManual(true)}><AlertTriangle className="w-3.5 h-3.5" /> Ajuste manual</Button>
          <Button size="sm" variant="outline" onClick={() => openDlg("DEVOLUCAO")}><ArrowDownUp className="w-3.5 h-3.5" /> Devolução</Button>
          <Button size="sm" variant="outline" onClick={() => openDlg("PERDA")}><PackageMinus className="w-3.5 h-3.5" /> Perda / baixa</Button>
          <Button size="sm" variant="outline" onClick={() => openDlg("ENTRADA")}><PackagePlus className="w-3.5 h-3.5" /> Entrada</Button>
        </div>}
      </PageHeader>

      {emAndamento && (
        <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-2.5 text-sm text-sky-800 dark:text-sky-300 flex flex-wrap items-center gap-2">
          <ClipboardList className="w-4 h-4 shrink-0" />
          <span className="flex-1 min-w-48">
            Contagem física nº {emAndamento.number} em andamento — {emAndamento.contados} {emAndamento.contados === 1 ? "item contado" : "itens contados"}
            {emAndamento.divergentes > 0 && <> · {emAndamento.divergentes} com diferença</>}
            {" "}(contar não altera o saldo; a correção é um passo à parte).
          </span>
          {canMove && <Button size="sm" className="h-8" onClick={() => setContando(emAndamento)}><Play className="w-3.5 h-3.5" /> Continuar contagem</Button>}
          <Button size="sm" variant="outline" className="h-8" onClick={() => setDetalhe(emAndamento)}>Ver</Button>
          {canMove && (
            <Button
              size="sm" variant="outline" className="h-8 border-destructive/50 text-destructive hover:bg-destructive/10"
              onClick={() => { setMotivoCancel(""); setCancelando(emAndamento); }}
            >
              Cancelar contagem
            </Button>
          )}
        </div>
      )}

      {pendenteCorrecao && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-800 dark:text-amber-300 flex flex-wrap items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1 min-w-48">
            A contagem física nº {pendenteCorrecao.number} encontrou {pendenteCorrecao.pendentes}{" "}
            {pendenteCorrecao.pendentes === 1 ? "diferença ainda sem correção" : "diferenças ainda sem correção"} — o estoque continua sendo o do sistema até você corrigir.
          </span>
          <Button size="sm" variant="outline" className="h-8 border-amber-500" onClick={() => setDetalhe(pendenteCorrecao)}>Conferir e corrigir</Button>
        </div>
      )}

      {negativos.length > 0 && (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive flex items-center gap-2">
          <Info className="w-4 h-4 shrink-0" />
          {negativos.length} {negativos.length === 1 ? "item com disponível negativo" : "itens com disponível negativo"} (a cobrir com entrada futura):{" "}
          <span className="font-medium truncate">{negativos.slice(0, 4).map((n) => n.name).join("; ")}{negativos.length > 4 ? ` +${negativos.length - 4}` : ""}</span>
        </div>
      )}

      <Card>
        <CardContent className="p-0">
          {/* busca + filtro */}
          <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 border-b bg-muted/30">
            <div className="relative flex-1 min-w-48">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar item por nome, código ou categoria…"
                className="pl-8 h-9"
              />
            </div>
            <button
              onClick={() => setSoPendentes((v) => !v)}
              className={cn(
                "h-9 px-3 rounded-lg border text-xs font-semibold transition-colors flex items-center gap-1.5",
                soPendentes ? "bg-destructive text-destructive-foreground border-destructive" : "hover:bg-accent"
              )}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              só pendências {itensFalta > 0 ? `(${itensFalta})` : ""}
            </button>
            <span className="text-xs text-muted-foreground tabular-nums">
              {visibleProducts.length} de {data.products.length} itens
            </span>
          </div>
          <div className="grid grid-cols-3 divide-x border-b text-center">
            <div className="py-3">
              <div className="text-xs text-muted-foreground">itens no catálogo</div>
              <div className="text-xl font-bold tabular-nums">{data.products.length}</div>
            </div>
            <div className="py-3">
              <div className="text-xs text-muted-foreground">em falta (disponível ≤ 0)</div>
              <div className={cn("text-xl font-bold tabular-nums", itensFalta > 0 && "text-destructive")}>{itensFalta}</div>
            </div>
            <div className="py-3">
              <div className="text-xs text-muted-foreground">itens a despachar</div>
              <div className="text-xl font-bold text-primary tabular-nums">{itensDespachar}</div>
            </div>
          </div>
          <div className="overflow-auto thin-scroll max-h-[56vh]">
            <table className="text-sm tabular-nums w-full" style={{ minWidth: 720 }}>
              <thead className="sticky top-0 bg-muted">
                <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="text-left px-3 py-2">Produto</th>
                  <th className="text-left px-2 py-2">Código</th>
                  <th className="text-right px-3 py-2">Físico</th>
                  <th className="text-right px-3 py-2">Comprometido</th>
                  <th className="text-right px-3 py-2">A despachar</th>
                  <th className="text-right px-3 py-2">Disponível</th>
                </tr>
              </thead>
              <tbody>
                {visibleProducts.map((p) => (
                  <tr key={p.id} className={cn("border-b hover:bg-muted/40", !p.active && "opacity-60")}>
                    <td className="px-3 py-1.5 font-medium">
                      {p.name}{" "}<span className="text-xs text-muted-foreground font-normal">{p.unit}</span>
                      {!p.active && <Badge variant="outline" className="ml-1.5 h-4 text-[10px]">inativo</Badge>}
                      {/* v0.39 — bolinha da cor estável da categoria: no estoque o
                          nome já ocupa a linha; o ponto liga o item à MESMA cor
                          usada no preview e na grade */}
                      <span className="block text-[10px] text-muted-foreground font-normal">
                        <CatDot cat={p.category} className="mr-1" />{p.category}
                        {/* v0.64 — marca aprovada: informação secundária, na MESMA
                            linha da categoria (não cria linha nem chama atenção) */}
                        {p.approvedBrand && <span> · {p.approvedBrand}</span>}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-xs text-muted-foreground">{p.licitCode ?? "—"}</td>
                    <td className="px-3 py-1.5 text-right">{fmtQty(p.physical)}</td>
                    <td className="px-3 py-1.5 text-right text-amber-700 dark:text-amber-400">{fmtQty(p.committed)}</td>
                    <td className="px-3 py-1.5 text-right text-primary font-semibold">{fmtQty(p.toDispatch)}</td>
                    <td className={cn("px-3 py-1.5 text-right font-bold", p.available <= 0 ? "text-destructive" : "")}>
                      {fmtQty(p.available)}
                    </td>
                  </tr>
                ))}
                {visibleProducts.length === 0 && (
                  <tr><td colSpan={6} className="p-8 text-center text-sm text-muted-foreground">
                    Nenhum item encontrado{term ? ` para “${search.trim()}”` : ""}.
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <StockCountHistory
        contagens={contagens}
        canMove={canMove}
        onContinuar={(c) => setContando(c)}
        onDetalhe={(c) => setDetalhe(c)}
      />

      {transito.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Truck className="w-4 h-4 text-primary" /> A caminho — pedidos no contratos
              <Badge variant="secondary" className="bg-primary/15 text-primary">{transito.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="px-4 pt-1 pb-2 text-xs text-muted-foreground">
              Itens ainda não conferidos lá, com entrega prevista — o que o CD espera chegar. Atualizado pela sincronização
              {data.syncAt && <> · última às {new Date(data.syncAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</>}.
            </div>
            <div className="max-h-56 overflow-y-auto thin-scroll">
              <table className="text-sm tabular-nums w-full" style={{ minWidth: 640 }}>
                <thead className="sticky top-0 bg-muted">
                  <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="text-left px-4 py-1.5">Produto</th>
                    <th className="text-left px-2 py-1.5">Fornecedor</th>
                    <th className="text-right px-2 py-1.5">Por receber</th>
                    <th className="text-right px-2 py-1.5">Já recebido</th>
                    <th className="text-right px-2 py-1.5">Entrega</th>
                    <th className="text-right px-4 py-1.5">Semana</th>
                  </tr>
                </thead>
                <tbody>
                  {transito.map((t) => (
                    <tr key={`${t.fornecedor}|${t.produto}`} className="border-b">
                      <td className="px-4 py-1.5 font-medium">
                        {t.produto}{!t.local && <span className="block text-[10px] text-muted-foreground font-normal">item do contratos fora do catálogo local</span>}
                      </td>
                      <td className="px-2 py-1.5 text-xs">{t.fornecedor}</td>
                      <td className="px-2 py-1.5 text-right font-semibold text-primary">{fmtQty(t.pendente)}</td>
                      <td className="px-2 py-1.5 text-right text-muted-foreground">{fmtQty(t.recebida)}</td>
                      <td className="px-2 py-1.5 text-right">{t.entrega}</td>
                      <td className="px-4 py-1.5 text-right text-xs text-muted-foreground">{t.semana ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-emerald-600" /> Recebimentos do contratos
            {entradasAuto > 0 && <Badge variant="secondary" className="bg-emerald-600/15 text-emerald-700 dark:text-emerald-400">{entradasAuto} com entrada</Badge>}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="px-4 pt-1 pb-2 text-xs text-muted-foreground">
            A conferência da entrega acontece no sistema de contratos — item de produto estocável vira entrada aqui sozinho; perecível é entrega direta às escolas.
          </div>
          <div className="max-h-72 overflow-y-auto thin-scroll divide-y text-sm">
            {data.recebimentos.map((r) => {
              const kind = !r.casado
                ? { label: "fora do catálogo", cls: "bg-muted text-muted-foreground" }
                : r.quantity <= 0
                  ? { label: "desfeito lá", cls: "bg-red-500/15 text-red-700 dark:text-red-400" }
                  : r.stockable
                    ? { label: r.enteredQty > 0 ? "entrada criada" : "ajuste pendente", cls: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400" }
                    : { label: "entrega direta", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-400" };
              return (
                <div key={r.id} className="flex items-center gap-3 px-4 py-2">
                  <Badge variant="secondary" className={cn("shrink-0 text-[10px]", kind.cls)}>{kind.label}</Badge>
                  <span className="font-medium truncate w-44">
                    {r.produto}
                    {!r.casado && <span className="block text-[10px] text-muted-foreground font-normal">sem casamento no catálogo</span>}
                  </span>
                  <span className="text-xs text-muted-foreground truncate w-36">{r.fornecedor}</span>
                  <span className={cn("tabular-nums font-semibold", r.quantity <= 0 && "line-through text-muted-foreground")}>
                    {fmtQty(r.quantity)}
                  </span>
                  <span className="text-xs text-muted-foreground truncate flex-1">
                    {[r.nf, r.semana].filter(Boolean).join(" · ")}
                  </span>
                  <span className="text-xs text-muted-foreground shrink-0">{new Date(r.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                </div>
              );
            })}
            {data.recebimentos.length === 0 && (
              <div className="p-6 text-center text-sm text-muted-foreground">
                Nenhum recebimento sinalizado no contratos ainda — quando a conferência da entrega for registrada lá, a entrada aparece aqui sozinha.
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Movimentos (histórico)</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="max-h-72 overflow-y-auto thin-scroll divide-y text-sm">
            {data.movements.map((m) => (
              <div key={m.id} className="flex items-center gap-3 px-4 py-2">
                <Badge variant="secondary" className={cn("shrink-0 text-[10px]", TYPE_CLS[m.type])}>{TYPE_LABEL[m.type] ?? m.type}</Badge>
                <span className="font-medium truncate w-44">{m.product}</span>
                <span className="tabular-nums font-semibold">{fmtQty(m.quantity)} {m.unit}</span>
                <span className="text-xs text-muted-foreground truncate flex-1">{m.nf ?? m.note ?? ""}</span>
                <span className="text-xs text-muted-foreground shrink-0">{new Date(m.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · {m.by}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>
              {dlg === "ENTRADA" && "Entrada de estoque (NF)"}
              {dlg === "DEVOLUCAO" && "Devolução escola → CD"}
              {dlg === "PERDA" || dlg === "BAIXA" ? (tipoBaixa === "BAIXA" ? "Baixa de estoque" : "Perda de estoque") : null}
            </DialogTitle>
            <DialogDescription>
              {dlg === "ENTRADA"
                ? "Sobe o físico. Recebimentos do contratos entram sozinhos na sincronização — use esta entrada manual só para o que está FORA do contratos (doação, ajuste)."
                : "Baixa/devolve o físico do CD."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {(dlg === "PERDA" || dlg === "BAIXA") && (
              <div className="space-y-1.5">
                <Label>Tipo do registro</Label>
                <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Tipo do registro">
                  {([["PERDA", "quebra, vencimento, avaria"], ["BAIXA", "outra saída sem nota (uso interno, descarte)"]] as const).map(([t, desc]) => (
                    <button
                      key={t} type="button" role="radio" aria-checked={tipoBaixa === t}
                      onClick={() => setTipoBaixa(t)}
                      className={cn(
                        "rounded-lg border px-3 py-2 text-left transition-colors min-h-12",
                        tipoBaixa === t ? "border-primary bg-primary/10" : "hover:bg-accent",
                      )}
                    >
                      <span className={cn("block text-xs font-semibold", tipoBaixa === t && "text-primary")}>{t === "PERDA" ? "Perda" : "Baixa"}</span>
                      <span className="block text-[11px] text-muted-foreground mt-0.5">{desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Produto</Label>
              {/* v0.63 — seletor com busca (eram ~230 itens só de rolagem) */}
              <ProductCombobox
                value={form.productId}
                onChange={(v) => setForm((f) => ({ ...f, productId: v }))}
                products={data.products}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Quantidade</Label>
              <Input
                type="text" inputMode="decimal" className="qty-input h-10"
                value={form.quantity} onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
              />
            </div>
            {dlg === "ENTRADA" && (
              <div className="space-y-1.5">
                <Label>Nota fiscal</Label>
                <Input
                  className="h-10" placeholder="NF 12345 — Cooperlaf"
                  value={form.nf} onChange={(e) => setForm((f) => ({ ...f, nf: e.target.value }))}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Observação</Label>
              <Textarea
                rows={2}
                value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDlg(null)}>Cancelar</Button>
            <Button onClick={() => void submit()} disabled={busy}>
              {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : "Registrar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* D5 (v0.58): cancelamento da contagem em andamento, com motivo */}
      <Dialog open={cancelando !== null} onOpenChange={(o) => { if (!o && !cancelBusy) setCancelando(null); }}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Cancelar a contagem nº {cancelando?.number ?? "…"}?</DialogTitle>
            <DialogDescription>
              Ela fica marcada como <b>cancelada</b> no histórico e os valores digitados nela são descartados. A contagem nunca altera o saldo.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            rows={2} value={motivoCancel} onChange={(e) => setMotivoCancel(e.target.value)}
            placeholder="Motivo do cancelamento (obrigatório — vai para a auditoria)"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelando(null)} disabled={cancelBusy}>Manter contagem</Button>
            <Button variant="destructive" onClick={() => void cancelarContagem()} disabled={cancelBusy || motivoCancel.trim().length < 3}>
              {cancelBusy && <LoaderCircle className="w-4 h-4 animate-spin" />} Cancelar contagem
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v0.56 — contagem física: grade de contagem, detalhe/correção e ajuste manual */}
      <StockCountDialog
        open={contando !== null}
        onOpenChange={(o) => { if (!o) { setContando(null); recarregarTudo(); } }}
        countId={contando?.id ?? null}
        produtos={data.products}
        onSaved={() => { setContando(null); recarregarTudo(); }}
      />
      <StockCountDetailDialog
        count={detalhe}
        onOpenChange={(o) => { if (!o) setDetalhe(null); }}
        onCorrigido={recarregarTudo}
        canMove={canMove}
      />
      <ManualAdjustDialog
        open={ajusteManual}
        onOpenChange={setAjusteManual}
        produtos={data.products}
        onAjustado={recarregarTudo}
      />
    </div>
  );
}
