"use client";

import { useEffect, useState } from "react";
import { api, useApp, fmtBR, dateOnly } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { PHASES, PHASE_ORDER, phaseOf } from "@/lib/phases";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  LoaderCircle, Pencil, Plus, ArrowUp, ArrowDown, Lock, RotateCcw, CalendarPlus, Leaf, Search, Trash2,
} from "lucide-react";

// tipos resumidos
interface School {
  id: string; name: string; phase: string; route: string | null; isProduction: boolean;
  studentsPartial: number; studentsIntegral: number; totalStudents: number; mealsPerDay: number;
  contactName: string | null; contactPhone: string | null; cookEmails: string | null; active: boolean;
}
interface Licitation { id: string; supplier: string; supplierId: string; isAF: boolean; licitName: string | null; price: number; price2: number | null; balance: number; capacity: number | null }
interface Product {
  id: string; name: string; unit: string; category: string; origin: string; isStockable: boolean;
  adminOrder: number; approvedBrand: string | null; licitCode: string | null; price: number; price2: number | null; active: boolean;
  licitations: Licitation[];
}
interface Supplier {
  id: string; name: string; isAF: boolean; cnpj: string | null; email: string | null; phone: string | null; contractNumber: string | null; active: boolean;
  licitations: { id: string; productId: string; product: string; unit: string; licitName: string | null; price: number; price2: number | null; balance: number; capacity: number | null; active: boolean }[];
}
interface UserRow { id: string; name: string; email: string; role: string; active: boolean; lastSeenAt: string | null }
interface WeekRow {
  id: string; label: string; status: string; startDate: string; closeDue: string;
  dispatchFrom: string | null; dispatchTo: string | null; deliveryDate: string | null; note: string | null;
}

const toInputDate = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : "");
const fmtDate = (iso: string | null) => (iso ? fmtBR(new Date(iso)) : "—");

export function CadastrosView() {
  const me = useApp((s) => s.me);
  if (me?.role !== "ADMIN") {
    return (
      <div className="p-8 max-w-3xl mx-auto">
        <div className="rounded-xl border border-dashed p-10 text-center space-y-2">
          <Lock className="w-8 h-8 mx-auto text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Cadastros são restritos ao Adm.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Cadastros</h1>
        <p className="text-sm text-muted-foreground mt-0.5">Escolas, produtos, fornecedores, usuários e o calendário do ano.</p>
      </div>
      <Tabs defaultValue="escolas">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="escolas">Escolas</TabsTrigger>
          <TabsTrigger value="produtos">Produtos</TabsTrigger>
          <TabsTrigger value="fornecedores">Fornecedores</TabsTrigger>
          <TabsTrigger value="usuarios">Usuários</TabsTrigger>
          <TabsTrigger value="calendario">Calendário</TabsTrigger>
        </TabsList>
        <TabsContent value="escolas" className="mt-3"><EscolasTab /></TabsContent>
        <TabsContent value="produtos" className="mt-3"><ProdutosTab /></TabsContent>
        <TabsContent value="fornecedores" className="mt-3"><FornecedoresTab /></TabsContent>
        <TabsContent value="usuarios" className="mt-3"><UsuariosTab /></TabsContent>
        <TabsContent value="calendario" className="mt-3"><CalendarioTab /></TabsContent>
      </Tabs>
    </div>
  );
}

// ─── ESCOLAS ─────────────────────────────────────────────────────────────────
function EscolasTab() {
  const [schools, setSchools] = useState<School[] | null>(null);
  const [edit, setEdit] = useState<School | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [form, setForm] = useState<Partial<School>>({});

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
        await api("/api/schools", { method: "PATCH", body: JSON.stringify({ id: edit.id, ...form }) });
        toast.success("Escola atualizada");
      }
      setEdit(null);
      setIsNew(false);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  if (!schools) return <Loading />;
  const ativas = schools.filter((s) => s.active);
  return (
    <>
      <div className="flex gap-2">
        <Button size="sm" onClick={openNew}><Plus className="w-3.5 h-3.5" /> Nova escola</Button>
        <span className="text-xs text-muted-foreground self-center">
          {ativas.length} unidades ativas · {ativas.reduce((a, s) => a + s.totalStudents, 0).toLocaleString("pt-BR")} alunos
        </span>
      </div>
      <Card><CardContent className="p-0">
        <div className="divide-y text-sm max-h-[70vh] overflow-y-auto thin-scroll">
          {schools.map((s) => (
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
                </div>
              </div>
              <Switch checked={s.active} onCheckedChange={(v) => { setForm(s); setEdit(s); setTimeout(async () => { await api("/api/schools", { method: "PATCH", body: JSON.stringify({ id: s.id, active: v }) }); load(); }, 0); }} />
              <Button size="sm" variant="ghost" onClick={() => open(s)}><Pencil className="w-3.5 h-3.5" /></Button>
            </div>
          ))}
        </div>
      </CardContent></Card>

      <Dialog open={!!edit} onOpenChange={(o) => { if (!o) { setEdit(null); setIsNew(false); } }}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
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
              <Select value={form.route ?? ""} onValueChange={(v) => setForm((f) => ({ ...f, route: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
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
              <Label>CC merendeiras (emails, vírgula)</Label>
              <Textarea rows={2} value={form.cookEmails ?? ""} onChange={(e) => setForm((f) => ({ ...f, cookEmails: e.target.value }))} placeholder="maria@..., joana@..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setEdit(null); setIsNew(false); }}>Cancelar</Button>
            <Button onClick={save}>{isNew ? "Criar escola" : "Salvar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── PRODUTOS ────────────────────────────────────────────────────────────────
function ProdutosTab() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<Product | null>(null);
  const [form, setForm] = useState<Partial<Product>>({});

  const load = () => api<{ products: Product[] }>("/api/products").then((r) => setProducts(r.products)).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, []);

  const move = async (id: string, dir: "up" | "down") => {
    try {
      await api("/api/products", { method: "PATCH", body: JSON.stringify({ id, move: dir }) });
      load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const save = async () => {
    if (!edit) return;
    try {
      await api("/api/products", { method: "PATCH", body: JSON.stringify({ ...form, id: edit.id }) });
      toast.success("Produto atualizado");
      setEdit(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
  };

  if (!products) return <Loading />;
  const cats = [...new Set(products.map((p) => p.category))];
  const shown = q ? products.filter((p) => p.name.toLowerCase().includes(q.toLowerCase())) : products;
  // mesma ordem da grade de lançamento e dos impressos: categoria (A→Z),
  // depois a ordem ajustada pelas setinhas (adminOrder) — o que você vê aqui
  // é o que sai no papel.
  const groups = [...new Set(shown.map((p) => p.category))]
    .sort((a, b) => a.localeCompare(b))
    .map((c) => ({
      cat: c,
      list: shown
        .filter((p) => p.category === c)
        .sort((a, b) => (a.adminOrder - b.adminOrder) || a.name.localeCompare(b.name)),
    }));

  return (
    <>
      <div className="flex items-center gap-2">
        <div className="relative flex-1 max-w-xs">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto…" className="pl-8 h-9" />
        </div>
        <span className="text-xs text-muted-foreground">
          {products.length} produtos · {cats.length} categorias
          {!q && " · as setinhas mudam a ordem dentro da categoria (mesma ordem da grade e dos impressos)"}
        </span>
      </div>
      <Card><CardContent className="p-0">
        <div className="text-sm max-h-[66vh] overflow-y-auto thin-scroll">
          {groups.map(({ cat, list }) => (
            <div key={cat}>
              <div className="sticky top-0 z-10 bg-card px-4 py-1.5 border-b text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                {cat} <span className="font-normal normal-case">· {list.length}</span>
              </div>
              {list.map((p) => (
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
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {p.unit} · ref. {(p.price || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                      {p.licitations.length > 0 && ` · ${p.licitations.map((l) => l.supplier).join(", ")}`}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => { setEdit(p); setForm(p); }}><Pencil className="w-3.5 h-3.5" /></Button>
                </div>
              ))}
            </div>
          ))}
          {shown.length === 0 && (
            <div className="p-6 text-center text-muted-foreground text-sm">nenhum produto encontrado</div>
          )}
        </div>
      </CardContent></Card>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Editar produto</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1.5"><Label>Nome</Label><Input value={form.name ?? ""} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Unidade</Label><Input value={form.unit ?? ""} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Categoria</Label><Input value={form.category ?? ""} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} /></div>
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
            <div className="space-y-1.5"><Label>Código (CD)</Label><Input value={form.licitCode ?? ""} onChange={(e) => setForm((f) => ({ ...f, licitCode: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Marca aprovada</Label><Input value={form.approvedBrand ?? ""} onChange={(e) => setForm((f) => ({ ...f, approvedBrand: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Preço ref. 1º sem</Label><Input type="number" step="any" value={form.price ?? 0} onChange={(e) => setForm((f) => ({ ...f, price: Number(e.target.value) }))} /></div>
            <div className="space-y-1.5"><Label>Preço ref. 2º sem</Label><Input type="number" step="any" value={form.price2 ?? 0} onChange={(e) => setForm((f) => ({ ...f, price2: Number(e.target.value) }))} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>Cancelar</Button>
            <Button onClick={save}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── FORNECEDORES ────────────────────────────────────────────────────────────
function FornecedoresTab() {
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null);
  const [editLicit, setEditLicit] = useState<(Supplier["licitations"][number] & { supplier: string }) | null>(null);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [newOpen, setNewOpen] = useState(false);
  const [newSup, setNewSup] = useState({ name: "", isAF: false, contractNumber: "" });

  const load = () => api<{ suppliers: Supplier[] }>("/api/suppliers").then((r) => setSuppliers(r.suppliers)).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, []);

  const saveLicit = async () => {
    if (!editLicit) return;
    try {
      await api("/api/suppliers", {
        method: "PATCH",
        body: JSON.stringify({ id: editLicit.id, licit: { id: editLicit.id, ...form } }),
      });
      toast.success("Item licitado atualizado");
      setEditLicit(null);
      load();
    } catch (e) { toast.error((e as Error).message); }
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
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setNewOpen(true)}><Plus className="w-3.5 h-3.5" /> Novo fornecedor</Button>
        <span className="text-xs text-muted-foreground self-center">
          itens licitados = espelho do sistema de contratos (trava dura no saldo)
        </span>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {suppliers.map((s) => (
          <Card key={s.id}>
            <CardContent className="p-4 space-y-2">
              <div className="flex items-center gap-2">
                <span className="font-bold">{s.name}</span>
                {s.isAF && <Badge className="h-5 bg-emerald-600 text-white text-[10px]"><Leaf className="w-3 h-3" /> AF</Badge>}
                {!s.active && <Badge variant="outline" className="h-5 text-[10px]">inativo</Badge>}
                <span className="ml-auto text-xs text-muted-foreground">{s.licitations.filter((l) => l.active).length} itens</span>
              </div>
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground shrink-0">Contrato nº</Label>
                <Input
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
                    onClick={() => { setEditLicit({ ...l, supplier: s.name }); setForm({ balance: l.balance, capacity: l.capacity, price: l.price, price2: l.price2, licitName: l.licitName, active: l.active }); }}
                    className={cn("w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent/50", !l.active && "opacity-50")}
                  >
                    <span className="flex-1 truncate text-xs font-medium">{l.product}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      saldo {l.balance.toLocaleString("pt-BR")} · cap {l.capacity?.toLocaleString("pt-BR") ?? "∞"}
                    </span>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={!!editLicit} onOpenChange={(o) => !o && setEditLicit(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Item licitado — {editLicit?.product}</DialogTitle>
            <DialogDescription>{editLicit?.supplier} · ajuste fino da capacidade; o saldo trava a distribuição.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Saldo licitado</Label><Input type="number" step="any" className="qty-input" value={String(form.balance ?? 0)} onChange={(e) => setForm((f) => ({ ...f, balance: Number(e.target.value) }))} /></div>
            <div className="space-y-1.5"><Label>Capacidade semanal</Label><Input type="number" step="any" className="qty-input" value={String(form.capacity ?? "")} onChange={(e) => setForm((f) => ({ ...f, capacity: e.target.value === "" ? null : Number(e.target.value) }))} /></div>
            <div className="space-y-1.5"><Label>Preço 1º sem</Label><Input type="number" step="any" className="qty-input" value={String(form.price ?? 0)} onChange={(e) => setForm((f) => ({ ...f, price: Number(e.target.value) }))} /></div>
            <div className="space-y-1.5"><Label>Preço 2º sem</Label><Input type="number" step="any" className="qty-input" value={String(form.price2 ?? "")} onChange={(e) => setForm((f) => ({ ...f, price2: e.target.value === "" ? null : Number(e.target.value) }))} /></div>
            <div className="col-span-2 space-y-1.5"><Label>Nome na licitação</Label><Input value={String(form.licitName ?? "")} onChange={(e) => setForm((f) => ({ ...f, licitName: e.target.value }))} /></div>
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

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-sm">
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
    </>
  );
}

// ─── USUÁRIOS ────────────────────────────────────────────────────────────────
function UsuariosTab() {
  const me = useApp((s) => s.me);
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [assignments, setAssignments] = useState<{ userId: string; schoolId: string; school: string }[]>([]);
  const [schools, setSchools] = useState<{ id: string; name: string }[]>([]);
  const [assignOf, setAssignOf] = useState<UserRow | null>(null);
  const [assignSel, setAssignSel] = useState<Set<string>>(new Set());
  const [newOpen, setNewOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "NUTRI" });
  const [editOf, setEditOf] = useState<UserRow | null>(null);
  const [editForm, setEditForm] = useState({ name: "", email: "", role: "NUTRI", password: "" });
  const [delOf, setDelOf] = useState<UserRow | null>(null);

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
      toast.success("Conta criada");
      setNewOpen(false);
      setForm({ name: "", email: "", password: "", role: "NUTRI" });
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
    setEditForm({ name: u.name, email: u.email, role: u.role, password: "" });
  };
  const saveEdit = async () => {
    if (!editOf) return;
    const body: Record<string, unknown> = { id: editOf.id, name: editForm.name, email: editForm.email, role: editForm.role };
    if (editForm.password) body.password = editForm.password;
    try {
      await api("/api/users", { method: "PATCH", body: JSON.stringify(body) });
      toast.success("Conta atualizada");
      setEditOf(null);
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
  return (
    <>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setNewOpen(true)}><Plus className="w-3.5 h-3.5" /> Nova conta</Button>
        <span className="text-xs text-muted-foreground self-center">atribuição é organizacional: “minhas escolas” aparecem primeiro, sem travar ninguém</span>
      </div>
      <Card><CardContent className="p-0">
        <div className="divide-y text-sm">
          {users.map((u) => {
            const mine = assignments.filter((a) => a.userId === u.id);
            const self = me?.id === u.id;
            return (
              <div key={u.id} className={cn("flex items-center gap-3 px-4 py-2.5", !u.active && "opacity-50")}>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    {u.name} <span className="text-xs text-muted-foreground font-normal">{u.email}</span>
                    {self && <Badge variant="outline" className="ml-2 h-4 text-[10px]">você</Badge>}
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
                <Switch checked={u.active} onCheckedChange={(v) => patch(u.id, { active: v })} />
                <Button size="sm" variant="ghost" onClick={() => openEdit(u)} title="Editar nome, email, papel e senha"><Pencil className="w-3.5 h-3.5" /></Button>
                <Button size="sm" variant="ghost" disabled={self} onClick={() => setDelOf(u)} title={self ? "Não é possível excluir a própria conta" : "Excluir conta"}><Trash2 className="w-3.5 h-3.5 text-destructive" /></Button>
              </div>
            );
          })}
        </div>
      </CardContent></Card>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Nova conta</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>Nome</Label><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Senha provisória</Label><Input type="text" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} /></div>
            <div className="space-y-1.5">
              <Label>Papel</Label>
              <Select value={form.role} onValueChange={(v) => setForm((f) => ({ ...f, role: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ADMIN">Adm</SelectItem>
                  <SelectItem value="NUTRI">Nutrição</SelectItem>
                  <SelectItem value="ESTOQUE">Estoquista</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>Cancelar</Button>
            <Button onClick={create}>Criar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!assignOf} onOpenChange={(o) => !o && setAssignOf(null)}>
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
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
        <DialogContent className="max-w-sm">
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
                  <SelectItem value="NUTRI">Nutrição</SelectItem>
                  <SelectItem value="ESTOQUE">Estoquista</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Nova senha (opcional)</Label>
              <Input type="text" value={editForm.password} onChange={(e) => setEditForm((f) => ({ ...f, password: e.target.value }))} placeholder="deixe vazio para manter a atual" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOf(null)}>Cancelar</Button>
            <Button onClick={saveEdit}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
  const [year, setYear] = useState(new Date().getFullYear());
  const [weeks, setWeeks] = useState<WeekRow[] | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [reopenOf, setReopenOf] = useState<WeekRow | null>(null);
  const [reason, setReason] = useState("");
  const [prepareYear, setPrepareYear] = useState(false);

  const load = (y: number) => {
    api<{ weeks: WeekRow[] }>(`/api/weeks?year=${y}`).then((r) => setWeeks(r.weeks)).catch((e) => toast.error(e.message));
  };
  useEffect(() => { load(year); }, [year]);

  const saveDates = async () => {
    if (!editId) return;
    try {
      const body: Record<string, unknown> = { id: editId };
      if (form.startDate) body.startDate = `${form.startDate}T12:00:00`;
      if (form.closeDue) body.closeDue = `${form.closeDue}T17:00:00`;
      if (form.dispatchFrom) body.dispatchFrom = `${form.dispatchFrom}T08:00:00`;
      if (form.dispatchTo) body.dispatchTo = `${form.dispatchTo}T16:00:00`;
      if (form.deliveryDate) body.deliveryDate = `${form.deliveryDate}T07:00:00`;
      if (form.note !== undefined) body.note = form.note || null;
      await api("/api/weeks", { method: "PATCH", body: JSON.stringify(body) });
      toast.success("Datas atualizadas — o rótulo segue a data");
      setEditId(null);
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
    } catch (e) { toast.error((e as Error).message); }
  };

  const prepare = async () => {
    try {
      const r = await api<{ semanas: number }>("/api/weeks", { method: "POST", body: JSON.stringify({ action: "prepareYear", value: year + 1 }) });
      toast.success(`Ano ${year + 1} preparado — ${r.semanas} semanas (fev–dez)`);
      setPrepareYear(false);
      setYear(year + 1);
    } catch (e) { toast.error((e as Error).message); }
  };

  if (!weeks) return <Loading />;
  const bySemester = [1, 2].map((sem) => ({ sem, list: weeks.filter((w) => (dateOnly(w.startDate).getMonth() + 1 <= 7 ? 1 : 2) === sem) }));

  return (
    <>
      <div className="flex flex-wrap gap-2 items-center">
        {[2026, 2027, 2028].map((y) => (
          <Button key={y} size="sm" variant={y === year ? "default" : "outline"} onClick={() => setYear(y)}>{y}</Button>
        ))}
        <Button size="sm" variant="outline" onClick={() => setPrepareYear(true)}>
          <CalendarPlus className="w-3.5 h-3.5" /> Preparar {year + 1}
        </Button>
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
                    onClick={() => setWeek(w.id, w.label)}
                    title="Tornar semana ativa"
                  >
                    {w.label} →
                  </button>
                  <span className="text-xs text-muted-foreground">
                    fecha <b className="text-foreground">{fmtDate(w.closeDue)} 17h</b> · vans {fmtDate(w.dispatchFrom)} e {fmtDate(w.dispatchTo)} · entrega {fmtDate(w.deliveryDate)}
                  </span>
                  {w.status !== "ABERTA" && (
                    <Badge variant="secondary" className="text-[10px]">{w.status === "FECHADA" ? "fechada" : "enviada"}</Badge>
                  )}
                  {w.note && <span className="text-xs text-amber-700 dark:text-amber-400">{w.note}</span>}
                  <div className="ml-auto flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => { setEditId(w.id); setForm({ startDate: toInputDate(w.startDate), closeDue: toInputDate(w.closeDue), dispatchFrom: toInputDate(w.dispatchFrom), dispatchTo: toInputDate(w.dispatchTo), deliveryDate: toInputDate(w.deliveryDate), note: w.note ?? "" }); }}>
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    {w.status !== "ABERTA" && (
                      <Button size="sm" variant="ghost" onClick={() => setReopenOf(w)} title="Reabrir com motivo">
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
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Ajustar datas (feriado / recesso)</DialogTitle>
            <DialogDescription>As datas seguem a data de início; o rótulo da semana muda junto.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Início (seg/ter)</Label><Input type="date" value={form.startDate ?? ""} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Fechamento</Label><Input type="date" value={form.closeDue ?? ""} onChange={(e) => setForm((f) => ({ ...f, closeDue: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Despacho de</Label><Input type="date" value={form.dispatchFrom ?? ""} onChange={(e) => setForm((f) => ({ ...f, dispatchFrom: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Despacho até</Label><Input type="date" value={form.dispatchTo ?? ""} onChange={(e) => setForm((f) => ({ ...f, dispatchTo: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Entrega fornecedores</Label><Input type="date" value={form.deliveryDate ?? ""} onChange={(e) => setForm((f) => ({ ...f, deliveryDate: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label>Nota</Label><Input value={form.note ?? ""} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="recesso, feriado…" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditId(null)}>Cancelar</Button>
            <Button onClick={saveDates}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!reopenOf} onOpenChange={(o) => !o && setReopenOf(null)}>
        <DialogContent className="max-w-sm">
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

      <Dialog open={prepareYear} onOpenChange={setPrepareYear}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Preparar ano {year + 1}?</DialogTitle>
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
    </>
  );
}

function Loading() {
  return <div className="p-8 grid place-items-center text-muted-foreground"><LoaderCircle className="w-6 h-6 animate-spin" /></div>;
}
