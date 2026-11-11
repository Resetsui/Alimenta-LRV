"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { api, useApp, fmtBR, fmtQty, dateOnly } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { AnimatePresence, motion } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CloseWeekDialog } from "@/components/close-week-dialog";
import {
  ArrowRight, ArrowLeft, AlertTriangle, Boxes, Truck, PencilLine, Split, Printer,
  CheckCircle2, Clock, School, CalendarDays, CalendarClock, ChevronRight,
  ChevronDown, Lock, Search, X, Package, Warehouse,
} from "lucide-react";

interface LiveWeek {
  id: string; label: string; status: string; startDate: string; closeDue: string; closeLate: boolean;
  dispatchFrom: string | null; dispatchTo: string | null; deliveryDate: string | null; note: string | null;
}
interface Pend { kind: string; label: string; weekId?: string }
interface AlertStock { name: string; available: number; unit: string }
// v0.18 — semana em andamento (card de abertura): a LiveWeek do foco +
// progresso do lançamento (ABERTA) / guias pendentes (ENVIADA)
interface HeroWeek extends LiveWeek {
  progresso: { escolasCom: number; totalEscolas: number } | null;
  guiasPend: number | null;
}
interface DashboardData {
  weeks: LiveWeek[]; pendencias: Pend[]; estoqueAlertas: AlertStock[];
  atual: HeroWeek | null;
}
interface DetailItem { product: string; qty: number; unit: string; supplier: string | null; cd: boolean; category: string }
interface DetailSchool {
  schoolId: string; name: string; phase: string; itens: number; qty: number;
  items: DetailItem[];
}
interface DetailPorItem {
  productId: string; name: string; unit: string; cd: boolean; qty: number; category: string;
  escolas: { school: string; qty: number; supplier: string | null }[];
}
interface DetailGuide {
  school: string; number: number; isSupplement: boolean; reason: string | null;
  confirmed: boolean; confirmedAt: string | null; route: string | null;
  items: { product: string; qty: number; unit: string }[];
}
interface DetailOrder {
  supplier: string; version: number; generatedAt: string;
  items: { product: string; qty: number; unit: string }[];
}
interface WeekDetail {
  week: LiveWeek;
  progresso: { escolasCom: number; totalEscolas: number; totalItens: number };
  escolas: DetailSchool[];
  porItem: DetailPorItem[];
  guias: { total: number; confirmadas: number; suplementares: number; porEscola: DetailGuide[] };
  pedidos: DetailOrder[];
}

const STATUS: Record<string, { txt: string; dot: string; row: string; badge: string; line: string }> = {
  ABERTA: {
    txt: "em lançamento", dot: "bg-amber-500",
    row: "hover:bg-amber-500/5 border-l-amber-500",
    badge: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    line: "border-l-amber-500",
  },
  FECHADA: {
    txt: "fechada", dot: "bg-primary",
    row: "hover:bg-primary/5 border-l-primary",
    badge: "bg-primary/15 text-primary",
    line: "border-l-primary",
  },
  ENVIADA: {
    txt: "enviada", dot: "bg-emerald-600",
    row: "hover:bg-emerald-600/5 border-l-emerald-600",
    badge: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
    line: "border-l-emerald-600",
  },
};
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const DIAS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// busca sem acento — "melao" acha "Melão"
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// v0.18 — agrupa itens por categoria PRESERVANDO a ordem que veio do servidor
// (a mesma da grade de lançamento: catOrder do Adm → adminOrder → nome);
// faixas vazias não existem — a lista já vem só com o que foi pedido
function groupByCat<T extends { category: string }>(items: T[]): [string, T[]][] {
  const out: [string, T[]][] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (last && last[0] === it.category) last[1].push(it);
    else out.push([it.category, [it]]);
  }
  return out;
}

// contagem regressiva até o fechamento — o mesmo instante que o servidor usa
// para marcar atraso; arredonda para baixo ("2d 5h" segue 2d até virar 3d)
function countdown(closeDue: string): { txt: string; cls: string } {
  const ms = new Date(closeDue).getTime() - Date.now();
  const abs = Math.abs(ms);
  const d = Math.floor(abs / 86400000);
  const h = Math.floor((abs % 86400000) / 3600000);
  const rel = d >= 1 ? `${d}d ${h}h` : h >= 1 ? `${h}h` : "menos de 1h";
  return ms >= 0
    ? { txt: `fecha em ${rel}`, cls: "bg-amber-500/15 text-amber-700 dark:text-amber-400" }
    : { txt: `fechamento atrasado há ${rel}`, cls: "bg-destructive/15 text-destructive" };
}

// ─── tags de origem (quem entrega) ───────────────────────────────────────────
const TAG_TONES = {
  cd: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  ok: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  wait: "bg-muted text-muted-foreground",
} as const;

function Tag({ tone, icon: Ic, children }: { tone: keyof typeof TAG_TONES; icon: React.ElementType; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-[11px] leading-none px-1.5 py-1 rounded-md shrink-0 max-w-[11rem]", TAG_TONES[tone])}>
      <Ic className="w-3 h-3 shrink-0" />
      <span className="truncate">{children}</span>
    </span>
  );
}

// quem entrega um item numa escola (aba Por escola) / numa escola de um item
function SupplierTag({ supplier, cd }: { supplier: string | null; cd: boolean }) {
  if (cd) return <Tag tone="cd" icon={Warehouse}>CD</Tag>;
  if (supplier) return <Tag tone="ok" icon={Truck}>{supplier}</Tag>;
  return <Tag tone="wait" icon={Clock}>a distribuir</Tag>;
}

// origem de um item no resumo (aba Por item)
function ItemOriginTag({ it }: { it: DetailPorItem }) {
  if (it.cd) return <Tag tone="cd" icon={Warehouse}>CD</Tag>;
  const sups = new Set(it.escolas.map((e) => e.supplier).filter((s): s is string => !!s));
  if (sups.size === 0) return <Tag tone="wait" icon={Clock}>aguardando distribuição</Tag>;
  if (sups.size === 1) return <Tag tone="ok" icon={Truck}>{[...sups][0]}</Tag>;
  return <Tag tone="ok" icon={Truck}>{sups.size} fornecedores</Tag>;
}

function EmptyHint({ q }: { q: string }) {
  return (
    <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
      {q ? (
        <span>Nada encontrado para <span className="font-medium text-foreground">“{q}”</span> nesta semana.</span>
      ) : "Nenhum registro nesta semana."}
    </div>
  );
}

// ─── v0.30 — pipeline da semana: as 4 etapas do fluxo em tile clicável ──────
interface PStep {
  key: string; n: number; label: string; icon: React.ElementType;
  state: "done" | "active" | "todo";
  meta: React.ReactNode;
  onClick?: () => void;
  bar?: number; // 0-100 (mini barra de progresso dentro da etapa)
}

function PipelineStep({ s }: { s: PStep }) {
  const clickable = !!s.onClick;
  const inner = (
    <>
      <div className="flex items-center gap-2.5">
        <span className={cn(
          "w-7 h-7 rounded-lg grid place-items-center shrink-0 transition-colors",
          s.state === "done" && "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
          s.state === "active" && "bg-primary text-primary-foreground",
          s.state === "todo" && "bg-muted text-muted-foreground",
        )}>
          <s.icon className="w-4 h-4" />
        </span>
        <span className="min-w-0">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground leading-none">
            {s.n} · {s.label}
          </span>
          <span className="block text-xs font-semibold mt-1 truncate">{s.meta}</span>
        </span>
        <span className="ml-auto shrink-0">
          {s.state === "done" && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
          {s.state === "active" && (
            <span className="relative flex w-2.5 h-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-50" />
              <span className="relative inline-flex rounded-full w-2.5 h-2.5 bg-primary" />
            </span>
          )}
          {s.state === "todo" && clickable && <ChevronRight className="w-4 h-4 text-muted-foreground" />}
        </span>
      </div>
      {s.bar !== undefined && <Progress value={s.bar} className="h-1.5 mt-2.5" />}
    </>
  );
  const cls = cn(
    "relative rounded-xl border p-3 text-left transition-all block w-full",
    s.state === "done" && "border-emerald-600/25 bg-emerald-600/[0.05]",
    s.state === "active" && "border-primary/35 bg-primary/[0.05] shadow-soft",
    s.state === "todo" && "border-dashed border-border/80 opacity-70",
    clickable && "hover:-translate-y-0.5 hover:shadow-soft cursor-pointer",
  );
  return clickable ? <button className={cls} onClick={s.onClick}>{inner}</button> : <div className={cls}>{inner}</div>;
}

export function DashboardView() {
  const me = useApp((s) => s.me);
  const setView = useApp((s) => s.setView);
  const setWeek = useApp((s) => s.setWeek);
  const bumpWeeks = useApp((s) => s.bumpWeeks);

  const [data, setData] = useState<DashboardData | null>(null);
  const [monthCursor, setMonthCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [detail, setDetail] = useState<WeekDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [heroCloseOpen, setHeroCloseOpen] = useState(false);
  const [q, setQ] = useState("");

  useEffect(() => {
    let alive = true;
    api<DashboardData>("/api/dashboard")
      .then((d) => { if (alive) setData(d); })
      .catch((e) => toast.error((e as Error).message));
    return () => { alive = false; };
  }, []);

  // linhas do calendário: segundas cuja SEMANA intersecta o mês visível.
  // a semana é casada por INTERVALO (segunda..domingo da linha), não pela data
  // exata — semanas deslocadas (ex.: início na terça por recesso) pertencem à
  // linha da segunda em que caem, e o chip mostra o rótulo REAL delas.
  const monthRows = useMemo(() => {
    const first = monthCursor;
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const dow1 = (first.getDay() + 6) % 7; // 0 = segunda
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - dow1);
    const dowL = (lastDay.getDay() + 6) % 7;
    const end = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() - dowL);
    const weeks = data?.weeks ?? [];
    const rows: { monday: Date; week: LiveWeek | null }[] = [];
    for (let d = new Date(start); d.getTime() <= end.getTime(); d.setDate(d.getDate() + 7)) {
      const monday = new Date(d);
      const lo = monday.getTime();
      const hi = lo + 6 * 86400000;
      // dateOnly: startDate vem à meia-noite UTC — ler como data de calendário,
      // senão no fuso do Brasil a semana cai na linha anterior e "desaparece"
      const week = weeks.find((w) => {
        const t = dateOnly(w.startDate).getTime();
        return t >= lo && t <= hi;
      }) ?? null;
      rows.push({ monday, week });
    }
    return rows;
  }, [monthCursor, data]);

  const today = new Date();
  const todayIso = iso(today);

  // v0.18 — próximas semanas do card lateral (início estritamente futuro: a
  // de hoje é a do card de abertura). useMemo ANTES de qualquer early return —
  // hook depois do if(!data) muda a ordem entre renders e derruba a árvore
  // inteira ("Rendered more hooks than during the previous render")
  const proximas = useMemo(() => {
    const t0 = new Date();
    t0.setHours(0, 0, 0, 0);
    return (data?.weeks ?? [])
      .filter((x) => dateOnly(x.startDate).getTime() > t0.getTime())
      .slice(0, 4);
  }, [data]);

  const openWeek = async (w: LiveWeek) => {
    try {
      const d = await api<WeekDetail>(`/api/dashboard?weekId=${w.id}`);
      setDetail(d);
      setQ("");
      setDetailOpen(true);
    } catch (e) { toast.error((e as Error).message); }
  };

  const goWeek = (w: LiveWeek, view: "lancamento" | "distribuicao" | "impressos") => {
    setWeek(w.id, w.label);
    setView(view);
  };

  if (!data) {
    // v0.30 — skeleton no lugar do spinner: o desenho da tela já aparece
    return (
      <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-28 rounded-xl border-l-4" />
        <Skeleton className="h-96 rounded-xl" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      </div>
    );
  }

  const w = detail?.week;
  const st = w ? STATUS[w.status] ?? STATUS.ABERTA : null;

  // v0.18 — semana em andamento (card de abertura)
  const hero = data.atual;
  const heroSt = hero ? STATUS[hero.status] ?? STATUS.ABERTA : null;

  // v0.30 — etapas da pipeline: o fluxo da semana em 4 tiles clicáveis
  // (lançamento → fechamento → distribuição → despacho do CD)
  const cd = hero && hero.status === "ABERTA" ? countdown(hero.closeDue) : null;
  const steps: PStep[] = hero ? [
    {
      key: "lancamento", n: 1, label: "Lançamento", icon: PencilLine,
      state: hero.status === "ABERTA" ? "active" : "done",
      meta: hero.progresso ? `${hero.progresso.escolasCom}/${hero.progresso.totalEscolas} escolas` : "grade da semana",
      bar: hero.status === "ABERTA" && hero.progresso && hero.progresso.totalEscolas
        ? (hero.progresso.escolasCom / hero.progresso.totalEscolas) * 100
        : undefined,
      onClick: () => goWeek(hero, "lancamento"),
    },
    {
      key: "fechamento", n: 2, label: "Fechamento", icon: Lock,
      state: hero.status === "ABERTA" ? "todo" : "done",
      meta: cd ? cd.txt : `fechada · fecha ${fmtBR(dateOnly(hero.closeDue))}`,
      onClick: hero.status === "ABERTA" && me?.role === "ADMIN" ? () => setHeroCloseOpen(true) : undefined,
    },
    {
      key: "distribuicao", n: 3, label: "Distribuição", icon: Split,
      state: hero.status === "FECHADA" ? "active" : hero.status === "ENVIADA" ? "done" : "todo",
      meta: hero.status === "FECHADA"
        ? (me?.role === "ADMIN" ? "definir a divisão" : "com o Adm")
        : hero.status === "ENVIADA" ? "divisão enviada" : "após o fechamento",
      onClick: hero.status === "FECHADA" && me?.role === "ADMIN" ? () => goWeek(hero, "distribuicao") : undefined,
    },
    {
      key: "despacho", n: 4, label: "Despacho CD", icon: Truck,
      state: hero.status === "ENVIADA" ? (hero.guiasPend && hero.guiasPend > 0 ? "active" : "done") : "todo",
      meta: hero.status === "ENVIADA"
        ? (hero.guiasPend && hero.guiasPend > 0 ? `${hero.guiasPend} guias a confirmar` : "guias confirmadas")
        : "guias do CD",
      onClick: hero.status === "ENVIADA" ? () => goWeek(hero, "impressos") : undefined,
    },
  ] : [];

  // filtro de busca (sem acento) — alimenta as três abas do detalhe
  const nq = norm(q.trim());
  const hasQ = nq.length > 0;

  // listas pós-filtro (por escola / por item / entregas)
  const escolasVis = detail
    ? detail.escolas.filter((s) =>
        !hasQ ||
        norm(s.name).includes(nq) ||
        s.items.some((it) => norm(it.product).includes(nq) || (it.supplier && norm(it.supplier).includes(nq))))
    : [];
  const itensVis = detail
    ? detail.porItem.filter((it) =>
        !hasQ ||
        norm(it.name).includes(nq) ||
        it.escolas.some((e) => norm(e.school).includes(nq) || (e.supplier && norm(e.supplier).includes(nq))))
    : [];
  const pedidosVis = detail
    ? detail.pedidos.filter((o) =>
        !hasQ || norm(o.supplier).includes(nq) || o.items.some((i) => norm(i.product).includes(nq)))
    : [];
  const guiasVis = detail
    ? [...detail.guias.porEscola]
        .sort((a, b) => Number(a.confirmed) - Number(b.confirmed)) // pendentes primeiro
        .filter((g) => !hasQ || norm(g.school).includes(nq) || g.items.some((i) => norm(i.product).includes(nq)))
    : [];

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Iniciar</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {hero
            ? `${me?.name?.split(" ")[0] ?? "Olá"}, o fluxo da semana está na pipeline abaixo — o calendário é a referência completa.`
            : `${me?.name?.split(" ")[0] ?? "Olá"}, clique numa semana para conferir o pedido — item por item, quem entrega e o que ainda falta chegar.`}
        </p>
      </div>

      {/* ── PIPELINE DA SEMANA (v0.30 — compacta, o fluxo em 4 etapas) ── */}
      {hero && heroSt ? (
        <Card className={cn("border-l-4", heroSt.line)}>
          <CardContent className="p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", heroSt.dot)} />
              <h2 className="text-base font-bold tracking-tight leading-none">{hero.label}</h2>
              <Badge variant="secondary" className={heroSt.badge}>{heroSt.txt}</Badge>
              {hero.status === "ABERTA" && cd && (
                <span className={cn("text-[11px] font-bold px-2 py-1 rounded-md tabular-nums shrink-0", cd.cls)}>
                  {cd.txt}
                </span>
              )}
              <span className="ml-auto flex items-center gap-3">
                <span className="hidden md:flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> fecha {fmtBR(dateOnly(hero.closeDue))}</span>
                  <span className="flex items-center gap-1"><Truck className="w-3.5 h-3.5" /> vans {hero.dispatchFrom ? `${fmtBR(dateOnly(hero.dispatchFrom))} e ${fmtBR(dateOnly(hero.dispatchTo ?? hero.dispatchFrom))}` : "—"}</span>
                  <span className="flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> consumo {hero.deliveryDate ? fmtBR(dateOnly(hero.deliveryDate)) : "—"}</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => openWeek(hero)}>
                  Detalhes <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              </span>
            </div>
            {hero.note && <p className="text-xs text-amber-600 dark:text-amber-400">📍 {hero.note}</p>}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              {steps.map((s) => <PipelineStep key={s.key} s={s} />)}
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-4 text-sm text-muted-foreground">
            Nenhuma semana no horizonte — {me?.role === "ADMIN" ? "gere o calendário do ano em Cadastros." : "aguardando o Adm preparar o calendário do ano."}
          </CardContent>
        </Card>
      )}

      {/* ── CALENDÁRIO INTERATIVO — evidência principal (v0.30: largura total) ── */}
        <Card className="overflow-hidden shadow-soft">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-primary" />
              <CardTitle className="text-base">
                {MESES[monthCursor.getMonth()]} {monthCursor.getFullYear()}
              </CardTitle>
              <div className="ml-auto flex items-center gap-1">
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0"
                  onClick={() => setMonthCursor(new Date(monthCursor.getFullYear(), monthCursor.getMonth() - 1, 1))}>
                  <ArrowLeft className="w-4 h-4" />
                </Button>
                <Button size="sm" variant="outline" className="h-8"
                  onClick={() => { const d = new Date(); setMonthCursor(new Date(d.getFullYear(), d.getMonth(), 1)); }}>
                  hoje
                </Button>
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0"
                  onClick={() => setMonthCursor(new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1))}>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`${monthCursor.getFullYear()}-${monthCursor.getMonth()}`}
                initial={{ opacity: 0, x: 14 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -14 }}
                transition={{ duration: 0.18 }}
              >
                {/* cabeçalho dos dias */}
                <div className="grid grid-cols-[112px_repeat(7,1fr)] text-[11px] font-semibold uppercase tracking-wide text-muted-foreground border-b bg-muted/40">
                  <div className="px-2 py-1.5">semana</div>
                  {DIAS.map((d) => <div key={d} className="px-2 py-1.5 text-center border-l">{d}</div>)}
                </div>

                {monthRows.map(({ monday, week }) => {
                  const ws = week ? STATUS[week.status] ?? STATUS.ABERTA : null;
                  const days = Array.from({ length: 7 }, (_, i) => {
                    const d = new Date(monday);
                    d.setDate(d.getDate() + i);
                    return d;
                  });
                  const isTodayWeek = days.some((d) => iso(d) === todayIso);
                  const startIso = week ? iso(dateOnly(week.startDate)) : null;
                  const shifted = week ? dateOnly(week.startDate).getDay() !== 1 : false;
                  return (
                    <div
                      key={iso(monday)}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (week) openWeek(week);
                        else toast.info("Nenhuma semana registrada nesta data — o calendário do ano é gerado em Cadastros.");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          if (week) openWeek(week);
                          else toast.info("Nenhuma semana registrada nesta data — o calendário do ano é gerado em Cadastros.");
                        }
                      }}
                      className={cn(
                        "grid grid-cols-[112px_repeat(7,1fr)] border-b border-l-4 transition-colors cursor-pointer",
                        week
                          ? cn("border-l-transparent", ws?.row, isTodayWeek && "bg-muted/40")
                          : "opacity-40 border-l-transparent hover:opacity-75"
                      )}
                    >
                      {/* chip da semana — rótulo REAL (igual ao seletor do topo) */}
                      <div className="px-2 py-2 flex items-center gap-1.5 border-r min-w-0">
                        <span className={cn("w-2 h-2 rounded-full shrink-0", ws?.dot ?? "bg-muted-foreground/30")} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            <span className="text-sm font-bold leading-none">
                              {week ? fmtBR(week.startDate) : fmtBR(monday)}
                            </span>
                            {shifted && (
                              <span
                                title={week?.note ?? "início da semana deslocado"}
                                className="text-amber-600 dark:text-amber-400"
                              >
                                <CalendarClock className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate">
                            {week ? ws?.txt ?? week.status : "sem registro"}
                          </div>
                        </div>
                      </div>
                      {/* dias */}
                      {days.map((d, i) => {
                        const weekend = i >= 5;
                        const isToday = iso(d) === todayIso;
                        const isStart = shifted && startIso === iso(d);
                        return (
                          <div
                            key={i}
                            className={cn(
                              "min-h-[4.25rem] px-1.5 py-1.5 border-l text-xs",
                              weekend && "bg-muted/20",
                              week && !weekend && ws?.dot === "bg-amber-500" && "bg-amber-500/[0.04]",
                              week && !weekend && ws?.dot === "bg-primary" && "bg-primary/[0.04]",
                              week && !weekend && ws?.dot === "bg-emerald-600" && "bg-emerald-600/[0.04]",
                              d.getMonth() !== monthCursor.getMonth() && "opacity-30"
                            )}
                          >
                            <span className={cn(
                              "inline-grid place-items-center w-7 h-7 rounded-full tabular-nums text-[13px]",
                              isToday && "bg-primary text-primary-foreground font-bold",
                              isStart && "ring-1 ring-amber-500/70 font-bold text-amber-700 dark:text-amber-400"
                            )}>
                              {d.getDate()}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </motion.div>
            </AnimatePresence>
            <div className="flex flex-wrap items-center gap-4 px-4 py-2.5 text-[11px] text-muted-foreground border-t bg-muted/30">
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-amber-500" /> em lançamento</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-primary" /> fechada</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-emerald-600" /> enviada/despachada</span>
              <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400"><CalendarClock className="w-3 h-3" /> início deslocado</span>
              <span className="ml-auto">clique para conferir — ou lançar, se aberta</span>
            </div>
          </CardContent>
        </Card>

        {/* ── LATERAL EM LINHA: pendências · próximas semanas · estoque ── */}
        <div className="grid gap-4 md:grid-cols-3 items-start mt-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Pendências</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {data.pendencias.length === 0 && (
                <p className="text-sm text-muted-foreground">Nada pendente. Tudo no lugar. 🌿</p>
              )}
              {data.pendencias.map((p, i) => (
                <button
                  key={i}
                  onClick={() => {
                    const wk = data.weeks.find((x) => x.id === p.weekId);
                    if (wk) goWeek(wk, p.kind === "lancamento" ? "lancamento" : p.kind === "distribuir" ? "distribuicao" : "impressos");
                  }}
                  className="w-full flex items-center gap-3 text-left rounded-lg border px-3 py-2.5 hover:bg-accent/50 transition-colors text-sm"
                >
                  {p.kind === "lancamento" && <PencilLine className="w-4 h-4 text-amber-600 shrink-0" />}
                  {p.kind === "distribuir" && <Split className="w-4 h-4 text-primary shrink-0" />}
                  {p.kind === "despacho" && <Truck className="w-4 h-4 text-emerald-600 shrink-0" />}
                  <span className="flex-1">{p.label}</span>
                  <ArrowRight className="w-4 h-4 text-muted-foreground" />
                </button>
              ))}
            </CardContent>
          </Card>

          {/* v0.18 — o lugar do "Sistema de contratos" (placeholder estático
              desde a v0.1) agora mostra o que vem DEPOIS da semana em andamento:
              prazos das próximas semanas; um clique abre a conferência */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2"><CalendarClock className="w-4 h-4" /> Próximas semanas</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              {proximas.length === 0 && (
                <p className="text-sm text-muted-foreground">Nada marcado à frente — o calendário do ano é gerado em Cadastros.</p>
              )}
              {proximas.map((x) => {
                const xs = STATUS[x.status] ?? STATUS.ABERTA;
                return (
                  <button
                    key={x.id}
                    onClick={() => openWeek(x)}
                    className="w-full flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-accent/50 transition-colors text-sm"
                  >
                    <span className={cn("w-2 h-2 rounded-full shrink-0", xs.dot)} />
                    <span className="font-medium tabular-nums">{fmtBR(x.startDate)}</span>
                    <span className="text-[11px] text-muted-foreground">{xs.txt}</span>
                    <span className="ml-auto text-[11px] text-muted-foreground tabular-nums shrink-0">
                      fecha {fmtBR(dateOnly(x.closeDue))}
                    </span>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2"><Boxes className="w-4 h-4" /> Estoque CD</CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-1.5">
              {data.estoqueAlertas.length === 0 ? (
                <p className="text-muted-foreground">Disponível positivo em todos os itens.</p>
              ) : (
                data.estoqueAlertas.map((a) => (
                  <div key={a.name} className="flex items-center gap-2 text-sm">
                    <AlertTriangle className="w-3.5 h-3.5 text-destructive shrink-0" />
                    <span className="flex-1">{a.name}</span>
                    <span className="font-semibold text-destructive">
                      {a.available < 0 ? `${a.available.toLocaleString("pt-BR")} ${a.unit} (a cobrir)` : "esgotado"}
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
      </div>

      {/* ── SHEET: detalhe da semana ─────────────────────────────── */}
      <Sheet open={detailOpen} onOpenChange={(o) => { setDetailOpen(o); if (!o) setDetail(null); }}>
        <SheetContent className="w-full sm:max-w-xl p-0 flex flex-col">
          {w && st && detail && (
            <>
              <SheetHeader className="px-5 pt-5 pb-3 border-b shrink-0">
                <div className="flex items-center gap-2">
                  <SheetTitle className="text-xl">{w.label}</SheetTitle>
                  <Badge variant="secondary" className={st.badge}>{st.txt}</Badge>
                </div>
                <SheetDescription className="flex flex-wrap gap-x-4 gap-y-1">
                  <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> fecha {fmtBR(dateOnly(w.closeDue))}</span>
                  <span className="flex items-center gap-1"><Truck className="w-3.5 h-3.5" /> vans {w.dispatchFrom ? `${fmtBR(dateOnly(w.dispatchFrom))} e ${fmtBR(dateOnly(w.dispatchTo ?? w.dispatchFrom))}` : "—"}</span>
                  <span className="flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> consumo {w.deliveryDate ? fmtBR(dateOnly(w.deliveryDate)) : "—"}</span>
                </SheetDescription>
                {w.note && <p className="text-xs text-amber-600 dark:text-amber-400">📍 {w.note}</p>}
              </SheetHeader>

              {/* progresso + busca */}
              <div className="px-5 pt-4 pb-3 border-b space-y-3 shrink-0">
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-semibold">Lançamento</span>
                    <span className="text-muted-foreground tabular-nums text-xs">
                      {detail.progresso.escolasCom}/{detail.progresso.totalEscolas} escolas lançaram · {detail.progresso.totalItens} itens
                    </span>
                  </div>
                  <Progress value={detail.progresso.totalEscolas ? (detail.progresso.escolasCom / detail.progresso.totalEscolas) * 100 : 0} className="h-2" />
                </div>
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Buscar por item, escola ou fornecedor…"
                    className="pl-8 pr-8 h-9"
                  />
                  {q && (
                    <button
                      onClick={() => setQ("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      title="Limpar busca"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* abas */}
              <div className="flex-1 min-h-0 overflow-y-auto thin-scroll px-5 pt-3 pb-4">
                <Tabs defaultValue="escola">
                  <TabsList className="w-full mb-3">
                    <TabsTrigger value="escola" className="flex-1">Por escola</TabsTrigger>
                    <TabsTrigger value="item" className="flex-1">Por item</TabsTrigger>
                    <TabsTrigger value="entregas" className="flex-1">Entregas</TabsTrigger>
                  </TabsList>

                  {/* ── Por escola ─────────────────────────────── */}
                  <TabsContent value="escola" className="mt-1 space-y-2">
                    {escolasVis.length === 0 ? <EmptyHint q={q} /> : escolasVis.map((s) => {
                      const nameHit = hasQ && norm(s.name).includes(nq);
                      const items = !hasQ || nameHit
                        ? s.items
                        : s.items.filter((it) => norm(it.product).includes(nq) || (it.supplier && norm(it.supplier).includes(nq)));
                      return (
                        <Collapsible key={s.schoolId}>
                          <div className={cn("rounded-lg border px-3 py-2", s.itens === 0 && "opacity-60")}>
                            <CollapsibleTrigger className="w-full flex items-center gap-2 text-left">
                              <School className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                              <span className="font-medium text-sm truncate">{s.name}</span>
                              <span className="ml-auto text-[11px] text-muted-foreground tabular-nums shrink-0">
                                {s.itens > 0 ? `${s.items.length} itens` : "sem lançamento"}
                              </span>
                              {s.qty > 0 && <span className="text-xs tabular-nums font-semibold shrink-0">{fmtQty(s.qty)}</span>}
                              <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              {s.itens === 0 ? (
                                <p className="pt-2 text-xs text-muted-foreground">Nenhum pedido lançado para esta escola nesta semana.</p>
                              ) : (
                                /* v0.18 — mesma organização da grade de lançamento:
                                   faixa de categoria (ordem do Cadastros) e, por
                                   baixo, os itens na ordem que a escola digitou */
                                <div className="pt-2 mt-2 border-t">
                                  {groupByCat(items).map(([cat, its]) => (
                                    <Fragment key={cat}>
                                      <div className="pt-2.5 pb-1 px-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                        {cat}
                                      </div>
                                      <div className="divide-y">
                                        {its.map((it) => (
                                          <div key={it.product} className="flex items-center gap-2 py-1.5 text-xs">
                                            <span className="flex-1 truncate">{it.product}</span>
                                            <SupplierTag supplier={it.supplier} cd={it.cd} />
                                            <span className="tabular-nums shrink-0 font-medium">{fmtQty(it.qty)} {it.unit}</span>
                                          </div>
                                        ))}
                                      </div>
                                    </Fragment>
                                  ))}
                                </div>
                              )}
                            </CollapsibleContent>
                          </div>
                        </Collapsible>
                      );
                    })}
                  </TabsContent>

                  {/* ── Por item ────────────────────────────────── */}
                  <TabsContent value="item" className="mt-1 space-y-2">
                    {itensVis.length === 0 ? <EmptyHint q={q} /> : groupByCat(itensVis).map(([cat, its]) => (
                      <Fragment key={cat}>
                        <div className="pt-1.5 px-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{cat}</div>
                        {its.map((it) => {
                          const nameHit = hasQ && norm(it.name).includes(nq);
                          const schs = !hasQ || nameHit
                            ? it.escolas
                            : it.escolas.filter((e) => norm(e.school).includes(nq) || (e.supplier && norm(e.supplier).includes(nq)));
                          return (
                            <Collapsible key={it.productId}>
                              <div className="rounded-lg border px-3 py-2">
                                <CollapsibleTrigger className="w-full flex items-center gap-2 text-left">
                                  <Package className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                  <span className="font-medium text-sm truncate">{it.name}</span>
                                  <span className="ml-auto shrink-0"><ItemOriginTag it={it} /></span>
                                  <span className="text-xs tabular-nums font-semibold shrink-0">{fmtQty(it.qty)} {it.unit}</span>
                                  <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                                </CollapsibleTrigger>
                                <CollapsibleContent>
                                  <div className="pt-2 mt-2 border-t divide-y">
                                    {schs.map((e) => (
                                      <div key={e.school} className="flex items-center gap-2 py-1.5 text-xs">
                                        <span className="flex-1 truncate">{e.school}</span>
                                        {!it.cd && <SupplierTag supplier={e.supplier} cd={false} />}
                                        <span className="tabular-nums shrink-0 font-medium">{fmtQty(e.qty)} {it.unit}</span>
                                      </div>
                                    ))}
                                  </div>
                                </CollapsibleContent>
                              </div>
                            </Collapsible>
                          );
                        })}
                      </Fragment>
                    ))}
                  </TabsContent>

                  {/* ── Entregas ────────────────────────────────── */}
                  <TabsContent value="entregas" className="mt-1 space-y-4">
                    {detail.pedidos.length === 0 && detail.guias.total === 0 && (
                      <p className="text-sm text-muted-foreground leading-relaxed">
                        Pedidos aos fornecedores e guias do CD são gerados quando a semana é enviada (fechamento → distribuição → envio).
                      </p>
                    )}
                    {pedidosVis.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-sm font-semibold">Pedidos aos fornecedores</div>
                        {pedidosVis.map((o) => (
                          <Collapsible key={`${o.supplier}-${o.version}`}>
                            <div className="rounded-lg border px-3 py-2">
                              <CollapsibleTrigger className="w-full flex items-center gap-2 text-left">
                                <Truck className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                <span className="font-medium text-sm truncate">{o.supplier}</span>
                                {o.version > 1 && (
                                  <Badge variant="secondary" className="text-[10px] h-5 shrink-0">REV {o.version}</Badge>
                                )}
                                <span className="ml-auto text-[11px] text-muted-foreground tabular-nums shrink-0">
                                  {o.items.length} itens · {fmtBR(o.generatedAt)}
                                </span>
                                <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                <div className="pt-2 mt-2 border-t divide-y">
                                  {o.items.map((i) => (
                                    <div key={i.product} className="flex justify-between gap-2 py-1.5 text-xs">
                                      <span className="truncate">{i.product}</span>
                                      <span className="tabular-nums font-medium shrink-0">{fmtQty(i.qty)} {i.unit}</span>
                                    </div>
                                  ))}
                                </div>
                              </CollapsibleContent>
                            </div>
                          </Collapsible>
                        ))}
                      </div>
                    )}
                    {guiasVis.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-sm font-semibold">Guias do CD → escolas (estocáveis)</div>
                        {guiasVis.map((g) => (
                          <Collapsible key={`${g.school}-${g.number}`}>
                            <div className={cn("rounded-lg border px-3 py-2", g.confirmed ? "opacity-70" : "border-amber-500/40")}>
                              <CollapsibleTrigger className="w-full flex items-center gap-2 text-left">
                                {g.confirmed
                                  ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                  : <Clock className="w-4 h-4 text-amber-600 shrink-0" />}
                                <span className="font-medium text-sm truncate">{g.school}</span>
                                {g.isSupplement && (
                                  <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400 text-[10px] h-5 shrink-0">suplementar</Badge>
                                )}
                                <span className={cn("ml-auto text-[11px] tabular-nums shrink-0", g.confirmed ? "text-muted-foreground" : "font-semibold text-amber-700 dark:text-amber-400")}>
                                  {g.confirmed ? `entregue ${g.confirmedAt ? fmtBR(g.confirmedAt) : ""}` : "a confirmar"}
                                </span>
                                <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                {g.reason && <p className="pt-2 text-xs italic text-muted-foreground">motivo: {g.reason}</p>}
                                <div className="pt-2 mt-2 border-t divide-y">
                                  {g.items.map((i) => (
                                    <div key={i.product} className="flex justify-between gap-2 py-1.5 text-xs">
                                      <span className="truncate">{i.product}</span>
                                      <span className="tabular-nums font-medium shrink-0">{fmtQty(i.qty)} {i.unit}</span>
                                    </div>
                                  ))}
                                </div>
                              </CollapsibleContent>
                            </div>
                          </Collapsible>
                        ))}
                      </div>
                    )}
                  </TabsContent>
                </Tabs>
              </div>

              {/* ações */}
              <div className="border-t px-5 py-3 flex flex-wrap gap-2 bg-muted/30 shrink-0">
                {w.status === "ABERTA" && (
                  <Button size="sm" onClick={() => { goWeek(w, "lancamento"); setDetailOpen(false); }}>
                    <PencilLine className="w-3.5 h-3.5" /> Lançar / conferir
                  </Button>
                )}
                {w.status === "ABERTA" && me?.role === "ADMIN" && (
                  <Button size="sm" variant="outline" onClick={() => setCloseOpen(true)}>
                    <Lock className="w-3.5 h-3.5" /> Fechar semana
                  </Button>
                )}
                {w.status === "FECHADA" && me?.role === "ADMIN" && (
                  <Button size="sm" onClick={() => { goWeek(w, "distribuicao"); setDetailOpen(false); }}>
                    <Split className="w-3.5 h-3.5" /> Distribuir
                  </Button>
                )}
                {w.status === "ENVIADA" && (
                  <Button size="sm" variant="outline" onClick={() => { goWeek(w, "impressos"); setDetailOpen(false); }}>
                    <Printer className="w-3.5 h-3.5" /> Guias e pedidos
                  </Button>
                )}
                {/* v0.18 — a grade completa (produtos × escolas, mesma tela que a
                    escola digitou, agora em modo leitura) a um clique da conferência */}
                {(w.status === "FECHADA" || w.status === "ENVIADA") && (
                  <Button size="sm" variant="outline" onClick={() => { goWeek(w, "lancamento"); setDetailOpen(false); }}>
                    <PencilLine className="w-3.5 h-3.5" /> Ver grade
                  </Button>
                )}
                <Button
                  size="sm" variant="ghost" className="ml-auto"
                  onClick={() => { setWeek(w.id, w.label); setDetailOpen(false); }}
                >
                  Selecionar semana
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {detail && (
        <CloseWeekDialog
          weekId={detail.week.id}
          label={detail.week.label}
          open={closeOpen}
          onOpenChange={setCloseOpen}
          onClosed={() => {
            bumpWeeks();
            api<DashboardData>("/api/dashboard").then(setData).catch(() => void 0);
            openWeek(detail.week);
          }}
        />
      )}

      {/* v0.18 — fechamento direto do card "Semana em andamento" */}
      {hero && (
        <CloseWeekDialog
          weekId={hero.id}
          label={hero.label}
          open={heroCloseOpen}
          onOpenChange={setHeroCloseOpen}
          onClosed={() => {
            bumpWeeks();
            api<DashboardData>("/api/dashboard").then(setData).catch(() => void 0);
          }}
        />
      )}
    </div>
  );
}
