"use client";

import { useEffect, useState } from "react";
import { api, useApp, fmtBR, dateOnly, parseQty, fmtMoney } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { LayoutGroup, motion } from "framer-motion";
import { toast } from "sonner";
import { PHASES, PHASE_ORDER, phaseOf } from "@/lib/phases";
import { semesterOf } from "@/lib/calendar";
import { NutritionistLoader } from "@/components/nutritionist-loader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  LoaderCircle, Pencil, Plus, ArrowUp, ArrowDown, Lock, RotateCcw, CalendarPlus, Leaf, Search, Trash2, FileDown,
  DatabaseBackup, Power, PowerOff, Tags, RefreshCw, Settings, Merge, Check, KeyRound, MailCheck,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { isAdmin, isGestor } from "@/lib/roles";
import { normalizeSearch } from "@/lib/dashboard-pulse";
import { CONVITE_DIAS } from "@/lib/senha";
// v0.6.17 — Folhas de pedido em branco (PDF A4) sincronizadas com o catálogo
import { FolhaPedidoTab } from "@/components/folha-pedido-tab";

// tipos resumidos
interface School {
  id: string; name: string; phase: string; route: string | null; isProduction: boolean;
  studentsPartial: number; studentsIntegral: number; totalStudents: number; mealsPerDay: number;
  contactName: string | null; contactPhone: string | null; cookEmails: string | null; active: boolean;
  // v0.6.16 — e-mail principal (TO) do informativo semanal (vem da tabela Setting via /api/schools)
  email?: string | null;
  usage: { entries: number; guides: number; fits: number };
}
interface Licitation { id: string; supplier: string; supplierId: string; isAF: boolean; licitName: string | null; price: number; price2: number | null; balance: number; capacity: number | null; balanceMoney?: number | null }
// v0.20 — relatório da sincronização de saldos com o contratos
interface SyncReport {
  at: string | null;
  lidosContratos: number; atualizados: number; inalterados: number; itensCriados: number;
  fornecedoresCriados: string[];
  // v0.20.1 — limpeza do resíduo de sincronização que falhou no meio + pares somados
  fornecedoresRemovidos?: string[];
  agregados?: { produto: string; fornecedor: string; contratos: string[]; saldo: number }[];
  // v0.21 — produtos que só existiam no contratos e nasceram sozinhos aqui
  produtosCriados?: { name: string; unit: string; fornecedores: string[]; saldo: number }[];
  // v0.22 — itens antigos que casaram por nome e ganharam o nome da licitação
  // gravado (o seguro do nome livre para produtos antigos)
  licitPreenchidos?: number;
  semSaldoNoContratos: string[];
  // v0.6.10 — o ciclo do contrato: itens que a sync desativou/reativou (o par
  // sumiu/voltou no contratos), contratos vencidos (saldo não contado) e o nº
  // dos contratos regravado nos fornecedores
  semestrePreco?: number;
  itensForaDoContrato?: string[];
  itensReativados?: string[];
  contratosVencidos?: { numero: string; fornecedor: string; fim: string }[];
  contratosPorFornecedor?: { fornecedor: string; contratos: string; anterior: string | null }[];
  // item de planilha que recebeu de volta o 1º sem do produto (sync antiga
  // tinha posto o preço do contrato nas duas colunas)
  preco1SemRestaurado?: string[];
  // v0.6.8 — CD com vínculo (preço/nome cru atualizados, saldo do contrato
  // NÃO gravado — o estoque de CD é físico) e itens do contratos que o
  // gestor tirou do catálogo (Setting contratoIgnorados — não nascem de novo)
  cdVinculados?: number;
  ignoradosPulados?: number;
  mudancas: { product: string; fornecedor: string; de: number; para: number }[];
  // v0.24 — a ponte do recebimento: entradas criadas no estoque a partir da
  // conferência da entrega LÁ (null = banco sem as tabelas de pedido lá)
  recebimentos?: {
    itens: number; entradas: number; ajustes: number;
    entregaDireta: number; semCasamento: number; desfeitos: number;
  } | null;
  emTransito?: { produto: string; local: boolean; fornecedor: string; pendente: number; recebida: number; entrega: string; semana: string | null; status: string }[];
  via?: string; // manual | auto | cron (v0.24)
}
interface Product {
  id: string; name: string; unit: string; category: string; origin: string; isStockable: boolean;
  adminOrder: number; approvedBrand: string | null; licitCode: string | null; price: number; price2: number | null; active: boolean;
  usage: { entries: number; movements: number; licits: number; fits: number };
  licitations: Licitation[];
}
interface Supplier {
  id: string; name: string; isAF: boolean; cnpj: string | null; email: string | null; phone: string | null; contractNumber: string | null; active: boolean;
  usage: { licits: number; orders: number; fits: number; total: number };
  licitations: { id: string; productId: string; product: string; unit: string; licitName: string | null; price: number; price2: number | null; balance: number; capacity: number | null; balanceMoney: number | null; active: boolean }[];
}
interface UserRow {
  id: string; name: string; email: string; role: string; active: boolean; lastSeenAt: string | null;
  // v0.6.15 — conta aguardando o primeiro acesso (senha ainda não cadastrada)
  senhaPendente: boolean; conviteExpiraEm: string | null;
}
interface WeekRow {
  id: string; label: string; status: string; startDate: string; closeDue: string;
  dispatchFrom: string | null; dispatchTo: string | null; deliveryDate: string | null; note: string | null;
}

const toInputDate = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : "");
// v0.52 — passa a STRING, não Date: startDate/dispatch/entrega são gravados
// à meia-noite UTC e new Date(iso) em MT (UTC-4) cai na VÉSPERA — a lista
// do calendário e o XLSX mostravam 25/10 para semana que começa 26/10.
// O ramo string do fmtBR já detecta meia-noite e não desloca.
const fmtDate = (iso: string | null) => (iso ? fmtBR(iso) : "—");

export function CadastrosView() {
  const me = useApp((s) => s.me);
  const [exporting, setExporting] = useState(false);
  const [backing, setBacking] = useState(false);
  const [tab, setTab] = useState<"escolas" | "produtos" | "folhas" | "fornecedores" | "vinculos" | "usuarios" | "calendario">("escolas");
  // v0.56 — a Nutricionista também entra em Cadastros (escolas, produtos,
  // fornecedores e calendário). Continuam só do Adm: a aba Usuários e o
  // backup completo (leva as senhas criptografadas — é o plano B do sistema).
  if (!isGestor(me)) {
    return (
      <div className="p-8 max-w-3xl mx-auto">
        <div className="rounded-xl border border-dashed p-10 text-center space-y-2">
          <Lock className="w-8 h-8 mx-auto text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Cadastros são restritos ao Adm e à Nutricionista.</p>
        </div>
      </div>
    );
  }

  const canUsers = isAdmin(me); // gestão de usuários + backup: somente Adm
  const canVinculos = isGestor(me); // vínculos de contrato: mesmo gate da API (Adm ou Nutricionista)

  // v0.16 — backup COMPLETO em JSON (o XLSX abaixo é para leitura; este é o
  // plano B do sistema: tudo — cadastros, semanas, lançamentos, estoque e
  // auditoria — num arquivo só, para reconstruir o banco se um dia precisar)
  const backupJson = async () => {
    setBacking(true);
    try {
      const res = await fetch("/api/backup", { cache: "no-store" });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? `Erro ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `backup-lrv-alimenta-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Backup completo baixado — guarde o arquivo em lugar seguro (recomendação: 1× por semana)");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBacking(false);
    }
  };

  // exportar tudo em XLSX (v0.14): 6 abas — escolas, produtos, itens licitados,
  // fornecedores, usuários e calendário do ano corrente. Mesma rotina de XLSX
  // dos relatórios (aba aberta no Excel/LibreOffice com larguras de coluna).
  const exportXlsx = async () => {
    setExporting(true);
    try {
      const year = new Date().getFullYear();
      // v0.56 — a aba Usuários do XLSX só existe para o Adm (a API de
      // usuários responde 403 à Nutricionista): sem o papel, saem 5 abas
      const [sc, pr, su, us, asg, wk] = await Promise.all([
        api<{ schools: School[] }>("/api/schools"),
        api<{ products: Product[] }>("/api/products"),
        api<{ suppliers: Supplier[] }>("/api/suppliers"),
        canUsers ? api<{ users: UserRow[] }>("/api/users") : Promise.resolve({ users: [] as UserRow[] }),
        api<{ assignments: { userId: string; school: string }[] }>("/api/assignments"),
        api<{ weeks: (WeekRow & { status: string })[] }>(`/api/weeks?year=${year}`),
      ]);
      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();
      const escByUser = new Map<string, string[]>();
      for (const a of asg.assignments) {
        const arr = escByUser.get(a.userId) ?? [];
        arr.push(a.school);
        escByUser.set(a.userId, arr);
      }
      const yn = (b: boolean) => (b ? "sim" : "não");

      const wsEsc = XLSX.utils.aoa_to_sheet([
        ["Escolas e unidades de produção"],
        ["Nome", "Fase", "Rota", "Produção", "Alunos parcial", "Alunos integral", "Total alunos", "Refeições/dia", "Contato", "Telefone", "E-mail principal (TO)", "CC merendeiras", "Ativa"],
        ...sc.schools.map((s) => [
          s.name, s.phase, s.route ?? "", yn(s.isProduction), s.studentsPartial, s.studentsIntegral,
          s.totalStudents, s.mealsPerDay, s.contactName ?? "", s.contactPhone ?? "", s.email ?? "", s.cookEmails ?? "", yn(s.active),
        ]),
      ]);
      wsEsc["!cols"] = [{ wch: 34 }, { wch: 12 }, { wch: 6 }, { wch: 9 }, { wch: 13 }, { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 22 }, { wch: 15 }, { wch: 30 }, { wch: 30 }, { wch: 7 }];
      XLSX.utils.book_append_sheet(wb, wsEsc, "Escolas");

      const wsPr = XLSX.utils.aoa_to_sheet([
        ["Produtos (na ordem das categorias e da grade)"],
        ["Nome", "Unidade", "Categoria", "Origem", "Estocável (CD)", "Marca aprovada", "Código CD", "Preço ref. 1º sem", "Preço ref. 2º sem", "Fornecedores", "Ativo"],
        ...pr.products.map((p) => [
          p.name, p.unit, p.category, p.origin === "AF" ? "Agricultura Familiar" : "Mercado/Indústria",
          yn(p.isStockable), p.approvedBrand ?? "", p.licitCode ?? "", p.price, p.price2 ?? "",
          p.licitations.map((l) => l.supplier).join(", "), yn(p.active),
        ]),
      ]);
      wsPr["!cols"] = [{ wch: 30 }, { wch: 8 }, { wch: 22 }, { wch: 20 }, { wch: 13 }, { wch: 20 }, { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 34 }, { wch: 7 }];
      XLSX.utils.book_append_sheet(wb, wsPr, "Produtos");

      const wsLicit = XLSX.utils.aoa_to_sheet([
        ["Itens licitados (espelho do sistema de contratos)"],
        ["Fornecedor", "Produto", "Nome na licitação", "Unidade", "Preço 1º sem", "Preço 2º sem", "Saldo", "Capacidade semanal", "Ativo"],
        ...su.suppliers.flatMap((s) =>
          s.licitations.map((l) => [
            s.name, l.product, l.licitName ?? "", l.unit, l.price, l.price2 ?? "", l.balance, l.capacity ?? "∞", yn(l.active),
          ])
        ),
      ]);
      wsLicit["!cols"] = [{ wch: 26 }, { wch: 30 }, { wch: 30 }, { wch: 8 }, { wch: 13 }, { wch: 13 }, { wch: 11 }, { wch: 18 }, { wch: 7 }];
      XLSX.utils.book_append_sheet(wb, wsLicit, "Itens licitados");

      const wsFor = XLSX.utils.aoa_to_sheet([
        ["Fornecedores"],
        ["Nome", "CNPJ", "E-mail", "Telefone", "Contrato nº", "Agricultura Familiar", "Itens ativos", "Ativo"],
        ...su.suppliers.map((s) => [
          s.name, s.cnpj ?? "", s.email ?? "", s.phone ?? "", s.contractNumber ?? "",
          yn(s.isAF), s.licitations.filter((l) => l.active).length, yn(s.active),
        ]),
      ]);
      wsFor["!cols"] = [{ wch: 30 }, { wch: 20 }, { wch: 26 }, { wch: 15 }, { wch: 14 }, { wch: 20 }, { wch: 12 }, { wch: 7 }];
      XLSX.utils.book_append_sheet(wb, wsFor, "Fornecedores");

      if (canUsers) {
        const roleLabel = (r: string) => (r === "ADMIN" ? "adm" : r === "ESTOQUE" ? "estoquista" : "nutrição");
        const wsUs = XLSX.utils.aoa_to_sheet([
          ["Usuários"],
          ["Nome", "Email", "Papel", "Escolas atribuídas", "Ativo", "Último acesso"],
          ...us.users.map((u) => [
            u.name, u.email, roleLabel(u.role), (escByUser.get(u.id) ?? []).join(", "), yn(u.active),
            u.lastSeenAt ? fmtBR(new Date(u.lastSeenAt)) : "—",
          ]),
        ]);
        wsUs["!cols"] = [{ wch: 28 }, { wch: 30 }, { wch: 11 }, { wch: 40 }, { wch: 7 }, { wch: 13 }];
        XLSX.utils.book_append_sheet(wb, wsUs, "Usuários");
      }

      const wsCal = XLSX.utils.aoa_to_sheet([
        [`Calendário ${year}`],
        ["Semana", "Início", "Fechamento", "Despacho de", "Despacho até", "Entrega fornecedores", "Situação", "Nota"],
        ...wk.weeks.map((w) => [
          w.label, fmtDate(w.startDate), fmtDate(w.closeDue), fmtDate(w.dispatchFrom), fmtDate(w.dispatchTo),
          fmtDate(w.deliveryDate), w.status === "ABERTA" ? "aberta" : w.status === "FECHADA" ? "fechada" : "enviada", w.note ?? "",
        ]),
      ]);
      wsCal["!cols"] = [{ wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 18 }, { wch: 10 }, { wch: 22 }];
      XLSX.utils.book_append_sheet(wb, wsCal, `Calendário ${year}`);

      XLSX.writeFile(wb, `cadastros-lrv-alimenta-${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success(canUsers
        ? "Cadastros exportados — 6 abas (escolas, produtos, licitados, fornecedores, usuários, calendário)"
        : "Cadastros exportados — 5 abas (escolas, produtos, licitados, fornecedores, calendário)");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const tabs = [
    { id: "escolas" as const, label: "Escolas" },
    { id: "produtos" as const, label: "Produtos" },
    { id: "folhas" as const, label: "Folhas de pedido" },
    { id: "fornecedores" as const, label: "Fornecedores" },
    ...(canVinculos ? [{ id: "vinculos" as const, label: "Vínculos" }] : []),
    ...(canUsers ? [{ id: "usuarios" as const, label: "Usuários" }] : []),
    { id: "calendario" as const, label: "Calendário" },
  ];

  return (
    <div className={cn("p-4 sm:p-6 mx-auto space-y-4", tab === "folhas" ? "max-w-7xl" : "max-w-6xl")}>
      <PageHeader icon={Settings} title="Cadastros" desc="Base cadastral e calendário letivo" className="w-full">
        {canUsers && (
          <Button size="sm" variant="outline" className="h-9" onClick={backupJson} disabled={backing} data-cad="backup-json" title="Baixa cópia completa do banco em JSON">
            {backing ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <DatabaseBackup className="w-3.5 h-3.5" />}
            Backup JSON
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-9" onClick={exportXlsx} disabled={exporting} data-cad="export-xlsx">
          {exporting ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
          Exportar XLSX
        </Button>
      </PageHeader>

      <LayoutGroup id="cadastros-tabs">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-muted/85 p-1 border border-border/75">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "relative px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap",
                  active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="cadastros-tab-active"
                    transition={{ type: "spring", stiffness: 460, damping: 36 }}
                    className="absolute inset-0 rounded-lg bg-card shadow-xs border border-border/70"
                  />
                )}
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>
      </LayoutGroup>

      <div className="space-y-3">
        {tab === "escolas" && <EscolasTab />}
        {tab === "produtos" && <ProdutosTab />}
        {tab === "folhas" && <FolhaPedidoTab />}
        {tab === "fornecedores" && <FornecedoresTab />}
        {tab === "vinculos" && canVinculos && <VinculosTab />}
        {tab === "usuarios" && canUsers && <UsuariosTab />}
        {tab === "calendario" && <CalendarioTab />}
      </div>
    </div>
  );
}

// ─── ESCOLAS ─────────────────────────────────────────────────────────────────
function EscolasTab() {
  const [schools, setSchools] = useState<School[] | null>(null);
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<School | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [form, setForm] = useState<Partial<School>>({});
  const [delOf, setDelOf] = useState<School | null>(null);

  const load = () => api<{ schools: School[] }>("/api/schools").then((r) => setSchools(r.schools)).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, []);

  const open = (s: School) => { setEdit(s); setIsNew(false); setForm(s); };
  const openNew = () => {
    setEdit({ id: "" } as School);
    setIsNew(true);
    setForm({ name: "", phase: "REGULAR", route: "", isProduction: false, studentsPartial: 0, studentsIntegral: 0, mealsPerDay: 0 });
  };
  const save = async () => {
    if (!edit) return;
    try {
      if (isNew) {
        await api("/api/schools", { method: "POST", body: JSON.stringify(form) });
        toast.success("Escola criada");
      } else {
        // v0.17 — payload limpo: só os campos do formulário. (A tela mandava o
        // objeto inteiro — com usage — e salvar dava erro 500 desde a v0.14.)
        await api("/api/schools", {
          method: "PATCH",
          body: JSON.stringify({
            id: edit.id,
            name: form.name?.trim(),
            phase: form.phase ?? "REGULAR",
            route: form.route || null,
            isProduction: form.isProduction ?? false,
            studentsPartial: Number(form.studentsPartial ?? 0) || 0,
            studentsIntegral: Number(form.studentsIntegral ?? 0) || 0,
            mealsPerDay: Number(form.mealsPerDay ?? 0) || 0,
            contactName: form.contactName?.trim() || null,
            contactPhone: form.contactPhone?.trim() || null,
            cookEmails: form.cookEmails?.trim() || null,
            email: form.email?.trim() || null,
          }),
        });
        toast.success("Escola atualizada");
      }
      setEdit(null);
      setIsNew(false);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  // exclusão (v0.14): SEM histórico → exclui de vez; COM histórico → o diálogo
  // vira "inativar" (o histórico é a memória do sistema e não se apaga)
  const del = async () => {
    if (!delOf) return;
    const u = delOf.usage;
    const hasHistory = u.entries + u.guides + u.fits > 0;
    try {
      if (hasHistory) {
        await api("/api/schools", { method: "PATCH", body: JSON.stringify({ id: delOf.id, active: false }) });
        toast.success(`${delOf.name} inativada — o histórico foi preservado`);
      } else {
        await api("/api/schools", { method: "DELETE", body: JSON.stringify({ id: delOf.id }) });
        toast.success(`${delOf.name} excluída`);
      }
      setDelOf(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  if (!schools) return <Loading />;
  const ativas = schools.filter((s) => s.active);
  const term = normalizeSearch(q.trim());
  const shown = term
    ? schools.filter((s) => normalizeSearch(s.name).includes(term)
      || normalizeSearch(s.contactName ?? "").includes(term)
      || normalizeSearch(s.email ?? "").includes(term)
      || normalizeSearch(s.route ?? "") === term)
    : schools;
  return (
    <>
      <div className="flex items-center gap-2 flex-wrap">
        <Button size="sm" onClick={openNew}><Plus className="w-3.5 h-3.5" /> Nova escola</Button>
        <div className="relative flex-1 max-w-xs min-w-44">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar escola, contato ou rota…" className="pl-8 h-9" data-cad="busca-escola" />
        </div>
        <span className="text-xs text-muted-foreground self-center">
          {ativas.length} unidades ativas · {ativas.reduce((a, s) => a + s.totalStudents, 0).toLocaleString("pt-BR")} alunos
        </span>
      </div>
      <Card><CardContent className="p-0">
        <div className="divide-y text-sm max-h-[70vh] overflow-y-auto thin-scroll">
          {shown.map((s) => {
            const u = s.usage;
            const hasHistory = u.entries + u.guides + u.fits > 0;
            return (
            <div key={s.id} className={cn("flex items-center gap-3 px-4 py-2.5", !s.active && "opacity-50")}>
              <div className="min-w-0 flex-1">
                <div className="font-medium truncate">
                  {s.name}
                  {s.isProduction && <Badge variant="outline" className="ml-2 h-4 text-[10px]">produção</Badge>}
                  {!s.active && <Badge variant="outline" className="ml-2 h-4 text-[10px]">inativa</Badge>}
                </div>
                <div className="text-xs text-muted-foreground flex items-center gap-1.5 flex-wrap">
                  <span className={cn("inline-flex items-center gap-1 px-1.5 rounded", phaseOf(s.phase).chip, "py-0.5")}>
                    <span className={cn("w-1.5 h-1.5 rounded-full", phaseOf(s.phase).dot)} />
                    {phaseOf(s.phase).label}
                  </span>
                  <span>· rota {s.route ?? "—"} · {s.totalStudents} alunos · {s.mealsPerDay} ref/dia</span>
                  {s.contactName && <span>· {s.contactName}</span>}
                  {hasHistory && <span title={`${u.entries} lançamentos · ${u.guides} guias`} className="text-[10px]">· {u.entries} lançamentos</span>}
                </div>
              </div>
              {/* v0.43 — o switch liga/desliga DIRETO (antes abria o diálogo de
                  edição e o PATCH ia sem catch: erro 403/500 ficava mudo e o
                  switch mentia na tela até recarregar) */}
              <Switch
                checked={s.active}
                aria-label={`${s.active ? "Inativar" : "Reativar"} ${s.name}`}
                title={s.active ? "Escola ativa — clique para inativar" : "Escola inativa — clique para reativar"}
                onCheckedChange={(v) => {
                  api("/api/schools", { method: "PATCH", body: JSON.stringify({ id: s.id, active: v }) })
                    .then(() => {
                      toast.success(`${s.name} ${v ? "reativada" : "inativada"}${!v && hasHistory ? " — histórico intacto" : ""}`);
                      load();
                    })
                    .catch((e) => {
                      toast.error((e as Error).message);
                      load(); // recarrega: o switch volta ao valor real do banco
                    });
                }}
              />
              {/* v0.63 — alvo de toque 32×32 + nome acessível (era 16×16 sem nome) */}
              <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => open(s)} title="Editar escola" aria-label="Editar escola"><Pencil className="w-3.5 h-3.5" /></Button>
              <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => setDelOf(s)} title={hasHistory ? "Tem histórico — inativar" : "Excluir"} aria-label={hasHistory ? `Inativar ${s.name}` : `Excluir ${s.name}`}><Trash2 className="w-3.5 h-3.5 text-destructive" /></Button>
            </div>
            );
          })}
          {shown.length === 0 && <div className="p-6 text-center text-muted-foreground text-sm">nenhuma escola encontrada</div>}
        </div>
      </CardContent></Card>

      <Dialog open={!!edit} onOpenChange={(o) => { if (!o) { setEdit(null); setIsNew(false); } }}>
        <DialogContent className="sm:max-w-[min(32rem,calc(100%-2rem))] max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{isNew ? "Nova escola" : "Editar escola"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1.5"><Label>Nome</Label><Input value={form.name ?? ""} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
            <div className="space-y-1.5">
              <Label>Fase (grupo na grade e cor do balão)</Label>
              <Select value={form.phase ?? "REGULAR"} onValueChange={(v) => setForm((f) => ({ ...f, phase: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PHASE_ORDER.map((k) => (
                    <SelectItem key={k} value={k}>
                      <span className="flex items-center gap-2">
                        <span className={cn("w-2 h-2 rounded-full", PHASES[k].dot)} />
                        {PHASES[k].label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Rota das vans</Label>
              {/* v0.54 — opção "sem rota": padaria/CEMEI sem entrega própria
                  tinha que escolher A ou B na marra (não existia como nascer
                  sem rota). value="" casa com o route null do banco. */}
              <Select value={form.route ?? "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, route: v === "__none__" ? null : v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {/* v0.54 — value sentinel "__none__": o Radix SelectItem não
                      aceita value="" (o item vira indistinguível do "sem
                      seleção"), então a opção "Sem rota" usa sentinela que o
                      onValueChange converte de volta para null. */}
                  <SelectItem value="__none__">Sem rota</SelectItem>
                  <SelectItem value="A">A</SelectItem>
                  <SelectItem value="B">B</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5"><Label>Alunos (parcial)</Label><Input type="number" value={form.studentsPartial ?? 0} onChange={(e) => setForm((f) => ({ ...f, studentsPartial: Number(e.target.value) }))} /></div>
            <div className="space-y-1.5"><Label>Alunos (integral)</Label><Input type="number" value={form.studentsIntegral ?? 0} onChange={(e) => setForm((f) => ({ ...f, studentsIntegral: Number(e.target.value) }))} /></div>
            <div className="space-y-1.5"><Label>Refeições/dia</Label><Input type="number" value={form.mealsPerDay ?? 0} onChange={(e) => setForm((f) => ({ ...f, mealsPerDay: Number(e.target.value) }))} /></div>
            <div className="space-y-1.5">
              <Label>Total de alunos (automático)</Label>
              <div className="h-9 flex items-center px-3 rounded-md border bg-muted/40 text-sm font-semibold tabular-nums">
                {((form.studentsPartial ?? 0) + (form.studentsIntegral ?? 0)).toLocaleString("pt-BR")}
              </div>
            </div>
            <div className="space-y-1.5"><Label>Contato</Label><Input value={form.contactName ?? ""} onChange={(e) => setForm((f) => ({ ...f, contactName: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Telefone</Label><Input value={form.contactPhone ?? ""} onChange={(e) => setForm((f) => ({ ...f, contactPhone: e.target.value }))} placeholder="(65) 99999-0000" /></div>
            <div className="col-span-2 flex items-center gap-2">
              <Switch id="prod" checked={form.isProduction ?? false} onCheckedChange={(v) => setForm((f) => ({ ...f, isProduction: v }))} />
              <Label htmlFor="prod">Unidade de produção (padaria — sem alunos)</Label>
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label>E-mail principal da escola (TO — informativo semanal)</Label>
              <Input value={form.email ?? ""} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="escola@educacao.lrv.mt.gov.br" />
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label>CC merendeiras / cozinha (e-mails separados por vírgula)</Label>
              <Textarea rows={2} value={form.cookEmails ?? ""} onChange={(e) => setForm((f) => ({ ...f, cookEmails: e.target.value }))} placeholder="maria@..., joana@..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setEdit(null); setIsNew(false); }}>Cancelar</Button>
            <Button onClick={save}>{isNew ? "Criar escola" : "Salvar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!delOf} onOpenChange={(o) => !o && setDelOf(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {delOf
                ? delOf.usage.entries + delOf.usage.guides + delOf.usage.fits > 0
                  ? `Inativar ${delOf.name}?`
                  : `Excluir ${delOf.name}?`
                : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {delOf && delOf.usage.entries + delOf.usage.guides + delOf.usage.fits > 0 ? (
                <>
                  Esta escola tem histórico ({delOf.usage.entries} lançamentos, {delOf.usage.guides} guias de despacho) — apagar
                  quebraria a memória do sistema. Ela será <b>inativada</b>: sai das grades e dos lançamentos novos, e pode ser
                  reativada depois se precisar. O histórico fica intacto.
                </>
              ) : (
                <>
                  Sem lançamentos, guias ou encaixes — esta escola pode ser <b>excluída de vez</b>. Esta ação não pode ser desfeita.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={cn(delOf && delOf.usage.entries + delOf.usage.guides + delOf.usage.fits === 0 && "bg-destructive text-white hover:bg-destructive/90")}
              onClick={(e) => { e.preventDefault(); del(); }}
            >
              {delOf && delOf.usage.entries + delOf.usage.guides + delOf.usage.fits > 0 ? "Inativar escola" : "Excluir escola"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ─── PRODUTOS ────────────────────────────────────────────────────────────────
function ProdutosTab() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [catOrder, setCatOrder] = useState<string[]>([]);
  const [q, setQ] = useState("");
  // v0.6.7 — inativos fora da grade por padrão (o duplicado antigo "não sumia
  // nunca, ocupava espaço"); o interruptor traz de volta para a lixeira
  // excluir de vez — e exclusão REAL agora: licitação não trava mais
  const [mostraInativos, setMostraInativos] = useState(false);
  const [edit, setEdit] = useState<Product | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [form, setForm] = useState<Partial<Product>>({});
  const [delOf, setDelOf] = useState<Product | null>(null);
  // v0.16 — renomear categoria em lote (lápis do título da categoria)
  const [renameCat, setRenameCat] = useState<{ from: string; to: string } | null>(null);
  // v0.63 — suspeitas de duplicata ENTRE ATIVOS (mesmo nome normalizado — a
  // régua da sincronização — ou mesmo código de CD). A API calcula; aqui só
  // marca a linha para o gestor resolver (desativar o antigo → renomear o
  // importado — o fluxo do Iogurte da v0.23).
  const [dupes, setDupes] = useState<Record<string, { name: string; category: string; como: string }[]>>({});

  const load = () => api<{ products: Product[]; catOrder: string[]; dupes?: Record<string, { name: string; category: string; como: string }[]> }>("/api/products")
    .then((r) => { setProducts(r.products); setCatOrder(r.catOrder); setDupes(r.dupes ?? {}); })
    .catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, []);

  // v0.16 — ativar/desativar direto na linha (pedido do gestor): produto
  // inativo sai da grade de lançamento e das novas guias — útil entre uma
  // licitação e outra, quando o item não está no cardápio da vez. O histórico
  // e o saldo no CD ficam intactos (enquanto tiver saldo, o CD continua
  // vendo o produto no Estoque).
  const toggleActive = async (p: Product) => {
    try {
      const r = await api<{ ignorado?: boolean }>("/api/products", { method: "PATCH", body: JSON.stringify({ id: p.id, active: !p.active }) });
      toast.success(
        p.active
          ? `${p.name} desativado — sai da grade de lançamento (reativa quando voltar à licitação)`
            // v0.6.8 — importado inativado não é recriado pela sync (ignorado do contratos)
            + (r.ignorado ? " e não volta da sincronização (revertível na aba Vínculos)" : "")
          : `${p.name} ativado — volta para a grade de lançamento`,
      );
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  // v0.16 — renomear a categoria inteira (todos os produtos de uma vez)
  const doRenameCat = async () => {
    if (!renameCat) return;
    const to = renameCat.to.trim();
    if (!to || to === renameCat.from) { toast.error("Digite um novo nome diferente do atual"); return; }
    try {
      const r = await api<{ count: number }>("/api/products", {
        method: "PATCH",
        body: JSON.stringify({ renameCategory: { from: renameCat.from, to } }),
      });
      toast.success(`Categoria renomeada — ${r.count} produtos passaram para “${to}”`);
      setRenameCat(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  // ordem dos PRODUTOS dentro da categoria (setinha da linha — v0.13)
  const move = async (id: string, dir: "up" | "down") => {
    try {
      await api("/api/products", { method: "PATCH", body: JSON.stringify({ id, move: dir }) });
      load();
    } catch (e) { toast.error((e as Error).message); }
  };
  // ordem das CATEGORIAS (setinha do título — v0.14): vale na grade de
  // lançamento, no estoque CD, nos relatórios e nos impressos
  const moveCat = async (category: string, dir: "up" | "down") => {
    try {
      await api("/api/products", { method: "PATCH", body: JSON.stringify({ category, moveCategory: dir }) });
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  const openNew = () => {
    setEdit({ id: "" } as Product);
    setIsNew(true);
    setForm({ name: "", unit: "", category: "", origin: "MERCADO", isStockable: false, approvedBrand: "", licitCode: "", price: 0, price2: null });
  };
  const save = async () => {
    if (!edit) return;
    if (!form.name?.trim() || !form.unit?.trim() || !form.category?.trim()) {
      toast.error("Nome, unidade e categoria são obrigatórios");
      return;
    }
    try {
      if (isNew) {
        await api("/api/products", { method: "POST", body: JSON.stringify(form) });
        toast.success("Produto criado — nasce no fim da categoria");
      } else {
        // v0.16 — só campos de produto (a tela antiga mandava o objeto inteiro
        // e a edição dava erro 500 desde a v0.14)
        await api("/api/products", {
          method: "PATCH",
          body: JSON.stringify({
            id: edit.id,
            name: form.name?.trim(),
            unit: form.unit?.trim(),
            category: form.category?.trim(),
            origin: form.origin ?? "MERCADO",
            isStockable: Boolean(form.isStockable),
            approvedBrand: form.approvedBrand?.trim() || null,
            licitCode: form.licitCode?.trim() || null,
            price: Number(form.price) || 0,
            price2: form.price2 == null ? null : Number(form.price2),
            active: form.active ?? true,
          }),
        });
        toast.success("Produto atualizado");
      }
      setEdit(null);
      setIsNew(false);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  // exclusão (v0.14): sem histórico → exclui; com histórico → desativa
  // v0.6.8 — item de fornecedor NÃO é histórico (v0.6.7 no servidor, mas a
  // tela ainda contava `licits` e mandava TODO importado para a desativação —
  // ele ficava inativo "que não some" e a sync recriava o nome cru). Agora
  // quem tem só item de fornecedor é EXCLUÍDO de verdade, e o servidor grava
  // os nomes crus na lista de ignorados: a sync não o recria.
  const del = async () => {
    if (!delOf) return;
    const u = delOf.usage;
    const temHistorico = u.entries + u.movements + u.fits > 0;
    try {
      if (temHistorico) {
        const r = await api<{ ignorado?: boolean }>("/api/products", { method: "PATCH", body: JSON.stringify({ id: delOf.id, active: false }) });
        toast.success(
          `${delOf.name} desativado — o histórico foi preservado`
          + (r.ignorado ? "; não volta da sincronização (dá para reverter na aba Vínculos)" : ""),
        );
      } else {
        try {
          const r = await api<{ ignorado?: boolean }>("/api/products", { method: "DELETE", body: JSON.stringify({ id: delOf.id }) });
          toast.success(
            r.ignorado
              ? `${delOf.name} excluído — não volta mais da sincronização (item ignorado do contratos; dá para reverter na aba Vínculos)`
              : `${delOf.name} excluído`,
          );
        } catch (e) {
          // contagem física ou pedido de fornecedor que a lista da tela não
          // traz: o servidor recusa a exclusão (409) e devolve as contagens —
          // cai para a desativação, que preserva o histórico
          const err = e as Error & { status?: number; data?: { usage?: { contagens?: number; pedidosFornecedor?: number } } };
          if (err.status !== 409) throw err;
          await api("/api/products", { method: "PATCH", body: JSON.stringify({ id: delOf.id, active: false }) });
          toast.success(
            `${delOf.name} desativado — tem ${err.data?.usage?.contagens ?? 0} contagem(ões) física(s) e ${err.data?.usage?.pedidosFornecedor ?? 0} pedido(s) de fornecedor; histórico preservado`,
          );
        }
      }
      setDelOf(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  if (!products) return <Loading />;
  const base = mostraInativos ? products : products.filter((p) => p.active);
  const qNorm = normalizeSearch(q.trim());
  const shown = qNorm ? base.filter((p) => normalizeSearch(p.name).includes(qNorm) || normalizeSearch(p.category).includes(qNorm)) : base;
  const inativos = products.filter((p) => !p.active).length;
  // a ordem dos grupos é a que veio do servidor (catOrder Setting → a mesma
  // da grade de lançamento e dos impressos); dentro do grupo, adminOrder
  const groups = [...new Set(shown.map((p) => p.category))]
    .map((c) => ({
      cat: c,
      list: shown
        .filter((p) => p.category === c)
        .sort((a, b) => (a.adminOrder - b.adminOrder) || a.name.localeCompare(b.name)),
    }));

  return (
    <>
      <div className="flex items-center gap-2 flex-wrap">
        <Button size="sm" onClick={openNew}><Plus className="w-3.5 h-3.5" /> Novo produto</Button>
        <div className="relative flex-1 max-w-xs min-w-44">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto…" className="pl-8 h-9" />
        </div>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
          <Switch checked={mostraInativos} onCheckedChange={setMostraInativos} />
          mostrar inativos{inativos > 0 ? ` (${inativos})` : ""}
        </label>
        <span className="text-xs text-muted-foreground">
          {shown.length} produtos · {catOrder.length} categorias
          {inativos > 0 && !mostraInativos && ` · ${inativos} inativo${inativos === 1 ? "" : "s"} escondido${inativos === 1 ? "" : "s"}`}
          {!q && " · setinhas da linha: ordem na categoria; do título: ordem das categorias"}
        </span>
      </div>
      <Card><CardContent className="p-0">
        <div className="text-sm max-h-[66vh] overflow-y-auto thin-scroll">
          {groups.map(({ cat, list }) => (
            <div key={cat}>
              <div className="sticky top-0 z-10 bg-card px-4 py-1.5 border-b text-[11px] font-bold uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                {!q && (
                  <span className="flex gap-0.5 shrink-0">
                    <button onClick={() => moveCat(cat, "up")} className="p-1 rounded hover:bg-accent" title="Subir a categoria (muda a ordem na grade e nos impressos)" data-cat-move="up"><ArrowUp className="w-3 h-3" /></button>
                    <button onClick={() => moveCat(cat, "down")} className="p-1 rounded hover:bg-accent" title="Descer a categoria (muda a ordem na grade e nos impressos)" data-cat-move="down"><ArrowDown className="w-3 h-3" /></button>
                    <button onClick={() => setRenameCat({ from: cat, to: cat })} className="p-1 rounded hover:bg-accent" title="Renomear a categoria (todos os produtos dela de uma vez)" data-cat-rename="1"><Tags className="w-3 h-3" /></button>
                  </span>
                )}
                <span className="truncate">{cat}</span>
                <span className="font-normal normal-case">· {list.length}</span>
              </div>
              {list.map((p) => {
                const u = p.usage;
                // v0.6.7 — licitação NÃO é mais histórico (apaga junto): trava
                // de verdade é entrada/movimentação/guia/contagem/pedido. O
                // servidor reconferencia (fonte da verdade) — aqui é só para
                // o diálogo decidir a mensagem.
                const hasHistory = u.entries + u.movements + u.fits > 0;
                return (
                <div key={p.id} className={cn("flex items-center gap-2 px-3 py-2 border-b last:border-0", !p.active && "opacity-50")}>
                  <div className="w-12 flex gap-0.5 shrink-0">
                    {!q && (
                      <>
                        <button onClick={() => move(p.id, "up")} className="p-1 rounded hover:bg-accent" title="Subir na categoria"><ArrowUp className="w-3 h-3" /></button>
                        <button onClick={() => move(p.id, "down")} className="p-1 rounded hover:bg-accent" title="Descer na categoria"><ArrowDown className="w-3 h-3" /></button>
                      </>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">
                      {p.name}
                      {p.isStockable && <Badge variant="outline" className="ml-2 h-4 text-[10px]">CD</Badge>}
                      {p.origin === "AF" && <Leaf className="w-3 h-3 inline ml-1.5 text-emerald-600" />}
                      {!p.active && <Badge variant="outline" className="ml-2 h-4 text-[10px]">inativo</Badge>}
                      {/* v0.6.7 — "vem do contrato" na própria grade: o vínculo
                          vivo aparece em qualquer lista, com o DE_PARA no
                          tooltip (a resposta da "Abobrinha" onde você estiver) */}
                      {p.active && p.licitations.length > 0 && (
                        <Badge
                          variant="outline"
                          className="ml-2 h-4 text-[10px] border-emerald-600/40 text-emerald-700 dark:text-emerald-400 cursor-help"
                          title={`Vem do contrato: ${p.licitations.map((l) => `${l.supplier}${l.licitName ? ` — casa como "${l.licitName}"` : ""}`).join(" · ")}`}
                        >
                          contrato
                        </Badge>
                      )}
                      {/* v0.63 — possível duplicata: outro ATIVO com o mesmo nome
                          (em categoria nenhuma-importa) ou o mesmo código de CD */}
                      {p.active && dupes[p.id]?.length > 0 && (
                        <Badge
                          variant="outline"
                          className="ml-2 h-4 text-[10px] border-amber-500/60 text-amber-700 dark:text-amber-400 cursor-help"
                          title={`Possível duplicata: ${dupes[p.id].map((d) => `"${d.name}" em "${d.category}" (${d.como})`).join("; ")}`}
                        >
                          duplicata?
                        </Badge>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {p.unit} · ref. {fmtMoney(p.price || 0)}
                      {p.licitations.length > 0 && ` · ${p.licitations.map((l) => l.supplier).join(", ")}`}
                    </div>
                  </div>
                  <Button
                    size="sm" variant="ghost" className="h-7 w-7 p-0 shrink-0"
                    onClick={() => toggleActive(p)}
                    title={p.active ? "Desativar — tira da grade de lançamento (entre licitações) sem apagar nada" : "Ativar — volta para a grade de lançamento"}
                    data-prod-toggle={p.active ? "off" : "on"}
                  >
                    {p.active
                      ? <Power className="w-3.5 h-3.5 text-muted-foreground" />
                      : <PowerOff className="w-3.5 h-3.5 text-amber-500" />}
                  </Button>
                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => { setEdit(p); setIsNew(false); setForm(p); }} title="Editar produto" aria-label="Editar produto"><Pencil className="w-3.5 h-3.5" /></Button>
                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => setDelOf(p)} title={hasHistory ? "Tem histórico — desativar" : "Excluir"} aria-label={hasHistory ? `Desativar ${p.name}` : `Excluir ${p.name}`}><Trash2 className="w-3.5 h-3.5 text-destructive" /></Button>
                </div>
                );
              })}
            </div>
          ))}
          {shown.length === 0 && (
            <div className="p-6 text-center text-muted-foreground text-sm">nenhum produto encontrado</div>
          )}
        </div>
      </CardContent></Card>

      {/* lista de categorias existentes p/ o datalist do "Novo produto" */}
      <datalist id="categorias-existentes">
        {catOrder.map((c) => <option key={c} value={c} />)}
      </datalist>

      <Dialog open={!!edit} onOpenChange={(o) => { if (!o) { setEdit(null); setIsNew(false); } }}>
        <DialogContent className="sm:max-w-[min(32rem,calc(100%-2rem))] max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{isNew ? "Novo produto" : "Editar produto"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1.5">
              <Label>Nome</Label>
              <Input value={form.name ?? ""} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
              <p className="text-[11px] text-muted-foreground">Pode renomear à vontade: produtos que vieram do contratos guardam o nome da licitação no item do fornecedor ("Nome na licitação") — a sincronização continua casando. Nome ocupado por produto INATIVO não bloqueia — desative o outro pela lixeira primeiro e depois renomeie.</p>
            </div>
            <div className="space-y-1.5"><Label>Unidade</Label><Input value={form.unit ?? ""} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} placeholder="kg, pct, un, maço, L…" /></div>
            <div className="space-y-1.5">
              <Label>Categoria</Label>
              <Input
                list="categorias-existentes"
                value={form.category ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                placeholder="escolha uma ou digite nova"
              />
              <p className="text-[11px] text-muted-foreground">Categoria nova nasce no fim da lista — depois ordene com as setinhas do título.</p>
            </div>
            <div className="space-y-1.5">
              <Label>Origem</Label>
              <Select value={form.origin ?? "MERCADO"} onValueChange={(v) => setForm((f) => ({ ...f, origin: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="AF">Agricultura Familiar</SelectItem>
                  <SelectItem value="MERCADO">Mercado/Indústria</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 pt-6">
              <Switch id="stk" checked={form.isStockable ?? false} onCheckedChange={(v) => setForm((f) => ({ ...f, isStockable: v }))} />
              <Label htmlFor="stk">Estocável (sai do CD)</Label>
            </div>
            {/* v0.64 — o código vale para TODO item (estocável ou não): é o
                mesmo código do Betha (prefeitura) e da planilha do CD; a baixa
                (Relatórios › Betha) precisa dele em cada produto */}
            <div className="space-y-1.5">
              <Label>Código (CD / Betha)</Label>
              <Input value={form.licitCode ?? ""} onChange={(e) => setForm((f) => ({ ...f, licitCode: e.target.value }))} />
              <p className="text-[11px] text-muted-foreground">código do item na prefeitura — preencha para todo produto, estocável ou não; a exportação de baixa do Betha usa este código.</p>
            </div>
            <div className="space-y-1.5"><Label>Marca aprovada</Label><Input value={form.approvedBrand ?? ""} onChange={(e) => setForm((f) => ({ ...f, approvedBrand: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Preço ref. 1º sem</Label><Input type="number" step="any" value={form.price ?? 0} onChange={(e) => setForm((f) => ({ ...f, price: Number(e.target.value) }))} /></div>
            <div className="space-y-1.5"><Label>Preço ref. 2º sem</Label><Input type="number" step="any" value={form.price2 ?? 0} onChange={(e) => setForm((f) => ({ ...f, price2: e.target.value === "" ? null : Number(e.target.value) }))} /></div>
            {!isNew && (
              <div className="col-span-2 flex items-center gap-2 border-t pt-3">
                <Switch id="p-active" checked={form.active ?? true} onCheckedChange={(v) => setForm((f) => ({ ...f, active: v }))} />
                <Label htmlFor="p-active" className="font-normal">Ativo (aparece na grade de lançamento e nas novas guias)</Label>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setEdit(null); setIsNew(false); }}>Cancelar</Button>
            <Button onClick={save}>{isNew ? "Criar produto" : "Salvar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!delOf} onOpenChange={(o) => !o && setDelOf(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {delOf
                ? delOf.usage.entries + delOf.usage.movements + delOf.usage.fits > 0
                  ? `Desativar ${delOf.name}?`
                  : `Excluir ${delOf.name}?`
                : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {delOf && delOf.usage.entries + delOf.usage.movements + delOf.usage.fits > 0 ? (
                <>
                  Este produto tem histórico ({delOf.usage.entries} lançamentos, {delOf.usage.movements} movimentos de estoque,
                  {" "}{delOf.usage.fits} encaixes) — apagar quebraria relatórios e a memória do sistema. Ele será{" "}
                  <b>desativado</b>: sai da grade de lançamento e das novas guias, e pode ser reativado depois. O histórico fica intacto.
                  {" "}<b>O nome dele fica LIVRE</b>: outro produto (por ex. o importado do contratos) pode passar a usar este nome —
                  {" "}e para reativar este no futuro, o nome precisa estar livre de novo (senão o sistema avisa).
                  {delOf.usage.licits > 0 && (
                    <>{" "}Como ele vinha do contratos ({delOf.usage.licits} item(ns) de fornecedor), o nome cru fica na lista de
                    {" "}<b>ignorados</b>: a sincronização não o recria com o nome cru (revertível em Cadastros › Vínculos).</>
                  )}
                </>
              ) : (
                <>
                  Sem lançamentos nem movimentos — este produto pode ser <b>excluído de vez</b>. Esta ação não pode ser desfeita.
                  {delOf && delOf.usage.licits > 0 && (
                    <>{" "}Ele vinha do contratos ({delOf.usage.licits} item(ns) de fornecedor): o nome cru fica na lista de
                    {" "}<b>ignorados</b> e a sincronização <b>não o recria</b> — antes era isso que fazia o importado “voltar”.
                    {" "}Dá para reverter em Cadastros › Vínculos.</>
                  )}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={cn(delOf && delOf.usage.entries + delOf.usage.movements + delOf.usage.fits === 0 && "bg-destructive text-white hover:bg-destructive/90")}
              onClick={(e) => { e.preventDefault(); del(); }}
            >
              {delOf && delOf.usage.entries + delOf.usage.movements + delOf.usage.fits > 0 ? "Desativar produto" : "Excluir produto"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* v0.16 — renomear categoria (lápis/Tags do título): todos os produtos
          da categoria passam para o novo nome de uma vez; se já existir uma
          categoria com o novo nome, as duas se JUNTAM */}
      <Dialog open={!!renameCat} onOpenChange={(o) => !o && setRenameCat(null)}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Renomear categoria</DialogTitle>
            <DialogDescription>
              Todos os produtos de “{renameCat?.from}” passam para o novo nome — na grade de lançamento,
              no estoque, nos relatórios e nos impressos. Se já existir uma categoria com o novo nome,
              as duas se juntam numa só.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label>Novo nome da categoria</Label>
            <Input
              value={renameCat?.to ?? ""}
              onChange={(e) => setRenameCat((r) => (r ? { ...r, to: e.target.value } : r))}
              onKeyDown={(e) => e.key === "Enter" && doRenameCat()}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameCat(null)}>Cancelar</Button>
            <Button onClick={doRenameCat}>Renomear categoria</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── FORNECEDORES ────────────────────────────────────────────────────────────
function FornecedoresTab() {
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null);
  const [editLicit, setEditLicit] = useState<(Supplier["licitations"][number] & { supplier: string; supplierId: string }) | null>(null);
  // v0.61 (D16) — diff pendente de confirmação no AlertDialog de zerar saldo
  const [zerarPendente, setZerarPendente] = useState<Record<string, unknown> | null>(null);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [newOpen, setNewOpen] = useState(false);
  const [newSup, setNewSup] = useState({ name: "", isAF: false, contractNumber: "" });
  const [editSup, setEditSup] = useState<Supplier | null>(null);
  const [supForm, setSupForm] = useState({ name: "", cnpj: "", email: "", phone: "", contractNumber: "", isAF: false, active: true });
  // v0.16 — exclusão/inativação de fornecedor (mesma regra de escolas e produtos)
  const [delSup, setDelSup] = useState<Supplier | null>(null);
  // v0.20 — sincronização dos saldos reais (empenhos do sistema de contratos)
  const [syncing, setSyncing] = useState(false);
  const [syncReport, setSyncReport] = useState<SyncReport | null>(null);
  const [lastSync, setLastSync] = useState<SyncReport | null>(null);

  const load = () => api<{ suppliers: Supplier[] }>("/api/suppliers").then((r) => setSuppliers(r.suppliers)).catch((e) => toast.error(e.message));
  useEffect(() => {
    load();
    // selo "última sincronização" (Setting do servidor)
    api<SyncReport>("/api/sync-saldos").then(setLastSync).catch(() => {});
  }, []);

  // v0.20 — puxa os empenhos ativos do contratos e atualiza o espelho local
  // (balance/balanceMoney/balanceTotal). Depois de registrar pedidos LÁ, é
  // só clicar aqui para os saldos desta tela (e do lançamento/distribuição)
  // ficarem em dia com o contrato.
  const runSync = async () => {
    setSyncing(true);
    try {
      const r = await api<SyncReport>("/api/sync-saldos", { method: "POST" });
      setSyncReport(r);
      setLastSync(r);
      const novos = r.produtosCriados?.length ?? 0;
      const entradas = r.recebimentos?.entradas ?? 0;
      // v0.6.8 — CD vinculado é o estado NORMAL (entrega sinalizada lá casa
      // aqui; saldo do contrato não entra); ignorados são os que o gestor
      // tirou do catálogo e a sync deixou de recriar
      const cd = r.cdVinculados ?? 0;
      const ignorados = r.ignoradosPulados ?? 0;
      // v0.6.10 — item que saiu da grade porque o par sumiu do contratos
      const fora = r.itensForaDoContrato?.length ?? 0;
      toast.success(
        `Saldos sincronizados — ${r.atualizados} atualizados, ${r.itensCriados} criados`
        + (novos > 0 ? `, ${novos} produtos novos do contratos` : "")
        + (entradas > 0 ? `, ${entradas} entrada${entradas > 1 ? "s" : ""} no estoque` : "")
        + (cd > 0 ? `, ${cd} CD com vínculo (sem saldo do contrato)` : "")
        + (ignorados > 0 ? `, ${ignorados} ignorado${ignorados > 1 ? "s" : ""} não recriado${ignorados > 1 ? "s" : ""}` : "")
        + (fora > 0 ? `, ${fora} item${fora > 1 ? "s" : ""} desativado${fora > 1 ? "s" : ""} (fora do contratos)` : ""),
      );
      load();
    } catch (e) { toast.error((e as Error).message); }
    finally { setSyncing(false); }
  };

  // v0.16 — sem histórico exclui de vez; com histórico o servidor INATIVA o
  // fornecedor e os itens licitados dele (saem da distribuição e da grade;
  // pedidos/encaixes antigos intactos)
  const delSupplier = async () => {
    if (!delSup) return;
    try {
      const r = await api<{ deactivated: boolean }>("/api/suppliers", { method: "DELETE", body: JSON.stringify({ id: delSup.id }) });
      toast.success(
        r.deactivated
          ? `${delSup.name} inativado — os itens licitados dele também saem da distribuição (histórico preservado)`
          : `${delSup.name} excluído`,
      );
      setDelSup(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  const openEditSup = (s: Supplier) => {
    setEditSup(s);
    setSupForm({
      name: s.name, cnpj: s.cnpj ?? "", email: s.email ?? "", phone: s.phone ?? "",
      contractNumber: s.contractNumber ?? "", isAF: s.isAF, active: s.active,
    });
  };
  const saveSup = async () => {
    if (!editSup) return;
    try {
      await api("/api/suppliers", {
        method: "PUT",
        body: JSON.stringify({ id: editSup.id, ...supForm }),
      });
      toast.success("Fornecedor atualizado");
      setEditSup(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  const saveLicit = async () => {
    if (!editLicit) return;
    // v0.43 — manda SÓ o que o ajuste mudou (diff contra a linha carregada no
    // diálogo). Antes o PATCH regravava os 6 campos com os valores da TELA:
    // um sync de saldos rodando com o diálogo aberto era sobrescrito pelo
    // saldo velho na hora de Salvar. Campo não tocado não vai no corpo.
    // v0.49 — os campos numéricos chegam como STRING bruta (vírgula segura)
    // e viram número AQUI num ponto só (parseQty), como na grade.
    const orig: Record<string, unknown> = {
      balance: editLicit.balance, capacity: editLicit.capacity, price: editLicit.price,
      price2: editLicit.price2, licitName: editLicit.licitName, active: editLicit.active,
    };
    const raw = (k: string): number | null => {
      const v = form[k];
      if (v === undefined || v === null || String(v).trim() === "") return null;
      return parseQty(String(v));
    };
    const parsed: Record<string, unknown> = {
      balance: raw("balance"), capacity: raw("capacity"),
      price: raw("price"), price2: raw("price2"),
      licitName: form.licitName == null || form.licitName === "" ? null : form.licitName,
      active: form.active === undefined ? null : form.active,
    };
    const changed: Record<string, unknown> = {};
    for (const k of Object.keys(orig)) {
      const a = orig[k] == null ? null : orig[k];
      const b = parsed[k] == null ? null : parsed[k];
      const differs = typeof a === "number" && typeof b === "number"
        ? Math.abs(a - b) >= 0.001
        : b !== a;
      if (differs) changed[k] = b;
    }
    if (Object.keys(changed).length === 0) { setEditLicit(null); return; }
    // v0.54 — zerar saldo pede confirmação: limpar o campo "Saldo licitado"
    // (ou digitar 0) gravava 0 NA HORA — o item saía da distribuição sem
    // chance de voltar atrás. Zerar de propósito existe (licitação
    // encerrada), então pergunta antes; cancelar fecha o diálogo sem gravar.
    // v0.55 — LIMPAR o campo também: rascunho vazio devolve null (não 0), a
    // checagem "=== 0" não disparava e o servidor convertia null → 0 no
    // mesmo PATCH — saldo zerado sem a pergunta.
    if ((changed.balance === 0 || changed.balance === null) && (editLicit.balance ?? 0) > 0) {
      // v0.61 (D16) — a pergunta saiu do window.confirm (o nativo não acompanha
      // o tema escuro e o "não exibir mais diálogos" do navegador fazia esta
      // função devolver false PARA SEMPRE — o zerar parava naquele navegador)
      // e foi para o AlertDialog padrão: o diff fica guardado e o diálogo decide.
      setZerarPendente(changed);
      return;
    }
    await gravarLicit(changed);
  };

  // v0.61 (D16) — gravação separada da validação: o mesmo diff é gravado pelo
  // "Salvar" direto ou pelo confirmar do AlertDialog de zerar saldo.
  // v0.61 — CORREÇÃO de regressão da v0.54 (topada ao testar o D16): o PATCH
  // confere a existência do FORNECEDOR pelo b.id, mas o corpo mandava o id do
  // ITEM LICITADO nos dois campos — "Fornecedor não encontrado" em todo
  // salvar. Cada id volta ao seu lugar (fornecedor no topo, item no licit.id).
  const gravarLicit = async (changed: Record<string, unknown>) => {
    if (!editLicit) return;
    try {
      await api("/api/suppliers", {
        method: "PATCH",
        body: JSON.stringify({ id: editLicit.supplierId, licit: { id: editLicit.id, ...changed } }),
      });
      toast.success("Item licitado atualizado");
      setEditLicit(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  // v0.61 (D16) — confirmado no AlertDialog: fecha a confirmação e grava
  const confirmarZerar = async () => {
    if (!zerarPendente) return;
    setZerarPendente(null);
    await gravarLicit(zerarPendente);
  };
  const create = async () => {
    if (!newSup.name) return;
    try {
      await api("/api/suppliers", { method: "POST", body: JSON.stringify({ name: newSup.name, isAF: newSup.isAF, contractNumber: newSup.contractNumber.trim() || null }) });
      toast.success("Fornecedor criado");
      setNewOpen(false);
      setNewSup({ name: "", isAF: false, contractNumber: "" });
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  const saveContract = async (s: Supplier, value: string) => {
    const v = value.trim() || null;
    if (v === s.contractNumber) return;
    try {
      await api("/api/suppliers", { method: "PATCH", body: JSON.stringify({ id: s.id, contractNumber: v }) });
      toast.success(`Contrato nº ${v ?? "removido"} — ${s.name}`);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  if (!suppliers) return <Loading />;
  return (
    <>
      <div className="flex flex-wrap gap-2 items-center">
        <Button size="sm" onClick={() => setNewOpen(true)}><Plus className="w-3.5 h-3.5" /> Novo fornecedor</Button>
        <Button size="sm" variant="secondary" onClick={runSync} disabled={syncing} title="Lê os empenhos ativos do sistema de contratos e atualiza os saldos desta tela, do lançamento e da distribuição">
          {syncing ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Sincronizar saldos
        </Button>
        <span className="text-xs text-muted-foreground">
          saldos reais vêm do contratos (empenhos) — sincronize depois de registrar pedidos lá
          {lastSync?.at && ` · última ${new Date(lastSync.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`}
        </span>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {suppliers.map((s) => (
          <Card key={s.id}>
            <CardContent className="p-4 space-y-2">
              <div className="flex items-center gap-2">
                <span className="font-bold truncate" title={s.cnpj ? `${s.name} — CNPJ ${s.cnpj}` : s.name}>{s.name}</span>
                {s.isAF && <Badge className="h-5 bg-emerald-600 text-white text-[10px]"><Leaf className="w-3 h-3" /> AF</Badge>}
                {!s.active && <Badge variant="outline" className="h-5 text-[10px]">inativo</Badge>}
                <span className="ml-auto text-xs text-muted-foreground shrink-0">{s.licitations.filter((l) => l.active).length} itens</span>
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0 shrink-0" onClick={() => openEditSup(s)} title="Editar dados do fornecedor" aria-label="Editar dados do fornecedor"><Pencil className="w-3.5 h-3.5" /></Button>
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0 shrink-0" onClick={() => setDelSup(s)} title={s.usage.total > 0 ? "Tem histórico — inativar" : "Excluir"} aria-label={s.usage.total > 0 ? "Inativar fornecedor" : "Excluir fornecedor"}><Trash2 className="w-3.5 h-3.5 text-destructive" /></Button>
              </div>
              {(s.cnpj || s.email || s.phone) && (
                <div className="text-xs text-muted-foreground -mt-1 flex flex-wrap gap-x-3">
                  {s.cnpj && <span>CNPJ {s.cnpj}</span>}
                  {s.email && <span>{s.email}</span>}
                  {s.phone && <span>{s.phone}</span>}
                </div>
              )}
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground shrink-0">Contrato nº</Label>
                {/* v0.43 — key com o valor: input não-controlado (defaultValue)
                    não reage à troca do suppliers depois de salvar pelo diálogo
                    de edição — o campo continuava mostrando o nº velho até
                    remontar o card. A key força remontar quando o valor muda. */}
                <Input
                  key={`${s.id}:${s.contractNumber ?? ""}`}
                  defaultValue={s.contractNumber ?? ""}
                  placeholder="ex.: 123/2025 — sai no pedido impresso"
                  className="qty-input h-7 text-xs"
                  onBlur={(e) => saveContract(s, e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                />
              </div>
              <div className="max-h-56 overflow-y-auto thin-scroll divide-y rounded-lg border">
                {s.licitations.map((l) => (
                  <button
                    key={l.id}
                    onClick={() => { setEditLicit({ ...l, supplier: s.name, supplierId: s.id }); setForm({ balance: l.balance, capacity: l.capacity, price: l.price, price2: l.price2, licitName: l.licitName, active: l.active }); }}
                    className={cn("w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent/50", !l.active && "opacity-50")}
                  >
                    <span className="flex-1 truncate text-xs font-medium">{l.product}</span>
                    {/* v0.20 — saldo em un. + R$ (espelho do contratos) e preço
                        licitado DESTE fornecedor (2 fornecedores = 2 valores) */}
                    <span
                      className="text-xs text-muted-foreground tabular-nums shrink-0"
                      title={`saldo ${l.balance.toLocaleString("pt-BR")}${l.balanceMoney != null ? ` · R$ ${l.balanceMoney.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}` : " (sem sincronização)"}${l.price > 0 ? ` · preço R$ ${l.price.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ""}`}
                    >
                      saldo {l.balance.toLocaleString("pt-BR")}
                      {l.balanceMoney != null && ` (R$ ${l.balanceMoney.toLocaleString("pt-BR", { maximumFractionDigits: 0 })})`}
                      {l.price > 0 && ` · R$ ${l.price.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                      {` · cap ${l.capacity?.toLocaleString("pt-BR") ?? "∞"}`}
                    </span>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* v0.20 — relatório da sincronização de saldos com o contratos: o que
          veio, o que mudou, o que ficou de fora (e por quê) */}
      <Dialog open={!!syncReport} onOpenChange={(o) => !o && setSyncReport(null)}>
        <DialogContent className="sm:max-w-[min(32rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Sincronização de saldos — sistema de contratos</DialogTitle>
            <DialogDescription>
              Espelho atualizado com os empenhos ativos do contratos: saldo por fornecedor (unidade e R$), teto licitado e preço.
              Produtos que só existem lá nascem sozinhos aqui com o nome da licitação; itens que NÃO vieram do contratos mantêm o saldo atual.
              Recebimentos conferidos lá viram entrada no estoque CD sozinhos (v0.24).
            </DialogDescription>
          </DialogHeader>
          <div className="text-sm space-y-3 max-h-[60vh] overflow-y-auto thin-scroll pr-1">
            <div className="grid grid-cols-5 gap-2 text-xs">
              <div className="rounded-lg border p-2">
                <div className="text-muted-foreground">lidas</div>
                <div className="text-lg font-bold tabular-nums">{syncReport?.lidosContratos ?? 0}</div>
              </div>
              <div className="rounded-lg border p-2">
                <div className="text-muted-foreground">atualizadas</div>
                <div className="text-lg font-bold tabular-nums">{syncReport?.atualizados ?? 0}</div>
              </div>
              <div className="rounded-lg border p-2">
                <div className="text-muted-foreground">inalteradas</div>
                <div className="text-lg font-bold tabular-nums">{syncReport?.inalterados ?? 0}</div>
              </div>
              <div className="rounded-lg border p-2">
                <div className="text-muted-foreground">criadas</div>
                <div className="text-lg font-bold tabular-nums">{syncReport?.itensCriados ?? 0}</div>
              </div>
              <div className="rounded-lg border p-2">
                <div className="text-muted-foreground">produtos novos</div>
                <div className="text-lg font-bold tabular-nums">{syncReport?.produtosCriados?.length ?? 0}</div>
              </div>
            </div>
            {/* v0.24 — a ponte do recebimento: entradas que nasceram da
                conferência da entrega LÁ + o que está a caminho do CD */}
            {syncReport?.recebimentos && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Recebimentos do contratos → estoque CD</div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border p-2">
                    <div className="text-muted-foreground">entradas criadas</div>
                    <div className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{syncReport.recebimentos.entradas}</div>
                  </div>
                  <div className="rounded-lg border p-2">
                    <div className="text-muted-foreground">entrega direta às escolas</div>
                    <div className="text-lg font-bold tabular-nums">{syncReport.recebimentos.entregaDireta}</div>
                  </div>
                  <div className="rounded-lg border p-2">
                    <div className="text-muted-foreground">ajustes / desfeitos</div>
                    <div className="text-lg font-bold tabular-nums">{syncReport.recebimentos.ajustes + syncReport.recebimentos.desfeitos}</div>
                  </div>
                </div>
                <div className="text-muted-foreground">
                  A conferência da entrega acontece lá (item a item, com NF) — item de produto estocável entrou no estoque CD sozinho;
                  perecível é entrega direta às escolas (o consumo é digitado no lançamento delas)
                  {syncReport.recebimentos.semCasamento > 0 && <> · {syncReport.recebimentos.semCasamento} {syncReport.recebimentos.semCasamento === 1 ? "item fora do catálogo local (sem entrada — aparece no Estoque CD)" : "itens fora do catálogo local (sem entrada — aparecem no Estoque CD)"}</>}.
                </div>
              </div>
            )}
            {(syncReport?.emTransito?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">A caminho — {syncReport!.emTransito!.length} {syncReport!.emTransito!.length === 1 ? "item" : "itens"} ainda não recebidos</div>
                <div className="text-muted-foreground leading-relaxed max-h-24 overflow-y-auto thin-scroll">
                  {syncReport!.emTransito!.slice(0, 30).map((t) =>
                    `${t.produto} — ${t.fornecedor} (faltam ${t.pendente.toLocaleString("pt-BR")}, entrega ${t.entrega}${t.semana ? `, ${t.semana}` : ""})`,
                  ).join(" · ")}
                  {syncReport!.emTransito!.length > 30 && " …"}
                </div>
                <div className="text-muted-foreground">Pedidos ainda pendentes no contratos — a lista completa fica na tela Estoque CD.</div>
              </div>
            )}
            {(syncReport?.fornecedoresCriados?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Fornecedores criados ({syncReport!.fornecedoresCriados.length})</div>
                <div className="text-muted-foreground">{syncReport!.fornecedoresCriados.join(" · ")}</div>
              </div>
            )}
            {/* v0.20.1 — resíduo de sincronização que falhou no meio (v0.20 criava
                fornecedores fora da transação); a limpeza acontece sozinha */}
            {(syncReport?.fornecedoresRemovidos?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Fornecedores duplicados removidos ({syncReport!.fornecedoresRemovidos!.length})</div>
                <div className="text-muted-foreground leading-relaxed">{syncReport!.fornecedoresRemovidos!.join(" · ")}</div>
                <div className="text-muted-foreground">
                  Eram cópias sem pedido e sem item licitado, criadas pela tentativa de sincronizar que falhou — o fornecedor original foi usado no lugar.
                </div>
              </div>
            )}
            {/* v0.20.1 — mesmo produto × mesmo fornecedor em 2+ contratos: SOMA */}
            {(syncReport?.agregados?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Somados de 2+ contratos do mesmo fornecedor ({syncReport!.agregados!.length})</div>
                <div className="text-muted-foreground leading-relaxed">
                  {syncReport!.agregados!.slice(0, 40).map((x) => `${x.produto} — ${x.fornecedor} (contratos ${x.contratos.join(", ")}: saldo ${x.saldo.toLocaleString("pt-BR")})`).join(" · ")}
                  {syncReport!.agregados!.length > 40 && " …"}
                </div>
                <div className="text-muted-foreground">
                  O saldo em unidade e em R$ destes itens é a SOMA dos contratos do fornecedor — igual ao que o lançamento usa.
                </div>
              </div>
            )}
            {/* v0.22 — o seguro do nome livre aplicado aos itens antigos */}
            {(syncReport?.licitPreenchidos ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">
                  Nome da licitação gravado em {syncReport!.licitPreenchidos} {syncReport!.licitPreenchidos === 1 ? "item antigo" : "itens antigos"}
                </div>
                <div className="text-muted-foreground">
                  Estes itens casaram pelo nome do produto e agora também têm o nome da licitação gravado — renomear esses
                  produtos pelo lápis fica seguro, a sincronização continua encontrando (não nasce cópia).
                </div>
              </div>
            )}
            {/* v0.21 — o catálogo vem do contratos: produtos que só existiam
                lá nascem sozinhos, com o nome EXATO da licitação (é ele que
                casa) — o nome bonito é ajuste depois, pelo lápis */}
            {(syncReport?.produtosCriados?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Produtos criados automaticamente ({syncReport!.produtosCriados!.length})</div>
                <div className="text-muted-foreground leading-relaxed">
                  {syncReport!.produtosCriados!.slice(0, 60).map((x) => `${x.name} — ${x.fornecedores.join(", ")} (saldo ${x.saldo.toLocaleString("pt-BR")} ${x.unit})`).join(" · ")}
                  {syncReport!.produtosCriados!.length > 60 && " …"}
                </div>
                <div className="text-muted-foreground">
                  Nasceram com o nome exato da licitação, na categoria IMPORTADOS DO CONTRATOS (aparece no fim da grade). Para o nome bonito:
                  edite o produto pelo lápis e renomeie à vontade — o nome da licitação fica gravado no item do fornecedor e a sincronização
                  continua encontrando. Aproveite para ajustar categoria e ordem.
                </div>
              </div>
            )}
            {(syncReport?.semSaldoNoContratos?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Aqui, mas sem empenho ativo no contratos ({syncReport!.semSaldoNoContratos.length})</div>
                <div className="text-muted-foreground leading-relaxed">
                  {syncReport!.semSaldoNoContratos.slice(0, 40).join(" · ")}
                  {syncReport!.semSaldoNoContratos.length > 40 && " …"}
                </div>
                <div className="text-muted-foreground">
                  O saldo destes NÃO mudou nesta sincronização — pode ser saldo antigo da planilha, contrato encerrado ou empenho ainda não lançado lá.
                  Se lá for o mesmo produto com outro nome: preencha o campo "Nome na licitação" do item (lápis na lista do fornecedor) e a próxima sincronização passa a casar.
                  Se o produto já tiver nascido aqui como importado (categoria IMPORTADOS DO CONTRATOS), o caminho mais simples é desativar o antigo pela lixeira
                  e renomear o importado com o nome bonito — nome de inativo não bloqueia, e a sincronização segue encontrando o importado. Zere ou inative pelo lápis se não servir.
                </div>
              </div>
            )}
            {(syncReport?.itensForaDoContrato?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Desativados nesta sincronização — o contratos não tem mais este par ({syncReport!.itensForaDoContrato!.length})</div>
                <div className="text-muted-foreground leading-relaxed">
                  {syncReport!.itensForaDoContrato!.slice(0, 40).join(" · ")}
                  {syncReport!.itensForaDoContrato!.length > 40 && " …"}
                </div>
                <div className="text-muted-foreground">
                  Item que veio do contratos e saiu de lá (contrato vencido ou excluído, fornecedor fora do item), ou item de planilha antiga de um produto que hoje vem do contratos com outros fornecedores.
                  Nada é apagado: o item só sai da grade e volta sozinho quando o par reaparecer no contratos. Se o item ainda vale, confira lá o contrato e o empenho dele.
                </div>
              </div>
            )}
            {(syncReport?.itensReativados?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Reativados — o par voltou ao contratos ({syncReport!.itensReativados!.length})</div>
                <div className="text-muted-foreground leading-relaxed">{syncReport!.itensReativados!.slice(0, 40).join(" · ")}</div>
              </div>
            )}
            {(syncReport?.contratosVencidos?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Contratos vencidos — saldo não contado ({syncReport!.contratosVencidos!.length})</div>
                <div className="text-muted-foreground leading-relaxed">
                  {syncReport!.contratosVencidos!.slice(0, 40).map((c) => `${c.numero} — ${c.fornecedor} (até ${c.fim})`).join(" · ")}
                </div>
                <div className="text-muted-foreground">
                  O contratos recusa pedido em contrato vencido, então o saldo dele deixou de entrar aqui. Prorrogado lá, volta a valer na próxima sincronização.
                </div>
              </div>
            )}
            {(syncReport?.contratosPorFornecedor?.length ?? 0) > 0 && (
              <div className="text-xs space-y-1">
                <div className="font-semibold">Nº do contrato atualizado nos fornecedores ({syncReport!.contratosPorFornecedor!.length})</div>
                <div className="mt-1 space-y-0.5 text-muted-foreground max-h-40 overflow-y-auto thin-scroll">
                  {syncReport!.contratosPorFornecedor!.map((c) => (
                    <div key={c.fornecedor}>{c.fornecedor}: {c.anterior ?? "—"} → {c.contratos}</div>
                  ))}
                </div>
                <div className="text-muted-foreground">
                  Vem do contratos a cada sincronização — todos os contratos não vencidos do fornecedor.
                </div>
              </div>
            )}
            {(syncReport?.preco1SemRestaurado?.length ?? 0) > 0 && (
              <details className="text-xs" open>
                <summary className="font-semibold cursor-pointer">Preço 1º sem recuperado do produto ({syncReport!.preco1SemRestaurado!.length})</summary>
                <div className="mt-1 space-y-0.5 text-muted-foreground max-h-40 overflow-y-auto thin-scroll">
                  {syncReport!.preco1SemRestaurado!.map((x) => (
                    <div key={x} className="tabular-nums">{x}</div>
                  ))}
                </div>
                <div className="text-muted-foreground">
                  A sincronização antiga tinha gravado o preço do contrato por cima do 1º sem destes itens (1º sem = 2º sem).
                  O item recebeu de volta o 1º sem do produto, que veio da planilha; o 2º sem continua sendo o preço do contrato.
                </div>
              </details>
            )}
            {(syncReport?.mudancas?.length ?? 0) > 0 && (
              <details className="text-xs">
                <summary className="font-semibold cursor-pointer">Mudanças de saldo ({syncReport!.mudancas.length}{syncReport!.mudancas.length >= 200 ? "+" : ""})</summary>
                <div className="mt-1 space-y-0.5 text-muted-foreground max-h-40 overflow-y-auto thin-scroll">
                  {syncReport!.mudancas.map((m) => (
                    <div key={`${m.product}|${m.fornecedor}`} className="tabular-nums">
                      {m.product} — {m.fornecedor}: {m.de.toLocaleString("pt-BR")} → {m.para.toLocaleString("pt-BR")}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
          <DialogFooter>
            <Button onClick={() => setSyncReport(null)}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editLicit} onOpenChange={(o) => !o && setEditLicit(null)}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Item licitado — {editLicit?.product}</DialogTitle>
            <DialogDescription>{editLicit?.supplier} · ajuste fino da capacidade; o saldo trava a distribuição.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            {/* v0.49 — os 4 campos numéricos vivem como STRING bruta (mesmo
                padrão da grade desde a v0.45): type="number" com vírgula
                devolvia value="" e Number("") gravava 0 — digitou "12,5" e o
                SALDO zerava (trava dura da distribuição) sem aviso nenhum */}
            <div className="space-y-1.5"><Label>Saldo licitado</Label><Input type="text" inputMode="decimal" className="qty-input" value={String(form.balance ?? "")} onChange={(e) => setForm((f) => ({ ...f, balance: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Capacidade semanal</Label><Input type="text" inputMode="decimal" className="qty-input" value={String(form.capacity ?? "")} onChange={(e) => setForm((f) => ({ ...f, capacity: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Preço 1º sem</Label><Input type="text" inputMode="decimal" className="qty-input" value={String(form.price ?? "")} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Preço 2º sem</Label><Input type="text" inputMode="decimal" className="qty-input" value={String(form.price2 ?? "")} onChange={(e) => setForm((f) => ({ ...f, price2: e.target.value }))} /></div>
            <div className="col-span-2 space-y-1.5"><Label>Nome na licitação</Label><Input value={String(form.licitName ?? "")} onChange={(e) => setForm((f) => ({ ...f, licitName: e.target.value }))} />
              <p className="text-[11px] text-muted-foreground">É o nome do item LÁ no sistema de contratos — o elo que casa a sincronização. A sincronização preenche sozinha nos itens que vêm de lá; preencha à mão só em item antigo que não está casando (digite o nome exatamente como está lá). Não confunda com o nome do produto, que é livre.</p></div>
            <div className="col-span-2 flex items-center gap-2">
              <Switch id="la" checked={Boolean(form.active)} onCheckedChange={(v) => setForm((f) => ({ ...f, active: v }))} />
              <Label htmlFor="la">Ativo na licitação</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditLicit(null)}>Cancelar</Button>
            <Button onClick={saveLicit}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v0.61 (D16) — confirmação de zerar saldo no padrão do sistema (antes:
          window.confirm nativo, o único do sistema). O "Cancelar" volta para o
          diálogo do item sem gravar; confirmar grava o diff guardado. */}
      <AlertDialog open={!!zerarPendente} onOpenChange={(o) => !o && setZerarPendente(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Zerar o saldo de "{editLicit?.product}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Ele sai da distribuição desta semana em diante até o saldo ser reposto.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(e) => { e.preventDefault(); confirmarZerar(); }}
            >
              Zerar saldo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-[min(24rem,calc(100%-2rem))]">
          <DialogHeader><DialogTitle>Novo fornecedor</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Nome</Label><Input value={newSup.name} onChange={(e) => setNewSup((s) => ({ ...s, name: e.target.value }))} /></div>
            <div className="space-y-1.5">
              <Label>Contrato nº</Label>
              <Input value={newSup.contractNumber} placeholder="ex.: 123/2025" onChange={(e) => setNewSup((s) => ({ ...s, contractNumber: e.target.value }))} />
            </div>
            <div className="flex items-center gap-2">
              <Switch id="af" checked={newSup.isAF} onCheckedChange={(v) => setNewSup((s) => ({ ...s, isAF: v }))} />
              <Label htmlFor="af">Agricultura Familiar</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>Cancelar</Button>
            <Button onClick={create}>Criar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editSup} onOpenChange={(o) => !o && setEditSup(null)}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Editar fornecedor</DialogTitle>
            <DialogDescription>Nome, CNPJ, e-mail e telefone saem nos pedidos e no contato com a assessoria.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1.5"><Label>Nome</Label><Input value={supForm.name} onChange={(e) => setSupForm((f) => ({ ...f, name: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>CNPJ</Label><Input value={supForm.cnpj} onChange={(e) => setSupForm((f) => ({ ...f, cnpj: e.target.value }))} placeholder="00.000.000/0000-00" /></div>
            <div className="space-y-1.5"><Label>Telefone</Label><Input value={supForm.phone} onChange={(e) => setSupForm((f) => ({ ...f, phone: e.target.value }))} placeholder="(65) 99999-0000" /></div>
            <div className="col-span-2 space-y-1.5"><Label>E-mail</Label><Input type="email" value={supForm.email} onChange={(e) => setSupForm((f) => ({ ...f, email: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Contrato nº</Label><Input value={supForm.contractNumber} onChange={(e) => setSupForm((f) => ({ ...f, contractNumber: e.target.value }))} placeholder="ex.: 123/2025" /></div>
            <div className="flex items-center gap-2 pt-6">
              <Switch id="sup-af" checked={supForm.isAF} onCheckedChange={(v) => setSupForm((f) => ({ ...f, isAF: v }))} />
              <Label htmlFor="sup-af">Agricultura Familiar</Label>
            </div>
            <div className="col-span-2 flex items-center gap-2">
              <Switch id="sup-active" checked={supForm.active} onCheckedChange={(v) => setSupForm((f) => ({ ...f, active: v }))} />
              <div>
                <Label htmlFor="sup-active">Fornecedor ativo</Label>
                <p className="text-[11px] text-muted-foreground">Ao reativar, os itens licitados continuam inativos — religue um a um na lista abaixo.</p>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditSup(null)}>Cancelar</Button>
            <Button onClick={saveSup}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v0.16 — excluir/inativar fornecedor: mesmo princípio de escolas e
          produtos — com histórico NÃO se apaga, se inativa */}
      <AlertDialog open={!!delSup} onOpenChange={(o) => !o && setDelSup(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {delSup ? (delSup.usage.total > 0 ? `Inativar ${delSup.name}?` : `Excluir ${delSup.name}?`) : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {delSup && delSup.usage.total > 0 ? (
                <>
                  Este fornecedor tem histórico ({delSup.usage.licits} itens licitados, {delSup.usage.orders} pedidos,
                  {" "}{delSup.usage.fits} encaixes) — apagar quebraria os pedidos antigos e a memória do sistema.
                  Ele será <b>inativado</b>: os itens licitados dele também ficam inativos e saem da distribuição e
                  da grade de lançamento. Para voltar a receber pedido, reative o fornecedor e religue os itens um a um.
                </>
              ) : (
                <>
                  Sem itens licitados, pedidos ou encaixes — este fornecedor pode ser <b>excluído de vez</b>.
                  Esta ação não pode ser desfeita.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={cn(delSup && delSup.usage.total === 0 && "bg-destructive text-white hover:bg-destructive/90")}
              onClick={(e) => { e.preventDefault(); delSupplier(); }}
            >
              {delSup && delSup.usage.total > 0 ? "Inativar fornecedor" : "Excluir fornecedor"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ─── USUÁRIOS ────────────────────────────────────────────────────────────────
// v0.6.15 — a conta nasce só com nome, e-mail e papel. O Adm não digita senha:
// a pessoa entra uma vez só com o e-mail e cadastra a senha na tela que abre
// (convite de 7 dias). "Redefinir acesso" refaz esse caminho para quem esqueceu.
const prazoConvite = (iso: string | null): string => (iso ? fmtBR(iso) : "—");
function UsuariosTab() {
  const me = useApp((s) => s.me);
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [assignments, setAssignments] = useState<{ userId: string; schoolId: string; school: string }[]>([]);
  const [schools, setSchools] = useState<{ id: string; name: string }[]>([]);
  const [assignOf, setAssignOf] = useState<UserRow | null>(null);
  const [assignSel, setAssignSel] = useState<Set<string>>(new Set());
  const [newOpen, setNewOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", role: "NUTRI" });
  const [editOf, setEditOf] = useState<UserRow | null>(null);
  const [editForm, setEditForm] = useState({ name: "", email: "", role: "NUTRI" });
  const [delOf, setDelOf] = useState<UserRow | null>(null);
  const [resetOf, setResetOf] = useState<UserRow | null>(null);
  const [q, setQ] = useState("");

  const load = async () => {
    try {
      const u = await api<{ users: UserRow[] }>("/api/users");
      setUsers(u.users);
      const a = await api<{ assignments: { userId: string; schoolId: string; school: string }[]; schools: { id: string; name: string }[] }>("/api/assignments");
      setAssignments(a.assignments);
      setSchools(a.schools);
    } catch (e) { toast.error((e as Error).message); }
  };
  useEffect(() => { Promise.resolve().then(load); }, []);

  const create = async () => {
    try {
      await api("/api/users", { method: "POST", body: JSON.stringify(form) });
      toast.success(`Conta criada — ${form.name.trim()} entra só com o e-mail e cadastra a senha no primeiro acesso`);
      setNewOpen(false);
      setForm({ name: "", email: "", role: "NUTRI" });
      load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const patch = async (id: string, data: Record<string, unknown>) => {
    try {
      await api("/api/users", { method: "PATCH", body: JSON.stringify({ id, ...data }) });
      load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const openEdit = (u: UserRow) => {
    setEditOf(u);
    setEditForm({ name: u.name, email: u.email, role: u.role });
  };
  const saveEdit = async () => {
    if (!editOf) return;
    const body: Record<string, unknown> = { id: editOf.id, name: editForm.name, email: editForm.email, role: editForm.role };
    try {
      await api("/api/users", { method: "PATCH", body: JSON.stringify(body) });
      toast.success("Conta atualizada");
      setEditOf(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const renovarConvite = async (u: UserRow) => {
    try {
      const r = await api<{ conviteExpiraEm: string }>("/api/users", {
        method: "PATCH", body: JSON.stringify({ id: u.id, renovarConvite: true }),
      });
      toast.success(`Convite renovado — ${u.name} entra só com o e-mail até ${fmtBR(r.conviteExpiraEm)}`);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const redefinir = async () => {
    if (!resetOf) return;
    try {
      await api("/api/users", { method: "PATCH", body: JSON.stringify({ id: resetOf.id, redefinirAcesso: true }) });
      toast.success(`Acesso redefinido — ${resetOf.name} entra só com o e-mail e cadastra uma nova senha`);
      setResetOf(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const del = async () => {
    if (!delOf) return;
    try {
      await api("/api/users", { method: "DELETE", body: JSON.stringify({ id: delOf.id }) });
      toast.success(`Conta de ${delOf.name} excluída`);
      setDelOf(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const saveAssign = async () => {
    if (!assignOf) return;
    try {
      await api("/api/assignments", { method: "POST", body: JSON.stringify({ userId: assignOf.id, schoolIds: [...assignSel] }) });
      toast.success("Atribuição salva (organizacional — não trava)");
      setAssignOf(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  if (!users) return <Loading />;
  const term = normalizeSearch(q.trim());
  const shown = term ? users.filter((u) => normalizeSearch(u.name).includes(term) || normalizeSearch(u.email).includes(term)) : users;
  return (
    <>
      <div className="flex items-center gap-2 flex-wrap">
        <Button size="sm" onClick={() => setNewOpen(true)}><Plus className="w-3.5 h-3.5" /> Nova conta</Button>
        <div className="relative flex-1 max-w-xs min-w-44">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome ou email…" className="pl-8 h-9" />
        </div>
        <span className="text-xs text-muted-foreground self-center">atribuição é organizacional: “minhas escolas” aparecem primeiro, sem travar ninguém</span>
      </div>
      <Card><CardContent className="p-0">
        <div className="divide-y text-sm">
          {shown.map((u) => {
            const mine = assignments.filter((a) => a.userId === u.id);
            const self = me?.id === u.id;
            // v0.6.15 — convite de primeiro acesso que passou do prazo
            const conviteVencido = u.senhaPendente && !(u.conviteExpiraEm && new Date(u.conviteExpiraEm).getTime() > Date.now());
            return (
              <div key={u.id} className={cn("flex items-center gap-3 px-4 py-2.5", !u.active && "opacity-50")}>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    {u.name} <span className="text-xs text-muted-foreground font-normal">{u.email}</span>
                    {self && <Badge variant="outline" className="ml-2 h-4 text-[10px]">você</Badge>}
                    {u.senhaPendente && (
                      <Badge
                        variant="outline"
                        title={conviteVencido
                          ? `O convite para o primeiro acesso expirou em ${prazoConvite(u.conviteExpiraEm)}`
                          : `Convite para o primeiro acesso válido até ${prazoConvite(u.conviteExpiraEm)}`}
                        className={cn(
                          "ml-2 h-5 text-[11px] font-medium gap-1",
                          conviteVencido
                            ? "border-destructive/35 text-destructive"
                            : "border-amber-500/40 text-amber-700 dark:text-amber-400",
                        )}
                      >
                        {conviteVencido ? "Convite expirado" : "Aguardando primeiro acesso"}
                      </Badge>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {u.role === "ADMIN" ? "adm" : u.role === "ESTOQUE" ? "estoquista" : "nutrição"} ·{" "}
                    {mine.length > 0 ? `${mine.length} escolas (${mine.slice(0, 3).map((m) => m.school).join(", ")}${mine.length > 3 ? "…" : ""})` : "sem escolas atribuídas"}
                  </div>
                </div>
                {(u.role === "NUTRI" || u.role === "ADMIN") && (
                  <Button size="sm" variant="outline" onClick={() => { setAssignOf(u); setAssignSel(new Set(mine.map((m) => m.schoolId))); }}>
                    Escolas
                  </Button>
                )}
                <Switch
                  checked={u.active}
                  aria-label={`${u.active ? "Desativar" : "Ativar"} conta de ${u.name}`}
                  title={u.active ? "Conta ativa — clique para desativar" : "Conta inativa — clique para ativar"}
                  onCheckedChange={(v) => patch(u.id, { active: v })}
                />
                {u.senhaPendente ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-8 p-0"
                    disabled={self}
                    onClick={() => renovarConvite(u)}
                    title={conviteVencido ? "Renovar convite (expirou)" : "Renovar convite de primeiro acesso"}
                    aria-label={`Renovar convite de ${u.name}`}
                  >
                    <MailCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-8 p-0"
                    disabled={self}
                    onClick={() => setResetOf(u)}
                    title={self ? "O próprio acesso não pode ser redefinido daqui" : "Redefinir acesso (esqueceu a senha)"}
                    aria-label={`Redefinir acesso de ${u.name}`}
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => openEdit(u)} title="Editar nome, email e papel" aria-label={`Editar ${u.name}`}><Pencil className="w-3.5 h-3.5" /></Button>
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0" disabled={self} onClick={() => setDelOf(u)} title={self ? "Não é possível excluir a própria conta" : "Excluir conta"} aria-label={`Excluir ${u.name}`}><Trash2 className="w-3.5 h-3.5 text-destructive" /></Button>
              </div>
            );
          })}
          {shown.length === 0 && <div className="p-6 text-center text-muted-foreground text-sm">nenhum usuário encontrado</div>}
        </div>
      </CardContent></Card>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-[min(24rem,calc(100%-2rem))]">
          <DialogHeader><DialogTitle>Nova conta</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Nome</Label><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></div>
            <div className="space-y-1.5">
              <Label>Papel</Label>
              <Select value={form.role} onValueChange={(v) => setForm((f) => ({ ...f, role: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ADMIN">Adm</SelectItem>
                  <SelectItem value="NUTRI">Nutricionista</SelectItem>
                  <SelectItem value="ESTOQUE">Estoquista</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="rounded-xl border border-border/80 bg-muted/25 px-3.5 py-2.5 text-xs text-muted-foreground leading-relaxed flex items-start gap-2.5">
              <MailCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <span>
                A conta nasce sem senha: a pessoa entra uma vez só com o email e cadastra a senha na tela
                que abrir. O convite vale {CONVITE_DIAS} dias — dá para renovar na lista abaixo.
              </span>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>Cancelar</Button>
            <Button onClick={create}>Criar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!assignOf} onOpenChange={(o) => !o && setAssignOf(null)}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))] max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Escolas de {assignOf?.name}</DialogTitle>
            <DialogDescription>Organizacional — a pessoa pode lançar em qualquer escola; estas aparecem primeiro.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-1.5">
            {schools.map((s) => (
              <label key={s.id} className="flex items-center gap-2 rounded-lg border px-3 h-9 text-sm cursor-pointer hover:bg-accent/50">
                <Checkbox
                  checked={assignSel.has(s.id)}
                  onCheckedChange={(v) => setAssignSel((prev) => {
                    const n = new Set(prev);
                    if (v) n.add(s.id); else n.delete(s.id);
                    return n;
                  })}
                />
                {s.name}
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignOf(null)}>Cancelar</Button>
            <Button onClick={saveAssign}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editOf} onOpenChange={(o) => !o && setEditOf(null)}>
        <DialogContent className="sm:max-w-[min(24rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Editar conta</DialogTitle>
            <DialogDescription>{editOf?.email}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Nome</Label><Input value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={editForm.email} onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))} /></div>
            <div className="space-y-1.5">
              <Label>Papel</Label>
              <Select value={editForm.role} onValueChange={(v) => setEditForm((f) => ({ ...f, role: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ADMIN">Adm</SelectItem>
                  <SelectItem value="NUTRI">Nutricionista</SelectItem>
                  <SelectItem value="ESTOQUE">Estoquista</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {/* v0.6.15 — acesso: a senha é sempre da própria pessoa (cadastrada
                no primeiro acesso). Aqui só se acompanha o convite ou se refaz o
                acesso de quem esqueceu a senha. */}
            {editOf && (
              <div className="rounded-xl border border-border/80 bg-muted/25 p-3 space-y-2">
                <div className="text-xs leading-relaxed text-muted-foreground">
                  {editOf.senhaPendente
                    ? `Aguardando o primeiro acesso — o convite para entrar só com o email vai até ${prazoConvite(editOf.conviteExpiraEm)}.`
                    : me?.id === editOf.id
                      ? "Você está usando esta conta: o próprio acesso não pode ser redefinido daqui."
                      : "Esqueceu a senha? Redefina o acesso: a pessoa entra de novo só com o email e cadastra outra senha."}
                </div>
                {editOf.senhaPendente ? (
                  <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => { const u = editOf; setEditOf(null); void renovarConvite(u); }}>
                    <MailCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    Renovar convite
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={me?.id === editOf.id} onClick={() => { const u = editOf; setEditOf(null); setResetOf(u); }}>
                    <KeyRound className="w-3.5 h-3.5" />
                    Redefinir acesso
                  </Button>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOf(null)}>Cancelar</Button>
            <Button onClick={saveEdit}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!resetOf} onOpenChange={(o) => !o && setResetOf(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Redefinir o acesso de {resetOf?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              A senha atual deixa de valer e as sessões abertas desta conta são encerradas na hora.
              A pessoa entra de novo só com o email e cadastra uma nova senha — o convite vale {CONVITE_DIAS} dias.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void redefinir(); }}>
              Redefinir acesso
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!delOf} onOpenChange={(o) => !o && setDelOf(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir a conta de {delOf?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              O login para de funcionar na hora e as escolas atribuídas a esta pessoa são liberadas.
              O histórico da auditoria é preservado. Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(e) => { e.preventDefault(); del(); }}
            >
              Excluir conta
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ─── CALENDÁRIO ──────────────────────────────────────────────────────────────
function CalendarioTab() {
  const activeWeekId = useApp((s) => s.activeWeekId);
  const setWeek = useApp((s) => s.setWeek);
  // v0.51 — o badge de status do seletor de semana (topbar) vivia velho
  // depois de reabrir aqui: o reopen só recarregava a lista LOCAL do
  // calendário. O bumpWeeks dispara o mesmo reload do shell.
  const bumpWeeks = useApp((s) => s.bumpWeeks);
  const [year, setYear] = useState(new Date().getFullYear());
  const [weeks, setWeeks] = useState<WeekRow[] | null>(null);
  // v0.44 — anos dos botões vêm do banco (o que existe + o próximo), não
  // mais de uma lista fixa [2026, 2027, 2028] no código
  const [years, setYears] = useState<number[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [reopenOf, setReopenOf] = useState<WeekRow | null>(null);
  const [reason, setReason] = useState("");
  const [prepareYear, setPrepareYear] = useState(false);
  const [shiftFollowing, setShiftFollowing] = useState(false);

  const load = (y: number) => {
    api<{ weeks: WeekRow[]; years?: number[] }>(`/api/weeks?year=${y}`)
      .then((r) => {
        setWeeks(r.weeks);
        if (r.years && r.years.length > 0) setYears(r.years);
      })
      .catch((e) => toast.error(e.message));
  };
  useEffect(() => { load(year); }, [year]);

  const saveDates = async () => {
    if (!editId) return;
    try {
      const body: Record<string, unknown> = { id: editId, shiftFollowing };
      // v0.44 — datas "puras" viajam SEM hora (yyyy-mm-dd): o servidor grava
      // à meia-noite UTC (a convenção das datas do sistema, ver calendar.ts).
      // Antes o cliente mandava T12:00:00/T08:00:00… sem Z — o servidor
      // interpretava na hora LOCAL dele e a data nascia deslocada em
      // qualquer fuso que não fosse o da Vercel.
      if (form.startDate) body.startDate = form.startDate;
      // v0.19 — 15h de Cuiabá = 19:00 UTC (horário único do fechamento;
      // o Z é intencional: independe do fuso do servidor)
      if (form.closeDue) body.closeDue = `${form.closeDue}T19:00:00Z`;
      if (form.dispatchFrom) body.dispatchFrom = form.dispatchFrom;
      if (form.dispatchTo) body.dispatchTo = form.dispatchTo;
      if (form.deliveryDate) body.deliveryDate = form.deliveryDate;
      if (form.note !== undefined) body.note = form.note || null;
      const r = await api<{ moved: number; deltaDays: number }>("/api/weeks", { method: "PATCH", body: JSON.stringify(body) });
      toast.success(
        r.moved > 0
          ? `Datas atualizadas — ${r.moved} semanas seguintes deslocadas em ${Math.abs(r.deltaDays)} dia${Math.abs(r.deltaDays) === 1 ? "" : "s"}`
          : "Datas atualizadas — o rótulo segue a data"
      );
      setEditId(null);
      setShiftFollowing(false);
      load(year);
    } catch (e) { toast.error((e as Error).message); }
  };

  const reopen = async () => {
    if (!reopenOf) return;
    if (reason.trim().length < 3) return toast.error("Descreva o motivo (obrigatório)");
    try {
      await api("/api/weeks", { method: "POST", body: JSON.stringify({ action: "reopen", weekId: reopenOf.id, reason: reason.trim() }) });
      toast.success("Semana reaberta — reservas devolvidas ao estoque");
      setReopenOf(null);
      setReason("");
      load(year);
      bumpWeeks(); // v0.51 — topbar/seletor de semana acompanham o novo status
    } catch (e) { toast.error((e as Error).message); }
  };

  // v0.61 (D6) — o alvo deixou de ser "selecionado + 1": é o 1º ano a partir
  // do selecionado que ainda NÃO existe (o selecionado conta — em janeiro,
  // com o ano novo ainda não preparado, o botão oferece o próprio ano
  // corrente). Sem alvo (selecionado e o seguinte já existem) o botão some.
  const existe = (y: number) => (years.length > 0 ? years : [year]).includes(y);
  const alvoPreparar = !existe(year) ? year : !existe(year + 1) ? year + 1 : null;

  const prepare = async () => {
    if (alvoPreparar === null) return;
    try {
      const r = await api<{ semanas: number }>("/api/weeks", { method: "POST", body: JSON.stringify({ action: "prepareYear", value: alvoPreparar }) });
      toast.success(`Ano ${alvoPreparar} preparado — ${r.semanas} semanas (fev–dez)`);
      setPrepareYear(false);
      setYear(alvoPreparar);
    } catch (e) {
      // v0.61 (D6) — 409 = o alvo já existe (preparado por outro, ou no meio
      // do caminho): a janela fecha e a lista recarrega para o botão
      // recalcular — antes ela ficava aberta para sempre.
      if ((e as Error & { status?: number }).status === 409) {
        setPrepareYear(false);
        load(year);
      }
      toast.error((e as Error).message);
    }
  };

  if (!weeks) return <Loading />;
  // v0.44 — semestre pela regra ÚNICA do calendar.ts (fev–jul = 1º, ago–jan
  // = 2º). A regra local "mês ≤ 7" divergia do servidor em JANEIRO (aqui era
  // 1º semestre, lá 2º — a semana sumia da lista certa).
  const bySemester = [1, 2].map((sem) => ({ sem, list: weeks.filter((w) => semesterOf(dateOnly(w.startDate).getMonth() + 1) === sem) }));

  return (
    <>
      <div className="flex flex-wrap gap-2 items-center">
        {(years.length > 0 ? years : [year]).map((y) => (
          <Button key={y} size="sm" variant={y === year ? "default" : "outline"} onClick={() => setYear(y)}>{y}</Button>
        ))}
        {alvoPreparar !== null && (
          <Button size="sm" variant="outline" onClick={() => setPrepareYear(true)}>
            <CalendarPlus className="w-3.5 h-3.5" /> Preparar {alvoPreparar}
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          arraste as datas por feriado/recesso — o rótulo “Semana 27/10” acompanha a data de início
        </span>
      </div>

      {bySemester.map(({ sem, list }) => (
        <Card key={sem}>
          <CardContent className="p-0">
            <div className="px-4 py-2 border-b font-semibold text-sm">{sem}º semestre — {list.length} semanas</div>
            <div className="divide-y text-sm max-h-[58vh] overflow-y-auto thin-scroll">
              {list.map((w) => (
                <div key={w.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2", w.id === activeWeekId && "bg-primary/5")}>
                  <button
                    className="font-bold tracking-tight hover:text-primary text-left min-w-28"
                    onClick={() => setWeek(w.id, w.label, new Date(w.startDate).getUTCFullYear())}
                    title="Tornar semana ativa"
                  >
                    {w.label} →
                  </button>
                  <span className="text-xs text-muted-foreground">
                    fecha <b className="text-foreground">{fmtDate(w.closeDue)} 15h</b> · vans {fmtDate(w.dispatchFrom)} e {fmtDate(w.dispatchTo)} · entrega {fmtDate(w.deliveryDate)}
                  </span>
                  {w.status !== "ABERTA" && (
                    <Badge variant="secondary" className="text-[10px]">{w.status === "FECHADA" ? "fechada" : "enviada"}</Badge>
                  )}
                  {w.note && <span className="text-xs text-amber-700 dark:text-amber-400">{w.note}</span>}
                  <div className="ml-auto flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 w-8 p-0"
                      title="Editar datas e observação da semana"
                      aria-label={`Editar ${w.label}`}
                      onClick={() => { setEditId(w.id); setShiftFollowing(false); setForm({ startDate: toInputDate(w.startDate), closeDue: toInputDate(w.closeDue), dispatchFrom: toInputDate(w.dispatchFrom), dispatchTo: toInputDate(w.dispatchTo), deliveryDate: toInputDate(w.deliveryDate), note: w.note ?? "" }); }}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    {w.status !== "ABERTA" && (
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => setReopenOf(w)} title="Reabrir com motivo" aria-label={`Reabrir ${w.label}`}>
                        <RotateCcw className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
              {list.length === 0 && <div className="p-6 text-center text-sm text-muted-foreground">sem semanas</div>}
            </div>
          </CardContent>
        </Card>
      ))}

      <Dialog open={!!editId} onOpenChange={(o) => !o && setEditId(null)}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Ajustar datas (feriado / recesso)</DialogTitle>
            <DialogDescription>As datas seguem a data de início; o rótulo da semana muda junto.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Início (seg/ter)</Label><Input type="date" value={form.startDate ?? ""} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Fechamento · 15h</Label><Input type="date" value={form.closeDue ?? ""} onChange={(e) => setForm((f) => ({ ...f, closeDue: e.target.value }))} /><p className="text-[11px] text-muted-foreground -mt-0.5">prazo às 15h, horário de Cuiabá</p></div>
            <div className="space-y-1.5"><Label>Despacho de</Label><Input type="date" value={form.dispatchFrom ?? ""} onChange={(e) => setForm((f) => ({ ...f, dispatchFrom: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Despacho até</Label><Input type="date" value={form.dispatchTo ?? ""} onChange={(e) => setForm((f) => ({ ...f, dispatchTo: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Entrega fornecedores</Label><Input type="date" value={form.deliveryDate ?? ""} onChange={(e) => setForm((f) => ({ ...f, deliveryDate: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Nota</Label><Input value={form.note ?? ""} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="recesso, feriado…" /></div>
          </div>
          <div className="flex items-start gap-2 rounded-lg border bg-muted/30 px-3 py-2.5" data-cad="shift-following">
            <Checkbox
              id="shift-following"
              checked={shiftFollowing}
              onCheckedChange={(v) => setShiftFollowing(Boolean(v))}
              className="mt-0.5"
            />
            <label htmlFor="shift-following" className="text-sm cursor-pointer">
              Deslocar também as semanas seguintes deste ano
              <span className="block text-xs text-muted-foreground">
                No recesso, em vez de arrastar semana por semana: mude esta e todas as seguintes andam os mesmos dias.
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditId(null)}>Cancelar</Button>
            <Button onClick={saveDates}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!reopenOf} onOpenChange={(o) => !o && setReopenOf(null)}>
        <DialogContent className="sm:max-w-[min(24rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><RotateCcw className="w-4 h-4" /> Reabrir {reopenOf?.label}</DialogTitle>
            <DialogDescription>
              Devolve a reserva ao estoque. Só é possível antes do despacho físico — depois disso, use lançamento extra.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label>Motivo (vai para a auditoria)</Label>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: faltou lançar a escola X" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReopenOf(null)}>Cancelar</Button>
            <Button onClick={reopen}>Reabrir</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {alvoPreparar !== null && (
        <Dialog open={prepareYear} onOpenChange={setPrepareYear}>
          <DialogContent className="sm:max-w-[min(24rem,calc(100%-2rem))]">
            <DialogHeader>
              <DialogTitle>Preparar ano {alvoPreparar}?</DialogTitle>
              <DialogDescription>
                Gera o calendário completo (fev–dez) com o pipeline padrão. Execute em janeiro, fora de pico — nada roda sozinho no 1º de janeiro.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPrepareYear(false)}>Cancelar</Button>
              <Button onClick={prepare}><CalendarPlus className="w-4 h-4" /> Preparar</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

// ─── VÍNCULOS DE CONTRATO (v0.6.6) ───────────────────────────────────────────
// A dúvida do gestor: "como eu sei que a Abobrinha é o item do contrato se eu
// já renomeei e troquei a categoria?" e "o gás do meu estoque e o gás do
// contrato estão os dois ativos — qual vale?". Esta aba responde ao vivo com
// /api/vinculos: quem está casado (e com QUAL nome cru casa lá), quem não tem
// vínculo, e os pares que parecem o mesmo item. Correção é pelos cadastros
// existentes: DE_PARA aqui, MESCLAR aqui (v0.6.8 — fica um produto só com o
// vínculo), lixeira aqui, renomear na aba Produtos — e depois Sincronizar
// saldos.
//
// v0.6.8 — a régua do CD mudou: estocável COM vínculo é o estado normal (é
// pelo vínculo que a entrega sinalizada lá casa com o produto do CD); o que o
// CD não faz é carregar o saldo do contrato — a linha dele mostra o ESTOQUE
// FÍSICO. O "vínculo indevido" e o botão de desligar da v0.6.7 saíram.
interface VinculoLink {
  licitId: string; productId: string; productName: string; unit: string; category: string;
  isStockable: boolean; supplierId: string; supplierName: string; isAF: boolean;
  licitName: string | null; balance: number; balanceMoney: number | null;
  balanceTotal: number | null; price: number; emUso: boolean; foraSync: boolean;
  fisico: number | null; // v0.6.8 — estoque físico do CD (perecível: null)
}
interface VinculoSem {
  productId: string; productName: string; unit: string; category: string;
  isStockable: boolean; emUso: boolean; fisico: number | null;
}
interface VinculoMini {
  id: string; name: string; unit: string; category: string; isStockable: boolean; contrato: string | null;
}
interface VinculoPar { a: VinculoMini; b: VinculoMini; motivo: string }
interface VinculoIgnorado { n: string; nome: string; casaCom: string | null }
interface VinculosData {
  lastSync: { at: string; via: string; atualizados: number; itensCriados: number } | null;
  stats: {
    produtos: number; casados: number; deParaVazio: number; saldo0: number; foraSync: number;
    cdVinculados: number; // v0.6.8 — CD com vínculo (normal; saldo = físico)
    semVinculo: number; semVinculoPerecEmUso: number; duplicatas: number; duplicatasOk: number;
    ignorados: number;
  };
  links: VinculoLink[];
  semVinculo: VinculoSem[];
  duplicatas: VinculoPar[];
  duplicatasOk: VinculoPar[];
  ignorados: VinculoIgnorado[];
}

function VinculosTab() {
  const [data, setData] = useState<VinculosData | null>(null);
  const [busca, setBusca] = useState("");
  const [soPend, setSoPend] = useState(true); // pendências primeiro — o "tudo" é para conferir de vez
  const [mostroEstoc, setMostroEstoc] = useState(false); // estocável CD sem vínculo é normal — ruído por padrão
  const [syncing, setSyncing] = useState(false);
  const [dePara, setDePara] = useState<{ link: VinculoLink; value: string } | null>(null);
  const [lixeira, setLixeira] = useState<{ productId: string; productName: string } | null>(null);
  // v0.6.8 — mesclar gêmeos: manter = o que fica; remover = de onde vem o
  // vínculo. Sem `remover` (aberto pela lista "sem vínculo") o diálogo pede
  // para escolher qual produto vinculado entra; com ele, só confirma.
  const [mesclar, setMesclar] = useState<{ manter: VinculoMini; remover: VinculoMini | null; busca: string } | null>(null);
  const [mostraOk, setMostraOk] = useState(false); // pares confirmados ficam de fora por padrão

  const load = () => api<VinculosData>("/api/vinculos").then(setData).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, []);

  const runSync = async () => {
    setSyncing(true);
    try {
      const r = await api<{ atualizados: number; itensCriados: number; fornecedoresCriados?: string[] }>(
        "/api/sync-saldos", { method: "POST" });
      toast.success(`Saldos sincronizados — ${r.atualizados} atualizados, ${r.itensCriados} criados`);
      await load();
    } catch (e) { toast.error((e as Error).message); }
    finally { setSyncing(false); }
  };

  const salvarDePara = async () => {
    if (!dePara) return;
    try {
      const valor = dePara.value.trim();
      await api("/api/suppliers", {
        method: "PATCH",
        body: JSON.stringify({ id: dePara.link.supplierId, licit: { id: dePara.link.licitId, licitName: valor === "" ? null : valor } }),
      });
      toast.success(`Nome na licitação gravado — ${dePara.link.productName} casa agora pelo nome cru`);
      setDePara(null);
      await load();
    } catch (e) { toast.error((e as Error).message); }
  };

  const confirmarLixeira = async () => {
    if (!lixeira) return;
    try {
      // v0.6.8 — se o inativado tinha vínculo, o servidor também guarda os nomes
      // crus na lista de ignorados (a sync não o recria com o nome do contratos)
      const r = await api<{ ignorado?: boolean }>("/api/products", { method: "PATCH", body: JSON.stringify({ id: lixeira.productId, active: false }) });
      toast.success(
        `${lixeira.productName} inativado — sai do lançamento e do casamento (histórico intacto)`
        + (r.ignorado ? "; o nome dele não volta da sincronização (revertível abaixo, em Ignorados)" : ""),
      );
      setLixeira(null);
      await load();
    } catch (e) { toast.error((e as Error).message); }
  };

  // v0.6.7 — "está correto, não é duplicata": a opinião do gestor fica
  // gravada (Setting dupOk + auditoria) e o par sai da lista de revisão —
  // o caso "Coxa e sobrecoxa vs S/ osso" (dois itens de verdade)
  const confirmarPar = async (par: VinculoPar) => {
    try {
      await api("/api/vinculos", { method: "POST", body: JSON.stringify({ acao: "confirmarPar", a: par.a.id, b: par.b.id }) });
      toast.success(`Confirmado — ${par.a.name} e ${par.b.name} são itens diferentes`);
      await load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const reabrirPar = async (par: VinculoPar) => {
    try {
      await api("/api/vinculos", { method: "POST", body: JSON.stringify({ acao: "reabrirPar", a: par.a.id, b: par.b.id }) });
      toast.success("Reaberto — o par volta para a lista de revisão");
      await load();
    } catch (e) { toast.error((e as Error).message); }
  };
  // v0.6.8 — mesclar: o MANTER fica com o vínculo (cada item de fornecedor
  // leva o nome cru), o REMOVER sai. É a resolução do "Azeite de dendê
  // (200ml)" cadastrado à mão × "AZEITE DE DENDÊ EXTRAVIRGEM" do contratos
  const confirmarMesclar = async () => {
    if (!mesclar?.remover) return;
    const { manter, remover } = mesclar;
    try {
      const r = await api<{ itensMovidos: number; itensFundidos: number; excluido: boolean; nomesDescartados: string[] }>(
        "/api/vinculos", { method: "POST", body: JSON.stringify({ acao: "mesclar", a: manter.id, b: remover.id }) });
      toast.success(
        `Mesclado — ${manter.name} ficou com ${r.itensMovidos + r.itensFundidos} vínculo(s) de ${remover.name}`
        + (r.excluido ? ` (${remover.name} excluído)` : ` (${remover.name} inativado: tinha histórico)`),
      );
      setMesclar(null);
      await load();
    } catch (e) { toast.error((e as Error).message); }
  };
  // v0.6.8 — tira o nome da lista de ignorados: o item do contratos volta a
  // casar (e a nascer como produto, se não existir) na próxima sincronização
  const desIgnorar = async (ig: VinculoIgnorado) => {
    try {
      await api("/api/vinculos", { method: "POST", body: JSON.stringify({ acao: "desIgnorar", a: ig.n }) });
      toast.success(`“${ig.nome}” voltou — sincronize os saldos para o item casar de novo`);
      await load();
    } catch (e) { toast.error((e as Error).message); }
  };

  if (!data) return <Loading />;
  // pendência de vínculo (v0.6.8): casa pelo nome do produto (renomear
  // quebra), saldo zerado (só PERECÍVEL — o de CD é o físico, que a linha
  // mostra) ou saldo que não veio da última sincronização. CD com vínculo
  // deixou de ser pendência: é o desenho certo.
  const pend = (l: VinculoLink) => !l.licitName || (!l.isStockable && l.balance <= 0.001) || l.foraSync;
  const q = normalizeSearch(busca.trim());
  const casa = (s: string) => q === "" || normalizeSearch(s).includes(q);
  const linksVis = data.links.filter((l) =>
    (!soPend || pend(l)) && casa(`${l.productName} ${l.supplierName} ${l.licitName ?? ""}`));
  const semVis = data.semVinculo.filter((s) =>
    (mostroEstoc || !s.isStockable) && casa(`${s.productName} ${s.category}`));
  const fmtDin = (v: number | null) =>
    v == null ? "" : ` · R$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
  // v0.68 — candidatos a "remover" no diálogo de mescla aberto pela lista
  // "sem vínculo": produtos vinculados (um por produto) que casam com a busca
  const qb = normalizeSearch(mesclar?.busca.trim() ?? "");
  const vistosMescla = new Set<string>();
  const candidatos: VinculoMini[] = [];
  for (const l of data.links) {
    if (vistosMescla.has(l.productId) || l.productId === mesclar?.manter.id) continue;
    vistosMescla.add(l.productId);
    if (qb && !normalizeSearch(`${l.productName} ${l.supplierName} ${l.licitName ?? ""}`).includes(qb)) continue;
    candidatos.push({ id: l.productId, name: l.productName, unit: l.unit, category: l.category, isStockable: l.isStockable, contrato: l.supplierName });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center">
        <Button size="sm" variant="secondary" onClick={runSync} disabled={syncing} title="Lê os empenhos ativos do contratos e atualiza os saldos dos vínculos">
          {syncing ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Sincronizar saldos
        </Button>
        <span className="text-xs text-muted-foreground">
          {data.lastSync
            ? `última sync ${new Date(data.lastSync.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} (${data.lastSync.via})`
            : "nunca sincronizou — o saldo mostrado pode estar velho"}
          {" · perecível = saldo do contratos · CD = estoque físico (o contrato só sinaliza a entrega)"}
        </span>
      </div>

      {/* contagens — o raio-X de cabeça: se tudo verde/zero, o sync está sadio */}
      <div className="flex flex-wrap gap-1.5">
        <Badge variant="outline" className="h-6 text-xs">{data.stats.casados} casados com o contrato</Badge>
        {data.stats.deParaVazio > 0 && (
          <Badge className="h-6 text-xs bg-amber-500 text-white" title="Casam pelo nome do produto — renomear quebra o casamento">
            {data.stats.deParaVazio} sem nome na licitação
          </Badge>
        )}
        {data.stats.saldo0 > 0 && (
          <Badge className="h-6 text-xs bg-red-600 text-white" title="Saldo do contrato zerado — na bandeja estes itens bloqueiam a confirmação até haver empenho novo lá">
            {data.stats.saldo0} saldo 0
          </Badge>
        )}
        {data.stats.foraSync > 0 && (
          <Badge className="h-6 text-xs bg-amber-500 text-white" title="NÃO vieram da última sincronização (planilha antiga ou contrato encerrado) — o saldo deles parou de se atualizar">
            {data.stats.foraSync} fora do contratos
          </Badge>
        )}
        {data.stats.cdVinculados > 0 && (
          <Badge variant="outline" className="h-6 text-xs" title="Estocáveis CD com vínculo ativo — é o desenho certo: o vínculo faz a entrega sinalizada lá casar aqui; o saldo deles é o estoque físico, nunca o do contrato">
            {data.stats.cdVinculados} CD com vínculo (entrega)
          </Badge>
        )}
        <Badge variant="outline" className="h-6 text-xs">{data.stats.semVinculo} sem vínculo</Badge>
        {data.stats.semVinculoPerecEmUso > 0 && (
          <Badge className="h-6 text-xs bg-red-600 text-white" title="Perecível sem vínculo que aparece nos pedidos recentes — a bandeja sai com o nome do produto">
            {data.stats.semVinculoPerecEmUso} perecível sem vínculo EM USO
          </Badge>
        )}
        {data.stats.duplicatas > 0 && (
          <Badge className="h-6 text-xs bg-amber-500 text-white" title="Pares de produtos ativos que parecem o mesmo item — mescle (fica um só com o vínculo), lixeire o outro ou confirme que estão certos">
            {data.stats.duplicatas} duplicata{data.stats.duplicatas > 1 ? "s" : ""} provável{data.stats.duplicatas > 1 ? "is" : ""}
          </Badge>
        )}
        {data.stats.ignorados > 0 && (
          <Badge variant="outline" className="h-6 text-xs" title="Itens do contratos que você tirou do catálogo — a sincronização não os recria. Reverta no bloco abaixo.">
            {data.stats.ignorados} ignorado{data.stats.ignorados > 1 ? "s" : ""} do contratos
          </Badge>
        )}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-2 items-center">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="buscar produto, fornecedor ou nome no contrato" className="h-8 w-72 pl-8 text-sm" />
        </div>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
          <Switch checked={!soPend} onCheckedChange={(v) => setSoPend(!v)} /> mostrar todos os vínculos
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
          <Switch checked={mostroEstoc} onCheckedChange={setMostroEstoc} /> mostrar estocáveis CD sem vínculo
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
          <Switch checked={mostraOk} onCheckedChange={setMostraOk} /> mostrar pares confirmados{data.stats.duplicatasOk > 0 ? ` (${data.stats.duplicatasOk})` : ""}
        </label>
      </div>

      {/* 1 — casados: a resposta da "Abobrinha". O nome à direita é o que CASA
          no contratos mesmo depois de renomear e mudar a categoria aqui. */}
      <Card><CardContent className="p-0">
        <div className="px-4 py-2.5 border-b text-sm font-semibold">
          Casados com o contrato
          <span className="font-normal text-muted-foreground"> — o nome que casa lá; perecível mostra o saldo do contrato, CD o estoque físico</span>
        </div>
        <div className="max-h-[26rem] overflow-y-auto thin-scroll divide-y">
          {linksVis.map((l) => (
            <div key={l.licitId} className="px-4 py-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="font-medium">{l.productName}</span>
              <span className="text-xs text-muted-foreground">({l.unit})</span>
              {l.isAF && <Badge className="h-5 bg-emerald-600 text-white text-[10px]"><Leaf className="w-3 h-3" /> AF</Badge>}
              <span className="text-xs text-muted-foreground truncate max-w-56" title={`fornecedor: ${l.supplierName}`}>{l.supplierName}</span>
              {l.emUso && <Badge variant="outline" className="h-5 text-[10px]">em uso</Badge>}
              {!l.licitName && (
                <Badge className="h-5 text-[10px] bg-amber-500 text-white" title="Casa pelo nome do produto — renomear o produto quebra o casamento. Preencha o nome na licitação (lápis à direita).">
                  sem nome na licitação
                </Badge>
              )}
              {!l.isStockable && l.balance <= 0.001 && (
                <Badge className="h-5 text-[10px] bg-red-600 text-white" title="Saldo do contrato zerado — na bandeja, o item volta SALDO_INSUFICIENTE e bloqueia a confirmação">
                  saldo 0
                </Badge>
              )}
              {l.foraSync && (
                <Badge className="h-5 text-[10px] bg-amber-500 text-white" title="Este vínculo NÃO veio da última sincronização — item de planilha antiga ou contrato encerrado; o saldo dele está congelado">
                  fora do contratos
                </Badge>
              )}
              {l.isStockable && (
                <Badge variant="outline" className="h-5 text-[10px]" title="Estocável CD: o contrato só sinaliza a entrega (vira ENTRADA aqui); o saldo do contrato não entra neste produto">
                  CD · entrega
                </Badge>
              )}
              <span className="ml-auto text-xs text-muted-foreground tabular-nums shrink-0">
                casa como{" "}
                <span className={cn("font-medium", l.licitName ? "text-foreground" : "text-amber-600")} title={l.licitName ?? "Sem DE_PARA: casamento pelo nome do produto"}>
                  {l.licitName ? l.licitName : "(nome do produto)"}
                </span>
                {l.isStockable
                  ? ` · estoque físico ${(l.fisico ?? 0).toLocaleString("pt-BR")} ${l.unit}`
                  : ` · saldo ${l.balance.toLocaleString("pt-BR")}${fmtDin(l.balanceMoney)}${l.balanceTotal != null ? ` · teto ${l.balanceTotal.toLocaleString("pt-BR")}` : ""}`}
              </span>
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0 shrink-0" onClick={() => setDePara({ link: l, value: l.licitName ?? "" })} title="Corrigir o nome na licitação (DE_PARA)" aria-label="Corrigir nome na licitação">
                <Pencil className="w-3.5 h-3.5" />
              </Button>
            </div>
          ))}
          {linksVis.length === 0 && <div className="px-4 py-6 text-sm text-muted-foreground">Nenhum vínculo no recorte atual.</div>}
        </div>
      </CardContent></Card>

      {/* 2 — sem vínculo: perecível aqui é risco na bandeja; estocável CD é
          a natureza dele (compra/estoque próprio), só aparece se ligar o filtro */}
      <Card><CardContent className="p-0">
        <div className="px-4 py-2.5 border-b text-sm font-semibold">
          Sem vínculo com o contrato
          <span className="font-normal text-muted-foreground"> — perecível aqui é risco na bandeja; estocável CD sem vínculo é comum (compra própria). Tem um gêmeo vindo do contratos? Mescle.</span>
        </div>
        <div className="max-h-72 overflow-y-auto thin-scroll divide-y">
          {semVis.map((s) => (
            <div key={s.productId} className="px-4 py-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="font-medium">{s.productName}</span>
              <span className="text-xs text-muted-foreground">({s.unit})</span>
              {s.isStockable
                ? <Badge variant="outline" className="h-5 text-[10px]">estocável CD — normal</Badge>
                : <Badge className="h-5 text-[10px] bg-amber-500 text-white">perecível sem vínculo</Badge>}
              {s.emUso && <Badge variant="outline" className="h-5 text-[10px]">em uso</Badge>}
              {s.isStockable && <span className="text-xs text-muted-foreground tabular-nums">· estoque físico {(s.fisico ?? 0).toLocaleString("pt-BR")} {s.unit}</span>}
              <span className="ml-auto text-xs text-muted-foreground truncate max-w-72">
                {s.isStockable ? "não vai para a bandeja · saldo válido = físico" : "se for pedido, a bandeja sai com ESTE nome — pode não casar lá"}
              </span>
              {/* v0.6.8 — traz o vínculo de um gêmeo do contratos para ESTE produto (o outro sai) */}
              <Button
                size="sm" variant="ghost" className="h-8 w-8 p-0 shrink-0"
                onClick={() => setMesclar({
                  manter: { id: s.productId, name: s.productName, unit: s.unit, category: s.category, isStockable: s.isStockable, contrato: null },
                  remover: null, busca: "",
                })}
                title="Mesclar: manter este produto e trazer o vínculo de um gêmeo vindo do contratos" aria-label="Mesclar com produto do contratos"
              >
                <Merge className="w-3.5 h-3.5 text-violet-500" />
              </Button>
              <Button size="sm" variant="ghost" className="h-8 w-8 p-0 shrink-0" onClick={() => setLixeira({ productId: s.productId, productName: s.productName })} title="Inativar (lixeira) — o histórico fica" aria-label="Inativar produto">
                <PowerOff className="w-3.5 h-3.5 text-amber-500" />
              </Button>
            </div>
          ))}
          {semVis.length === 0 && <div className="px-4 py-6 text-sm text-muted-foreground">Nada sem vínculo neste recorte.</div>}
        </div>
      </CardContent></Card>

      {/* 3 — duplicatas: o caso do "gás" — o do estoque e o do contrato vivos
          ao mesmo tempo. Caminhos (v0.6.8): MESCLAR — fica um produto só, com
          o vínculo do outro (o do contratos entra no cadastrado à mão);
          lixeira num dos dois; ou "está correto" quando são itens diferentes.
          O motivo diz por que o par foi suspeitado. */}
      <Card><CardContent className="p-0">
        <div className="px-4 py-2.5 border-b text-sm font-semibold">
          Duplicatas prováveis
          <span className="font-normal text-muted-foreground"> — mesmo item? Mescle (fica um só com o vínculo). Itens diferentes? “Está correto”.</span>
        </div>
        <div className="max-h-72 overflow-y-auto thin-scroll divide-y">
          {data.duplicatas.map((d, i) => (
            <div key={`${d.a.id}:${d.b.id}:${i}`} className="px-4 py-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              {[d.a, d.b].map((m) => (
                <span key={m.id} className="inline-flex items-center gap-1.5 min-w-0">
                  <span className="font-medium truncate max-w-56" title={m.name}>{m.name}</span>
                  <span className="text-xs text-muted-foreground">({m.unit})</span>
                  {m.contrato
                    ? <Badge variant="outline" className="h-5 text-[10px] shrink-0">casado: {m.contrato}</Badge>
                    : <Badge variant="outline" className="h-5 text-[10px] shrink-0 text-muted-foreground">sem vínculo</Badge>}
                  {/* v0.6.8 — manter ESTE e trazer o vínculo do outro (o outro sai) */}
                  <Button
                    size="sm" variant="ghost" className="h-7 gap-1 px-1.5 shrink-0 text-violet-700 dark:text-violet-400"
                    onClick={() => setMesclar({ manter: m, remover: m === d.a ? d.b : d.a, busca: "" })}
                    title="Manter este produto e trazer para ele o vínculo do outro (o outro sai do catálogo)"
                  >
                    <Merge className="w-3.5 h-3.5" /> manter este
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 shrink-0" onClick={() => setLixeira({ productId: m.id, productName: m.name })} title="Inativar este" aria-label="Inativar produto">
                    <PowerOff className="w-3.5 h-3.5 text-amber-500" />
                  </Button>
                </span>
              ))}
              <Badge variant="outline" className="h-5 text-[10px] shrink-0">{d.motivo}</Badge>
              {/* v0.6.7 — "está correto": dois itens de verdade (ex.: coxa com
                  osso × sem osso) — grava a opinião do gestor e o par sai da
                  lista; dá para reabrir depois */}
              <Button size="sm" variant="ghost" className="h-7 gap-1 shrink-0 text-emerald-700 dark:text-emerald-400" onClick={() => confirmarPar(d)} title="Está correto — são itens diferentes; o par sai da lista de revisão">
                <Check className="w-3.5 h-3.5" /> está correto
              </Button>
            </div>
          ))}
          {data.duplicatas.length === 0 && <div className="px-4 py-6 text-sm text-muted-foreground">Nenhuma duplicata pendente de olho — catálogo limpo.</div>}
          {mostraOk && data.duplicatasOk.length > 0 && (
            <div className="border-t">
              <div className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">confirmados pelo gestor — não são duplicata</div>
              {data.duplicatasOk.map((d, i) => (
                <div key={`ok:${d.a.id}:${d.b.id}:${i}`} className="px-4 py-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className="font-medium truncate max-w-56" title={d.a.name}>{d.a.name}</span>
                  <span className="text-xs text-muted-foreground">({d.a.unit})</span>
                  <span className="text-xs text-muted-foreground">↔</span>
                  <span className="font-medium truncate max-w-56" title={d.b.name}>{d.b.name}</span>
                  <span className="text-xs text-muted-foreground">({d.b.unit})</span>
                  <Badge variant="outline" className="h-5 text-[10px] shrink-0">{d.motivo}</Badge>
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 shrink-0" onClick={() => reabrirPar(d)} title="Reabrir — volta para a lista de revisão" aria-label="Reabrir par">
                    <RotateCcw className="w-3.5 h-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent></Card>

      {/* 4 — v0.6.8: itens do contratos que o gestor tirou do catálogo ao
          excluir/inativar um importado. A sync não os recria (era o "excluo e
          ele volta"); reverter aqui devolve o item na próxima sincronização. */}
      <Card><CardContent className="p-0">
        <div className="px-4 py-2.5 border-b text-sm font-semibold">
          Ignorados do contratos
          <span className="font-normal text-muted-foreground"> — você tirou do catálogo; a sincronização não recria. Reverter traz de volta.</span>
        </div>
        <div className="max-h-56 overflow-y-auto thin-scroll divide-y">
          {data.ignorados.map((ig) => (
            <div key={ig.n} className="px-4 py-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="font-medium truncate max-w-96" title={ig.nome}>{ig.nome}</span>
              {ig.casaCom
                ? <Badge variant="outline" className="h-5 text-[10px] shrink-0 text-emerald-700 dark:text-emerald-400" title="Já existe um produto ativo com este nome — a entrada não bloqueia nada e sai da lista sozinha na próxima sincronização">
                    já casa com {ig.casaCom}
                  </Badge>
                : <Badge variant="outline" className="h-5 text-[10px] shrink-0" title="Este nome cru não casa com nenhum produto ativo — sem a lista, a sync o criaria de novo como produto">
                    não volta da sync
                  </Badge>}
              <Button size="sm" variant="ghost" className="h-7 gap-1 px-1.5 ml-auto shrink-0" onClick={() => desIgnorar(ig)} title="Reverter — o item volta a casar (e a nascer como produto, se não existir) na próxima sincronização">
                <RotateCcw className="w-3.5 h-3.5" /> reverter
              </Button>
            </div>
          ))}
          {data.ignorados.length === 0 && <div className="px-4 py-6 text-sm text-muted-foreground">Nenhum item ignorado — tudo o que existe no contratos pode virar produto aqui.</div>}
        </div>
      </CardContent></Card>

      {dePara && (
        <Dialog open onOpenChange={(v) => !v && setDePara(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Nome na licitação (DE_PARA)</DialogTitle>
              <DialogDescription>
                É o nome CRU do item no sistema do contratos — o que a sincronização e a bandeja usam para casar.
                Renomear o produto NÃO mexe aqui; este campo é a âncora do vínculo.
              </DialogDescription>
            </DialogHeader>
            <div className="text-sm text-muted-foreground">
              Produto: <span className="font-medium text-foreground">{dePara.link.productName}</span> · fornecedor {dePara.link.supplierName}
            </div>
            <Input value={dePara.value} onChange={(e) => setDePara({ ...dePara, value: e.target.value })} placeholder="ex.: TOMATE LONGA VIDA SALG KG" className="qty-input" />
            <DialogFooter>
              <Button variant="outline" onClick={() => setDePara(null)}>Cancelar</Button>
              <Button onClick={salvarDePara}>Gravar</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      <AlertDialog open={!!lixeira} onOpenChange={(v) => !v && setLixeira(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Inativar “{lixeira?.productName}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Sai do lançamento, da grade e do casamento com o contrato (o histórico fica intacto).
              Use quando é o gêmeo duplicado e o OUTRO é o que casa com o contrato.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={confirmarLixeira}>Inativar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* v0.6.8 — mesclar gêmeos: o MANTER fica com o vínculo do REMOVER (que
          sai do catálogo). Aberto pela lista "sem vínculo", primeiro escolhe
          qual produto vinculado é o mesmo item; aberto pelas duplicatas, só
          confirma. */}
      <Dialog open={!!mesclar} onOpenChange={(v) => !v && setMesclar(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Mesclar produtos</DialogTitle>
            <DialogDescription>
              Fica um produto só: o que você mantém recebe o vínculo (o item de fornecedor com o nome cru
              do contratos) e o outro sai do catálogo. Estoque físico, recebimentos e histórico
              acompanham o que fica; a marca “CD” e o código do contrato são herdados se faltarem.
            </DialogDescription>
          </DialogHeader>
          {mesclar && !mesclar.remover ? (
            <>
              <div className="text-sm text-muted-foreground">
                Mantendo <span className="font-medium text-foreground">{mesclar.manter.name}</span> ({mesclar.manter.unit}).
                Escolha o produto <span className="font-medium text-foreground">vinculado ao contratos</span> que é o mesmo item:
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={mesclar.busca}
                  onChange={(e) => setMesclar({ ...mesclar, busca: e.target.value })}
                  placeholder="buscar o gêmeo vindo do contratos"
                  className="h-8 pl-8 text-sm"
                  autoFocus
                />
              </div>
              <div className="max-h-56 overflow-y-auto thin-scroll divide-y border rounded-md">
                {candidatos.map((c) => (
                  <button
                    key={c.id} type="button"
                    className="w-full text-left px-3 py-2 text-sm hover:bg-accent flex flex-wrap items-center gap-x-2 gap-y-1"
                    onClick={() => setMesclar({ ...mesclar, remover: c })}
                  >
                    <span className="font-medium truncate max-w-64" title={c.name}>{c.name}</span>
                    <span className="text-xs text-muted-foreground">({c.unit})</span>
                    <Badge variant="outline" className="h-5 text-[10px] shrink-0">casado: {c.contrato}</Badge>
                  </button>
                ))}
                {candidatos.length === 0 && (
                  <div className="px-3 py-4 text-sm text-muted-foreground">Nenhum produto vinculado com este texto.</div>
                )}
              </div>
            </>
          ) : mesclar?.remover ? (
            <div className="text-sm space-y-1.5">
              <div>
                Mantém: <span className="font-medium text-foreground">{mesclar.manter.name}</span>
                <span className="text-muted-foreground"> ({mesclar.manter.unit})</span>
                {mesclar.manter.contrato && <Badge variant="outline" className="h-5 text-[10px] ml-1">casado: {mesclar.manter.contrato}</Badge>}
              </div>
              <div>
                Traz o vínculo de: <span className="font-medium text-foreground">{mesclar.remover.name}</span>
                <span className="text-muted-foreground"> ({mesclar.remover.unit})</span>
                {mesclar.remover.contrato && <Badge variant="outline" className="h-5 text-[10px] ml-1">casado: {mesclar.remover.contrato}</Badge>}
              </div>
              {mesclar.manter.unit !== mesclar.remover.unit && (
                <div className="text-xs text-amber-700 dark:text-amber-400">
                  Atenção: as unidades diferem ({mesclar.manter.unit} × {mesclar.remover.unit}) — confira se é a mesma medida antes de mesclar.
                </div>
              )}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setMesclar(null)}>Cancelar</Button>
            {mesclar?.remover && (
              <Button onClick={confirmarMesclar}><Merge className="w-3.5 h-3.5" /> Mesclar</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Loading() {
  return <NutritionistLoader label="Carregando os cadastros…" className="min-h-[340px]" />;
}
