"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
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
import { CloseWeekDialog } from "@/components/close-week-dialog";
import {
  ArrowRight, ArrowLeft, AlertTriangle, Boxes, Truck, PencilLine, Split, Printer,
  CheckCircle2, Check, Clock, LoaderCircle, School, CalendarDays, CalendarClock, ChevronRight,
  Lock, Search, ShieldCheck, X, Warehouse,
} from "lucide-react";
import { PHASES, PHASE_ORDER, phaseOf } from "@/lib/phases";
import { isGestor } from "@/lib/roles";

interface LiveWeek {
  id: string; label: string; status: string; startDate: string; closeDue: string; closeLate: boolean;
  dispatchFrom: string | null; dispatchTo: string | null; deliveryDate: string | null; note: string | null;
  // v0.46 — histórico do ciclo (só o DETALHE da semana devolve; a lista não)
  closedAt?: string | null; closedBy?: string | null; sentAt?: string | null;
  // v0.56 — escolas com lançamento real numa semana ABERTA (null fora dela):
  // zero = o clique no calendário vai para a grade de lançamento
  escolasCom?: number | null;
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
  guias: { total: number; confirmadas: number; suplementares: number; porEscola: DetailGuide[] };
  pedidos: DetailOrder[];
}

// v0.31 — paleta de status por MATIZ (não por tom de verde): âmbar = em
// lançamento, AZUL = fechada (em distribuição), verde = enviada — as três
// fases ficam distinguíveis de relance no calendário e nos chips
const STATUS: Record<string, { txt: string; dot: string; row: string; badge: string; line: string }> = {
  ABERTA: {
    txt: "em lançamento", dot: "bg-amber-500",
    row: "hover:bg-amber-500/5 border-l-amber-500",
    badge: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    line: "border-l-amber-500",
  },
  FECHADA: {
    txt: "fechada · em distribuição", dot: "bg-sky-500",
    row: "hover:bg-sky-500/5 border-l-sky-500",
    badge: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
    line: "border-l-sky-500",
  },
  ENVIADA: {
    txt: "enviada · pedidos prontos", dot: "bg-emerald-600",
    row: "hover:bg-emerald-600/5 border-l-emerald-600",
    badge: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
    line: "border-l-emerald-600",
  },
};
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const DIAS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

// v0.56 — semana ABERTA em que nenhuma escola lançou: não há o que conferir.
// O clique no calendário leva à grade de lançamento em vez de abrir o preview
// vazio. (Só a LISTA de semanas traz escolasCom; objeto sem o campo — ex.: o
// `week` de um detalhe já aberto — nunca cai aqui.)
const semLancamento = (w: LiveWeek) => w.status === "ABERTA" && w.escolasCom === 0;
// rótulo da semana no calendário e nas listas
const weekTxt = (w: LiveWeek) => (semLancamento(w) ? "sem lançamento" : STATUS[w.status]?.txt ?? w.status);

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

// ─── v0.36 — visão "Fornecedores" ───────────────────────────────────────────
// Consolida os itens lançados das escolas por fornecedor: cada fornecedor, CD
// (estocáveis) e "A distribuir" (itens ainda sem destino), com a quantidade
// total de cada produto no pedido. Somar aqui é válido: mesmo produto, mesma
// unidade.
interface FornItem { product: string; unit: string; qty: number; category: string }
interface FornGroup { key: string; name: string; isCd: boolean; itens: FornItem[]; entregas: number }

function buildFornGroups(detail: WeekDetail): FornGroup[] {
  const map = new Map<string, FornGroup>();
  for (const s of detail.escolas) {
    for (const it of s.items) {
      const key = it.cd ? "CD" : it.supplier || "__adistribuir";
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          name: it.cd ? "CD (estocáveis)" : it.supplier || "A distribuir",
          isCd: it.cd,
          itens: [],
          entregas: 0,
        };
        map.set(key, g);
      }
      let p = g.itens.find((x) => x.product === it.product);
      if (!p) {
        p = { product: it.product, unit: it.unit, qty: 0, category: it.category };
        g.itens.push(p);
      }
      p.qty += it.qty;
      g.entregas++;
    }
  }
  // CD primeiro, fornecedores em ordem alfabética, "A distribuir" por último
  return [...map.values()].sort((a, b) => {
    if (a.isCd !== b.isCd) return a.isCd ? -1 : 1;
    if (a.key === "__adistribuir") return 1;
    if (b.key === "__adistribuir") return -1;
    return a.name.localeCompare(b.name, "pt-BR");
  });
}

// detalhe de uma escola no master-detalhe: mantém o formato de tabela
// aprovado na v0.34 (item × quem entrega × qtd em coluna fixa à direita)
function SchoolDetailPanel({ s, hasQ, nq }: { s: DetailSchool | null; hasQ: boolean; nq: string }) {
  if (!s) {
    return <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Nenhuma escola nesta semana.</div>;
  }
  const nameHit = hasQ && norm(s.name).includes(nq);
  const items = !hasQ || nameHit
    ? s.items
    : s.items.filter((it) => norm(it.product).includes(nq) || (it.supplier && norm(it.supplier).includes(nq)));
  return (
    <div className="rounded-lg border bg-card overflow-hidden">
      <div className="px-3 py-2.5 border-b flex items-center gap-2 flex-wrap">
        <School className="w-4 h-4 text-muted-foreground shrink-0" />
        <span className="font-semibold text-sm">{s.name}</span>
        {s.phase && (
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground bg-muted rounded px-1.5 py-0.5">
            {phaseOf(s.phase).label}
          </span>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
          {s.itens > 0 ? `${s.items.length} itens` : "sem lançamento"}
        </span>
      </div>
      {s.itens === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nenhum pedido lançado para esta escola nesta semana.</p>
      ) : items.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nenhum item desta escola casa com a busca.</p>
      ) : (
        <div className="px-3 py-2">
          <div className="flex items-center gap-2 pb-1 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
            <span className="flex-1">item</span>
            <span className="w-[84px] shrink-0 text-right">qtd</span>
          </div>
          {groupByCat(items).map(([cat, its]) => (
            <Fragment key={cat}>
              <div className="pt-2.5 pb-1 px-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{cat}</div>
              <div className="divide-y">
                {its.map((it) => (
                  <div key={it.product} className="flex items-center gap-2 py-1.5 text-xs transition-colors hover:bg-muted/60">
                    <span className="flex-1 min-w-0 truncate" title={it.product}>{it.product}</span>
                    <SupplierTag supplier={it.supplier} cd={it.cd} />
                    <span className="w-[84px] shrink-0 text-right tabular-nums font-medium whitespace-nowrap">{fmtQty(it.qty)} {it.unit}</span>
                  </div>
                ))}
              </div>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

// detalhe do fornecedor: o que ele deve entregar neste pedido consolidado
// (produto × quantidade total) e, no CD, as guias de entrega com status
function FornDetailPanel({ g, pedido, guias, hasQ, nq }: {
  g: FornGroup | null;
  pedido: DetailOrder | null;
  guias: DetailGuide[];
  hasQ: boolean;
  nq: string;
}) {
  if (!g) {
    return <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Nada para mostrar nesta semana.</div>;
  }
  const nameHit = hasQ && norm(g.name).includes(nq);
  const its = !hasQ || nameHit
    ? g.itens
    : g.itens.filter((p) => norm(p.product).includes(nq));
  const pendGuias = guias.filter((x) => !x.confirmed).length;
  return (
    <div className="rounded-lg border bg-card overflow-hidden">
      <div className="px-3 py-2.5 border-b flex items-center gap-2 flex-wrap">
        {g.isCd
          ? <Warehouse className="w-4 h-4 text-muted-foreground shrink-0" />
          : g.key === "__adistribuir"
            ? <Clock className="w-4 h-4 text-amber-600 shrink-0" />
            : <Truck className="w-4 h-4 text-muted-foreground shrink-0" />}
        <span className="font-semibold text-sm">{g.name}</span>
        {pedido && (
          <Badge variant="secondary" className="text-[10px] h-5 shrink-0">
            pedido gerado{pedido.version > 1 ? ` · REV ${pedido.version}` : ""}
          </Badge>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
          {g.itens.length} {g.itens.length === 1 ? "item" : "itens"} · {g.entregas} {g.entregas === 1 ? "linha" : "linhas"}
        </span>
      </div>
      {pedido && (
        <p className="px-3 pt-2 text-[11px] text-muted-foreground">
          Pedido formal gerado em {fmtBR(pedido.generatedAt)} · {pedido.items.length} {pedido.items.length === 1 ? "linha" : "linhas"}.
        </p>
      )}
      {its.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nada casa com a busca neste entregador.</p>
      ) : (
        <div className="px-3 py-2">
          <div className="flex items-center gap-2 pb-1 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
            <span className="flex-1">item</span>
            <span className="w-[84px] shrink-0 text-right">qtd total</span>
          </div>
          {groupByCat(its).map(([cat, list]) => (
            <Fragment key={cat}>
              <div className="pt-2.5 pb-1 px-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{cat}</div>
              <div className="divide-y">
                {list.map((p) => (
                  <div key={p.product} className="flex items-center gap-2 py-1.5 text-xs transition-colors hover:bg-muted/60">
                    <span className="flex-1 min-w-0 truncate" title={p.product}>{p.product}</span>
                    <span className="w-[84px] shrink-0 text-right tabular-nums font-semibold whitespace-nowrap">{fmtQty(p.qty)} {p.unit}</span>
                  </div>
                ))}
              </div>
            </Fragment>
          ))}
        </div>
      )}
      {g.isCd && (
        <div className="border-t px-3 py-2">
          <div className="flex items-center gap-1.5 pb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">guias de entrega (documento)</span>
            {guias.length > 0 && (
              <span className="ml-auto text-[11px] tabular-nums">
                {pendGuias > 0
                  ? <span className="text-amber-700 dark:text-amber-400">{pendGuias} a confirmar</span>
                  : <span className="text-emerald-700 dark:text-emerald-400">todas confirmadas</span>}
              </span>
            )}
          </div>
          {guias.length === 0 ? (
            <p className="text-xs text-muted-foreground">Guias são geradas quando a semana é enviada (fechamento → distribuição → envio).</p>
          ) : (
            <div className="divide-y">
              {guias.map((gd) => (
                <div key={`${gd.school}-${gd.number}`} className="flex items-center gap-2 py-1.5 text-xs">
                  {gd.confirmed
                    ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    : <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                  <span className="flex-1 min-w-0 truncate font-medium" title={gd.reason ?? undefined}>{gd.school}</span>
                  {gd.isSupplement && (
                    <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400 text-[10px] h-5 shrink-0">suplementar</Badge>
                  )}
                  <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                    guia {gd.number} · {gd.items.length} {gd.items.length === 1 ? "item" : "itens"}
                  </span>
                  <span className={cn("w-[84px] shrink-0 text-right text-[11px] tabular-nums", gd.confirmed ? "text-muted-foreground" : "font-semibold text-amber-700 dark:text-amber-400")}>
                    {gd.confirmed ? "entregue" : "a confirmar"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {g.key === "__adistribuir" && (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">
          Estes itens ainda não têm fornecedor definido — dependem da distribuição do CD.
        </p>
      )}
    </div>
  );
}

// ─── v0.30 — pipeline da semana: as 4 etapas do fluxo em tile clicável ──────
// v0.31 — tiles mais baixos (a meta é o calendário caber inteiro de primeira)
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
      <div className="flex items-center gap-2">
        <span className={cn(
          "w-7 h-7 rounded-md grid place-items-center shrink-0 transition-colors",
          s.state === "done" && "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
          s.state === "active" && "bg-primary text-primary-foreground",
          s.state === "todo" && "bg-muted text-muted-foreground",
        )}>
          <s.icon className="w-3.5 h-3.5" />
        </span>
        <span className="min-w-0">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground leading-none">
            {s.n} · {s.label}
          </span>
          <span className="block text-[11px] font-semibold mt-0.5 truncate">{s.meta}</span>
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
      {s.bar !== undefined && <Progress value={s.bar} className="h-1 mt-1.5" />}
    </>
  );
  const cls = cn(
    "relative rounded-lg border p-2.5 text-left transition-all block w-full",
    s.state === "done" && "border-emerald-600/25 bg-emerald-600/[0.05]",
    s.state === "active" && "border-primary/35 bg-primary/[0.05] shadow-soft",
    s.state === "todo" && "border-dashed border-border/80 opacity-70",
    clickable && "hover:-translate-y-0.5 hover:shadow-soft cursor-pointer",
  );
  return clickable ? <button className={cls} onClick={s.onClick}>{inner}</button> : <div className={cls}>{inner}</div>;
}

// ─── v0.31 — calendário reutilizável ─────────────────────────────────────────
// O MESMO componente vive nos dois modos: largura total na visão geral e rail
// compacto ao lado do preview da semana. O layoutId é o truque da animação:
// quando um modo desmonta e o outro monta no mesmo commit, o framer-motion
// "entrega" o elemento e ele desliza/encolhe de um lugar para o outro.
// v0.61 (D14) — tela estreita (<640px, o corte sm: do Tailwind). O calendário
// completo do Iniciar (rótulo de 112px + 7 colunas) pede ~399px e a coluna de
// domingo saía fora do cartão nos 356px úteis de um celular de 390px.
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const atualiza = () => setNarrow(mq.matches);
    atualiza();
    mq.addEventListener("change", atualiza);
    return () => mq.removeEventListener("change", atualiza);
  }, []);
  return narrow;
}

function CalendarCard({ rows, month, onNav, onToday, onOpen, focusId, compact, podeCadastros }: {
  rows: { monday: Date; week: LiveWeek | null }[];
  month: Date;
  onNav: (dir: 1 | -1) => void;
  onToday: () => void;
  onOpen: (w: LiveWeek) => void;
  focusId: string | null;
  compact: boolean;
  // v0.63 — a mensagem de calendário vazio citava "Cadastros", tela que o
  // Estoquista não tem (seção 3 do relatório). Quem não é gestor ouve
  // "gerado pelo Adm" no lugar.
  podeCadastros: boolean;
}) {
  const today = new Date();
  const todayIso = iso(today);
  // v0.61 (D14) — estreita OU compacto explícito: a variante compacta (rótulo
  // 92px, células baixas — a mesma das miniaturas) é o que cabe no celular.
  // O hook é chamado sempre (regra dos hooks); o compacto das miniaturas
  // continua valendo onde já valia.
  const estreita = useNarrow();
  const apertado = compact || estreita;
  // v0.32 — display:grid EXPLÍCITO junto do template de colunas: na v0.31 a
  // variável carregava só "grid-cols-[...]" e as linhas perdiam o display
  // grid — as 7 células empilhavam na vertical (bug do calendário esticado).
  // No modo compacto é a MESMA grade em miniatura: 7 colunas, células baixas.
  const grid = apertado
    ? "grid grid-cols-[92px_repeat(7,1fr)]"
    : "grid grid-cols-[112px_repeat(7,1fr)]";
  return (
    <motion.div
      layoutId="week-calendar"
      transition={{ layout: { type: "spring", stiffness: 260, damping: 30 } }}
      className="min-w-0"
    >
      <Card className={cn("overflow-hidden", !apertado && "shadow-soft")}>
        <CardHeader className={cn("pb-2", apertado && "px-3 pt-3 pb-1")}>
          <div className="flex items-center gap-2">
            <CalendarDays className={cn("text-primary", apertado ? "w-4 h-4" : "w-5 h-5")} />
            <CardTitle className={apertado ? "text-sm" : "text-base"}>
              {MESES[month.getMonth()]} {month.getFullYear()}
            </CardTitle>
            <div className="ml-auto flex items-center gap-1">
              <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => onNav(-1)}>
                <ArrowLeft className="w-4 h-4" />
              </Button>
              <Button size="sm" variant="outline" className="h-8" onClick={onToday}>hoje</Button>
              <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => onNav(1)}>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${month.getFullYear()}-${month.getMonth()}`}
              initial={{ opacity: 0, x: apertado ? -10 : 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: apertado ? 10 : -14 }}
              transition={{ duration: 0.18 }}
            >
              {/* cabeçalho dos dias — na miniatura, fonte menor e padding justo
                  para seg/ter/qua… não quebrarem linha (bug da v0.32) */}
              <div className={cn(grid, "font-semibold uppercase text-muted-foreground border-b bg-muted/40", apertado ? "text-[9px]" : "text-[11px] tracking-wide")}>
                <div className={cn("border-r", apertado ? "px-1 py-1 leading-none" : "px-2 py-1.5")}>semana</div>
                {DIAS.map((d) => <div key={d} className={cn("border-l text-center whitespace-nowrap", apertado ? "px-0.5 py-1 leading-none" : "px-2 py-1.5")}>{d}</div>)}
              </div>

              {rows.map(({ monday, week }) => {
                const ws = week ? STATUS[week.status] ?? STATUS.ABERTA : null;
                const days = Array.from({ length: 7 }, (_, i) => {
                  const d = new Date(monday);
                  d.setDate(d.getDate() + i);
                  return d;
                });
                const isTodayWeek = days.some((d) => iso(d) === todayIso);
                const startIso = week ? iso(dateOnly(week.startDate)) : null;
                const shifted = week ? dateOnly(week.startDate).getDay() !== 1 : false;
                const focused = !!week && focusId === week.id;
                return (
                  <div
                    key={iso(monday)}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (week) onOpen(week);
                      else toast.info(podeCadastros
                        ? "Nenhuma semana registrada nesta data — o calendário do ano é gerado em Cadastros."
                        : "Nenhuma semana registrada nesta data — o calendário do ano é gerado pelo Adm.");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        if (week) onOpen(week);
                        else toast.info(podeCadastros
                          ? "Nenhuma semana registrada nesta data — o calendário do ano é gerado em Cadastros."
                          : "Nenhuma semana registrada nesta data — o calendário do ano é gerado pelo Adm.");
                      }
                    }}
                    className={cn(
                      grid,
                      "border-b border-l-4 transition-colors cursor-pointer",
                      week
                        ? cn("border-l-transparent", ws?.row, isTodayWeek && "bg-muted/40")
                        : "opacity-40 border-l-transparent hover:opacity-75",
                      focused && "ring-2 ring-inset ring-primary/50 bg-primary/[0.06]",
                    )}
                  >
                    {/* chip da semana — rótulo REAL (igual ao seletor do topo) */}
                    <div className={cn("flex items-center gap-1.5 border-r min-w-0", apertado ? "px-1.5 py-1.5" : "px-2 py-2")}>
                      <span className={cn("w-2 h-2 rounded-full shrink-0", ws?.dot ?? "bg-muted-foreground/30")} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <span className={cn("font-bold leading-none", apertado ? "text-xs" : "text-sm")}>
                            {week ? fmtBR(week.startDate) : fmtBR(monday)}
                          </span>
                          {shifted && (
                            <span
                              title={week?.note ?? "início da semana deslocado"}
                              className="text-amber-600 dark:text-amber-400"
                            >
                              <CalendarClock className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className={cn("text-muted-foreground truncate", apertado ? "text-[9px]" : "text-[10px]")}>
                          {week ? weekTxt(week) : "sem registro"}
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
                            "border-l",
                            apertado ? "px-1 py-1 min-h-10 text-[11px]" : "px-1.5 py-1.5 min-h-[3.75rem] text-xs",
                            weekend && "bg-muted/20",
                            week && !weekend && ws?.dot === "bg-amber-500" && "bg-amber-500/[0.04]",
                            week && !weekend && ws?.dot === "bg-sky-500" && "bg-sky-500/[0.07]",
                            week && !weekend && ws?.dot === "bg-emerald-600" && "bg-emerald-600/[0.04]",
                            d.getMonth() !== month.getMonth() && "opacity-30"
                          )}
                        >
                          <span className={cn(
                            "inline-grid place-items-center rounded-full tabular-nums",
                            apertado ? "w-5 h-5 text-[10px]" : "w-7 h-7 text-[13px]",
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
          {/* legenda — só no modo expandido (no rail o espaço é curto) */}
          {!apertado && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-[11px] text-muted-foreground border-t bg-muted/30">
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-amber-500" /> em lançamento</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-sky-500" /> fechada · em distribuição</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-emerald-600" /> enviada · pedidos prontos</span>
              <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400"><CalendarClock className="w-3 h-3" /> início deslocado</span>
              <span className="ml-auto">clique numa semana: sem lançamento abre a grade, com lançamento abre a conferência</span>
            </div>
          )}
        </CardContent>
      </Card>
    </motion.div>
  );
}

// ─── v0.31 — preview da semana em PAINEL GRANDE (no lugar do Sheet lateral) ──
// Abre ao lado do calendário compacto: cabeçalho do documento com as ações da
// semana e as duas visões — sem rodapé (as abas herdaram a altura) e, no
// desktop, cada coluna das abas rola por si (scrolls independentes).
function DetailPanel({ detail, busy, q, setQ, me, onGo, onFechar, onClose }: {
  detail: WeekDetail;
  busy: boolean;
  q: string;
  setQ: (v: string) => void;
  me: { name?: string | null; role?: string | null } | null;
  onGo: (w: LiveWeek, view: "lancamento" | "distribuicao" | "impressos") => void;
  onFechar: () => void;
  onClose: () => void;
}) {
  const w = detail.week;
  const st = STATUS[w.status] ?? STATUS.ABERTA;
  const cd = w.status === "ABERTA" ? countdown(w.closeDue) : null;

  // v0.35 — visão ativa e seleção do master-detalhe; ao trocar de semana a
  // seleção volta ao primeiro da lista
  const [tab, setTab] = useState<"escolas" | "forn">("escolas");
  const [selSchool, setSelSchool] = useState<string | null>(null);
  // v0.36 — seleção de fornecedor por ÍNDICE (e painel remontado por key): a
  // troca nunca pega carona em estado obsoleto — o painel sempre reflete a
  // linha clicada
  const [selFornIdx, setSelFornIdx] = useState(0);
  // v0.44 — reset DURANTE o render (o "adjust state when props change" do
  // React), não mais em useEffect: setState sincrono dentro de efeito é o
  // set-state-in-effect do ESLint/React 19 e forçava uma renderização extra
  // por troca de semana. Renderizar com o estado já ajustado é o padrão
  // recomendado — o React descarta a saída imediatamente e re-renderiza.
  const [prevWeekId, setPrevWeekId] = useState(detail.week.id);
  if (prevWeekId !== detail.week.id) {
    setPrevWeekId(detail.week.id);
    setSelSchool(null);
    setSelFornIdx(0);
  }

  // filtro de busca (sem acento) — alimenta as três abas
  const nq = norm(q.trim());
  const hasQ = nq.length > 0;

  const escolasVis = detail.escolas.filter((s) =>
    !hasQ ||
    norm(s.name).includes(nq) ||
    s.items.some((it) => norm(it.product).includes(nq) || (it.supplier && norm(it.supplier).includes(nq))));
  // v0.36 — "Fornecedores" consolidado a partir dos itens lançados (a antiga
  // aba Por item virou esta visão): por fornecedor, a quantidade total de cada
  // produto no pedido. Busca casa no nome do fornecedor ou no produto
  const fornGroups = buildFornGroups(detail);
  const fornsVis = fornGroups.filter((g) =>
    !hasQ || norm(g.name).includes(nq) || g.itens.some((p) => norm(p.product).includes(nq)));

  // seleção do master-detalhe — sem seleção (ou seleção filtrada fora), cai
  // no primeiro da lista e o painel nunca fica vazio
  const schoolSel = escolasVis.find((s) => s.schoolId === selSchool) ?? escolasVis[0] ?? null;
  const fornSel = fornsVis[selFornIdx] ?? fornsVis[0] ?? null;
  const pedidosVis = detail.pedidos.filter((o) =>
    !hasQ || norm(o.supplier).includes(nq) || o.items.some((i) => norm(i.product).includes(nq)));
  const guiasVis = [...detail.guias.porEscola]
    .sort((a, b) => Number(a.confirmed) - Number(b.confirmed)) // pendentes primeiro
    .filter((g) => !hasQ || norm(g.school).includes(nq) || g.items.some((i) => norm(i.product).includes(nq)));

  // pedido formal (semanas enviadas) do entregador selecionado — CD e itens
  // "a distribuir" não têm pedido próprio
  const fornPedido = fornSel && !fornSel.isCd && fornSel.key !== "__adistribuir"
    ? pedidosVis.find((o) => o.supplier === fornSel.name) ?? null
    : null;

  return (
    <motion.div
      initial={{ opacity: 0, x: 28 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
      className="min-w-0"
    >
      <Card className="relative flex flex-col overflow-hidden shadow-soft lg:h-[calc(100vh-5.75rem)]">
        {/* troca de semana em curso — véu com spinner sobre o conteúdo atual */}
        {busy && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-background/55 backdrop-blur-[1.5px]">
            <LoaderCircle className="w-6 h-6 animate-spin text-muted-foreground" />
          </div>
        )}

        {/* cabeçalho do documento */}
        <div className="px-4 sm:px-5 pt-3 pb-2.5 border-b shrink-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0 -ml-1.5" onClick={onClose} title="Voltar ao calendário">
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <CardTitle className="text-lg leading-none">{w.label}</CardTitle>
            <Badge variant="secondary" className={st.badge}>{st.txt}</Badge>
            {cd && (
              <span className={cn("text-[10px] font-bold px-1.5 py-1 rounded-md tabular-nums shrink-0", cd.cls)}>
                {cd.txt}
              </span>
            )}
            {/* v0.38 — ações da semana subiram para o cabeçalho; o rodapé saiu
                e a altura foi herdada pelas abas. "Ver grade" virou "Conferir" */}
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              {w.status === "ABERTA" && (
                <Button size="sm" onClick={() => onGo(w, "lancamento")}>
                  <PencilLine className="w-3.5 h-3.5" /> Lançar / conferir
                </Button>
              )}
              {w.status === "ABERTA" && isGestor(me) && (
                <Button size="sm" variant="outline" onClick={onFechar}>
                  <Lock className="w-3.5 h-3.5" /> Fechar semana
                </Button>
              )}
              {w.status === "FECHADA" && isGestor(me) && (
                <Button size="sm" onClick={() => onGo(w, "distribuicao")}>
                  <Split className="w-3.5 h-3.5" /> Distribuir
                </Button>
              )}
              {w.status === "ENVIADA" && (
                <Button size="sm" variant="outline" onClick={() => onGo(w, "impressos")}>
                  <Printer className="w-3.5 h-3.5" /> Guias e pedidos
                </Button>
              )}
              {(w.status === "FECHADA" || w.status === "ENVIADA") && (
                <Button size="sm" variant="outline" onClick={() => onGo(w, "lancamento")}>
                  <PencilLine className="w-3.5 h-3.5" /> Conferir
                </Button>
              )}
            </div>
            <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={onClose} title="Fechar preview (Esc)">
              <X className="w-4 h-4" />
            </Button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground pl-7">
            <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> fecha {fmtBR(dateOnly(w.closeDue))}</span>
            <span className="flex items-center gap-1"><Truck className="w-3.5 h-3.5" /> vans {w.dispatchFrom ? `${fmtBR(dateOnly(w.dispatchFrom))} e ${fmtBR(dateOnly(w.dispatchTo ?? w.dispatchFrom))}` : "—"}</span>
            <span className="flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> consumo {w.deliveryDate ? fmtBR(dateOnly(w.deliveryDate)) : "—"}</span>
            {/* v0.46 — o que já aconteceu no ciclo desta semana (fechou/enviou,
                quando e por quem) — o histórico ficou só na auditoria até aqui */}
            {w.closedAt && (
              <span className="flex items-center gap-1"><Lock className="w-3.5 h-3.5" /> fechou {fmtBR(w.closedAt)}{w.closedBy ? ` por ${w.closedBy}` : ""}</span>
            )}
            {w.sentAt && (
              <span className="flex items-center gap-1"><Printer className="w-3.5 h-3.5" /> enviada {fmtBR(w.sentAt)}</span>
            )}
          </div>
          {w.note && <p className="text-[11px] text-amber-600 dark:text-amber-400 pl-7">📍 {w.note}</p>}
        </div>

        {/* v0.36 — consulta em MASTER-DETALHE: seletor à esquerda, painel
            grande à direita que nunca fica vazio. "Escolas" mostra o que cada
            escola recebe (item × quem entrega × qtd); "Fornecedores" mostra o
            que cada fornecedor/CD deve entregar (quantidade total por produto),
            com as guias do CD. As antigas abas Por item/Entregas viraram isso. */}
        {/* v0.38 — o container não rola mais no desktop: vira coluna flex e
            cada coluna das abas tem scroll PRÓPRIO — arrastar a lista de
            escolas não move o detalhe, e vice-versa */}
        <div className="flex-1 min-h-0 flex flex-col lg:overflow-hidden overflow-y-auto thin-scroll px-4 sm:px-5 pt-1.5 pb-3">
          <div className="mb-1.5 flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-1">
              <button
                onClick={() => setTab("escolas")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors",
                  tab === "escolas" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <School className="w-3.5 h-3.5" /> Escolas
              </button>
              <button
                onClick={() => setTab("forn")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors",
                  tab === "forn" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Truck className="w-3.5 h-3.5" /> Fornecedores
              </button>
            </div>
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {tab === "escolas"
                ? `${escolasVis.length} ${escolasVis.length === 1 ? "escola" : "escolas"}`
                : `${fornsVis.length} ${fornsVis.length === 1 ? "fornecedor" : "fornecedores"}`}
            </span>
          </div>

          {tab === "escolas" ? (
            <div className="grid gap-3 lg:grid-cols-[320px_minmax(0,1fr)] items-start lg:items-stretch lg:flex-1 lg:min-h-0">
              {/* v0.36 — seletor de escola no MESMO idioma visual do lançamento:
                  chips pill coloridos por fase (PHASES), agrupados com bolinha +
                  contador, separação compacta; a selecionada fica cheia (chipOn)
                  com check — funciona igual no desktop e no mobile. v0.38: ocupa
                  TODA a altura das abas (tentando caber sem scroll) e, se não
                  couber, rola SOZINHA — sem arrastar o detalhe da direita */}
              <div className="rounded-lg border bg-card px-2 py-1.5 lg:overflow-y-auto thin-scroll lg:h-full lg:min-h-0">
                {PHASE_ORDER.map((phKey) => {
                  const list = escolasVis.filter((s) => phaseOf(s.phase).key === phKey);
                  if (list.length === 0) return null;
                  const ph = PHASES[phKey];
                  return (
                    <div key={phKey} className="mb-1 last:mb-0">
                      <div className="flex items-center gap-1.5 py-0.5">
                        <span className={cn("w-2 h-2 rounded-full", ph.dot)} />
                        <span className={cn("text-[11px] font-bold uppercase tracking-wide", ph.text)}>{ph.label}</span>
                        <span className="text-[10px] text-muted-foreground">{list.length}</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {list.map((s) => {
                          const active = (schoolSel?.schoolId ?? null) === s.schoolId;
                          return (
                            <button
                              key={s.schoolId}
                              onClick={() => setSelSchool(s.schoolId)}
                              title={`${s.name}${s.items.length > 0 ? ` · ${s.items.length} itens` : " — sem lançamento"}`}
                              className={cn(
                                "h-7 pl-2 pr-1.5 rounded-full border flex items-center gap-1 text-xs transition-colors",
                                active ? cn(ph.chipOn, "font-semibold") : cn(ph.chip, "hover:brightness-95 dark:hover:brightness-125")
                              )}
                            >
                              {active && <Check className="w-3 h-3 shrink-0" />}
                              <span className="max-w-[10.5rem] truncate">{s.name}</span>
                              {s.items.length > 0 && (
                                <span className={cn(
                                  "text-[10px] font-bold rounded-full px-1.5 min-w-5 tabular-nums",
                                  active ? "bg-white/25" : "bg-black/[0.06] dark:bg-white/10"
                                )}>{s.items.length}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {escolasVis.length === 0 && (
                  <p className="p-2 text-sm text-muted-foreground">Nada com essa busca.</p>
                )}
              </div>
              {/* v0.38 — o detalhe tem scroll PRÓPRIO no desktop */}
              <div className="lg:h-full lg:min-h-0 lg:overflow-y-auto thin-scroll">
                <SchoolDetailPanel s={schoolSel} hasQ={hasQ} nq={nq} />
              </div>
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-[250px_minmax(0,1fr)] items-start lg:items-stretch lg:flex-1 lg:min-h-0">
              {/* lista de fornecedores — desktop (scroll próprio) */}
              <div className="hidden lg:block rounded-lg border bg-card lg:overflow-y-auto thin-scroll lg:h-full lg:min-h-0">
                {fornsVis.map((g, i) => (
                  <button
                    key={g.key}
                    onClick={() => setSelFornIdx(i)}
                    title={g.name}
                    className={cn(
                      "w-full flex items-center gap-2 px-2.5 py-2 text-left border-b last:border-b-0 transition-colors",
                      (fornSel?.key ?? null) === g.key ? "bg-primary/10" : "hover:bg-muted/60"
                    )}
                  >
                    {g.isCd
                      ? <Warehouse className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      : g.key === "__adistribuir"
                        ? <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        : <Truck className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
                    <span className="flex-1 min-w-0 truncate text-sm">{g.name}</span>
                    <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">{g.itens.length}</span>
                  </button>
                ))}
              </div>
              {/* troca de fornecedor no mobile */}
              <select
                className="lg:hidden w-full rounded-md border bg-background px-2 py-2 text-sm"
                value={fornSel?.key ?? ""}
                onChange={(e) => setSelFornIdx(Math.max(0, fornsVis.findIndex((g) => g.key === e.target.value)))}
              >
                {fornsVis.map((g) => (
                  <option key={g.key} value={g.key}>{g.name} · {g.itens.length} itens</option>
                ))}
              </select>
              {/* v0.36 — key por fornecedor: o painel REMONTA a cada troca; nada
                  do fornecedor anterior sobra no detalhe. v0.38 — scroll próprio */}
              <div className="lg:h-full lg:min-h-0 lg:overflow-y-auto thin-scroll">
                <FornDetailPanel key={fornSel?.key ?? "none"} g={fornSel} pedido={fornPedido} guias={fornSel?.isCd ? guiasVis : []} hasQ={hasQ} nq={nq} />
              </div>
            </div>
          )}
        </div>
      </Card>
    </motion.div>
  );
}

export function DashboardView() {
  const me = useApp((s) => s.me);
  const setView = useApp((s) => s.setView);
  const setWeek = useApp((s) => s.setWeek);
  const bumpWeeks = useApp((s) => s.bumpWeeks);
  const setSidebarMini = useApp((s) => s.setSidebarMini); // v0.33 — recolhe o menu no modo foco

  const [data, setData] = useState<DashboardData | null>(null);
  const [monthCursor, setMonthCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [detail, setDetail] = useState<WeekDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [heroCloseOpen, setHeroCloseOpen] = useState(false);
  const [q, setQ] = useState("");
  // sequência de cliques no calendário: só o ÚLTIMO clique abre o preview
  // (evita corrida quando o usuário troca de semana rápido demais)
  const seqRef = useRef(0);

  useEffect(() => {
    let alive = true;
    api<DashboardData>("/api/dashboard")
      .then((d) => { if (alive) setData(d); })
      .catch((e) => toast.error((e as Error).message));
    return () => { alive = false; };
  }, []);

  // v0.31 — Esc fecha o modo foco (voltar ao calendário); se um diálogo
  // estiver aberto, ele tem prioridade e o painel fica onde está
  useEffect(() => {
    if (!detail) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !closeOpen && !heroCloseOpen) setDetail(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, closeOpen, heroCloseOpen]);

  // v0.33 — o modo foco recolhe o menu lateral a ícones (animação no shell);
  // fechando o preview ou saindo da view, o menu volta ao normal
  useEffect(() => {
    setSidebarMini(!!detail);
    return () => setSidebarMini(false);
  }, [detail, setSidebarMini]);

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

  // v0.31 — abrir/ trocar a semana do preview; estado de BUSY dá o véu de
  // carregamento quando o usuário pulsa para outra semana com o painel aberto
  const goWeek = (w: LiveWeek, view: "lancamento" | "distribuicao" | "impressos") => {
    // v0.54 — ano derivado do início da semana (o label não traz): trocar de
    // semana pelo painel gravava o year VELHO no registro persistido
    setWeek(w.id, w.label, new Date(w.startDate).getUTCFullYear());
    setView(view);
  };

  // v0.31 — abrir/ trocar a semana do preview; estado de BUSY dá o véu de
  // carregamento quando o usuário pulsa para outra semana com o painel aberto
  // v0.56 — semana aberta SEM lançamento não tem o que conferir: o clique vai
  // direto para a grade de lançamento (com aviso). Já fechada/enviada, ou aberta
  // com lançamento, abre o preview do jeito de sempre. `force` pula a regra
  // (usado depois de fechar a semana, quando o painel já está aberto).
  const openWeek = async (w: LiveWeek, force = false) => {
    if (!force && semLancamento(w)) {
      toast.info(`${w.label} ainda sem lançamento — abrindo a grade de lançamento.`);
      goWeek(w, "lancamento");
      return;
    }
    const mySeq = ++seqRef.current;
    setQ("");
    setDetailBusy(true);
    try {
      const d = await api<WeekDetail>(`/api/dashboard?weekId=${w.id}`);
      if (mySeq !== seqRef.current) return; // já clicou noutra semana depois
      setDetail(d);
    } catch (e) { toast.error((e as Error).message); }
    finally { if (mySeq === seqRef.current) setDetailBusy(false); }
  };

  if (!data) {
    // v0.30 — skeleton no lugar do spinner: o desenho da tela já aparece
    return (
      <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-24 rounded-xl border-l-4" />
        <Skeleton className="h-96 rounded-xl" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      </div>
    );
  }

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
      onClick: hero.status === "ABERTA" && isGestor(me) ? () => setHeroCloseOpen(true) : undefined,
    },
    {
      key: "distribuicao", n: 3, label: "Distribuição", icon: Split,
      state: hero.status === "FECHADA" ? "active" : hero.status === "ENVIADA" ? "done" : "todo",
      meta: hero.status === "FECHADA"
        ? (isGestor(me) ? "definir a divisão" : "com o Adm ou a Nutrição")
        : hero.status === "ENVIADA" ? "divisão enviada" : "após o fechamento",
      onClick: hero.status === "FECHADA" && isGestor(me) ? () => goWeek(hero, "distribuicao") : undefined,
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

  const navMonth = (dir: 1 | -1) =>
    setMonthCursor(new Date(monthCursor.getFullYear(), monthCursor.getMonth() + dir, 1));
  const goToday = () => {
    const d = new Date();
    setMonthCursor(new Date(d.getFullYear(), d.getMonth(), 1));
  };

  return (
    <div className={cn("p-4 sm:p-6 mx-auto space-y-4", detail ? "max-w-[1600px]" : "max-w-7xl")}>
      {/* ── MODO VISÃO GERAL: pipeline + calendário inteiro + lateral ────── */}
      {!detail && (
        <>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Iniciar</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {hero
                ? `${me?.name?.split(" ")[0] ?? "Olá"}, o andamento da semana está nas etapas abaixo — o calendário é a referência completa.`
                : `${me?.name?.split(" ")[0] ?? "Olá"}, clique numa semana para conferir o pedido — item por item, quem entrega e o que ainda falta chegar.`}
            </p>
          </div>

          {/* ── PIPELINE DA SEMANA (v0.31 — mais baixa ainda) ───────────── */}
          {hero && heroSt ? (
            <Card className={cn("border-l-4", heroSt.line)}>
              <CardContent className="p-3 sm:p-4 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", heroSt.dot)} />
                  <h2 className="text-sm font-bold tracking-tight leading-none">{hero.label}</h2>
                  <Badge variant="secondary" className={heroSt.badge}>{heroSt.txt}</Badge>
                  {hero.status === "ABERTA" && cd && (
                    <span className={cn("text-[10px] font-bold px-1.5 py-1 rounded-md tabular-nums shrink-0", cd.cls)}>
                      {cd.txt}
                    </span>
                  )}
                  <span className="ml-auto flex items-center gap-3">
                    <span className="hidden lg:flex items-center gap-3 text-[11px] text-muted-foreground">
                      <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> fecha {fmtBR(dateOnly(hero.closeDue))}</span>
                      <span className="flex items-center gap-1"><Truck className="w-3.5 h-3.5" /> vans {hero.dispatchFrom ? `${fmtBR(dateOnly(hero.dispatchFrom))} e ${fmtBR(dateOnly(hero.dispatchTo ?? hero.dispatchFrom))}` : "—"}</span>
                      <span className="flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> consumo {hero.deliveryDate ? fmtBR(dateOnly(hero.deliveryDate)) : "—"}</span>
                    </span>
                    <Button size="sm" variant="ghost" className="h-8" onClick={() => openWeek(hero)}>
                      {/* v0.56 — semana aberta sem lançamento: o botão já diz para onde vai */}
                      {semLancamento(hero) ? "Lançar" : "Detalhes"} <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  </span>
                </div>
                {hero.note && <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-400">📍 {hero.note}</p>}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5">
                  {steps.map((s) => <PipelineStep key={s.key} s={s} />)}
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="p-4 text-sm text-muted-foreground">
                Nenhuma semana no horizonte — {isGestor(me) ? "gere o calendário do ano em Cadastros." : "aguardando o Adm ou a Nutrição preparar o calendário do ano."}
              </CardContent>
            </Card>
          )}

          {/* ── CALENDÁRIO INTERATIVO — evidência principal, largura total ── */}
          <CalendarCard
            rows={monthRows}
            month={monthCursor}
            onNav={navMonth}
            onToday={goToday}
            onOpen={openWeek}
            focusId={null}
            compact={false}
            podeCadastros={isGestor(me)}
          />

          {/* ── LATERAL EM LINHA: pendências · próximas semanas · estoque ── */}
          <div className="grid gap-4 md:grid-cols-3 items-start">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Pendências</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {data.pendencias.length === 0 && (
                  <p className="text-sm text-muted-foreground">Nada pendente. Tudo no lugar. 🌿</p>
                )}
                {data.pendencias.map((p) => {
                  // v0.61 (D13) — distribuição é de gestor (mesma regra do
                  // cartão do topo): para o Estoquista a pendência "aguardando
                  // distribuição" vira aviso estático — antes o clique abria a
                  // Distribuição restrita e parava num beco sem saída.
                  const soAviso = p.kind === "distribuir" && !isGestor(me);
                  const corpo = (
                    <>
                      {p.kind === "lancamento" && <PencilLine className="w-4 h-4 text-amber-600 shrink-0" />}
                      {/* v0.46 — pendência de conferência: a que TRAVA o fechamento */}
                      {p.kind === "conferencia" && <ShieldCheck className="w-4 h-4 text-destructive shrink-0" />}
                      {p.kind === "distribuir" && <Split className="w-4 h-4 text-primary shrink-0" />}
                      {p.kind === "despacho" && <Truck className="w-4 h-4 text-emerald-600 shrink-0" />}
                      <span className="flex-1">{p.label}</span>
                      {!soAviso && <ArrowRight className="w-4 h-4 text-muted-foreground" />}
                    </>
                  );
                  return soAviso ? (
                    <div
                      key={`${p.kind}|${p.weekId ?? ""}|${p.label}`}
                      className="w-full flex items-center gap-3 text-left rounded-lg border px-3 py-2.5 text-sm"
                    >
                      {corpo}
                    </div>
                  ) : (
                    <button
                      key={`${p.kind}|${p.weekId ?? ""}|${p.label}`}
                      onClick={() => {
                        const wk = data.weeks.find((x) => x.id === p.weekId);
                        if (wk) goWeek(wk, p.kind === "lancamento" || p.kind === "conferencia" ? "lancamento" : p.kind === "distribuir" ? "distribuicao" : "impressos");
                      }}
                      className="w-full flex items-center gap-3 text-left rounded-lg border px-3 py-2.5 hover:bg-accent/50 transition-colors text-sm"
                    >
                      {corpo}
                    </button>
                  );
                })}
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
                  <p className="text-sm text-muted-foreground">
                    {isGestor(me)
                      ? "Nada marcado à frente — o calendário do ano é gerado em Cadastros."
                      : "Nada marcado à frente — o calendário do ano é gerado pelo Adm."}
                  </p>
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
                      <span className="text-[11px] text-muted-foreground truncate">{weekTxt(x)}</span>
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
        </>
      )}

      {/* ── MODO FOCO (v0.31): preview da semana + calendário compacto ao lado ──
          O clique numa semana ENCOLHE o calendário para a coluna esquerda (o
          layoutId anima o movimento) e abre o painel grande na direita — o
          usuário troca de semana no rail sem fechar o preview. Sem
          AnimatePresence no contêiner: os dois calendários nunca coexistem,
          então a "entrega" do layoutId acontece limpa nas duas direções. */}
      {detail && (
        <div className="grid gap-4 lg:grid-cols-[minmax(300px,370px)_minmax(0,1fr)] items-start">
          <div className="min-w-0 lg:sticky lg:top-[4.75rem] space-y-4">
            <CalendarCard
              rows={monthRows}
              month={monthCursor}
              onNav={navMonth}
              onToday={goToday}
              onOpen={openWeek}
              focusId={detail.week.id}
              compact
              podeCadastros={isGestor(me)}
            />
            {/* v0.38 — o card sob o calendário compacto ficou SÓ com a busca:
                os chips de contagem e a barra de progresso saíram — informação
                que ninguém usava; placeholder em linguagem de usuário (sem
                "preview") */}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, ease: "easeOut" }}
            >
              <Card className="shadow-soft">
                <CardContent className="px-3.5 py-2.5">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                      placeholder="Buscar item, escola ou fornecedor…"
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
                </CardContent>
              </Card>
            </motion.div>
          </div>
          <DetailPanel
            detail={detail}
            busy={detailBusy}
            q={q}
            setQ={setQ}
            me={me}
            onGo={goWeek}
            onFechar={() => setCloseOpen(true)}
            onClose={() => setDetail(null)}
          />
        </div>
      )}

      {detail && (
        <CloseWeekDialog
          weekId={detail.week.id}
          label={detail.week.label}
          open={closeOpen}
          onOpenChange={setCloseOpen}
          onClosed={() => {
            bumpWeeks();
            api<DashboardData>("/api/dashboard").then(setData).catch(() => void 0);
            // o detalhe veio de antes do fechamento (diz "ABERTA"): força o
            // painel para ele recarregar já como FECHADA
            openWeek(detail.week, true);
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
