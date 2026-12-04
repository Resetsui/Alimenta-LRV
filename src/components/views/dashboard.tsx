"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, useApp, fmtBR, fmtQty, dateOnly } from "@/store/app-store";
import { formatGreeting } from "@/lib/greeting";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NutritionistLoader } from "@/components/nutritionist-loader";
import { CloseWeekDialog } from "@/components/close-week-dialog";
import {
  HeroMissionControl,
  getHeroPrimaryAction,
  type HeroWeekInfo,
  type PipelineStage,
} from "@/components/dashboard/hero-mission-control";
import {
  normalizeSearch,
  summarizePulse,
  type SchoolPulseItem,
} from "@/lib/dashboard-pulse";
import {
  ArrowRight, ArrowLeft, AlertTriangle, Boxes, Truck, PencilLine, Split, Printer,
  CheckCircle2, Check, Clock, LoaderCircle, School, CalendarDays, CalendarClock,
  Lock, Search, ShieldCheck, X, Warehouse,
} from "lucide-react";
import { PHASES, PHASE_ORDER, phaseOf } from "@/lib/phases";
import { isGestor } from "@/lib/roles";

interface LiveWeek {
  id: string; label: string; status: string; startDate: string; closeDue: string; closeLate: boolean;
  dispatchFrom: string | null; dispatchTo: string | null; deliveryDate: string | null; note: string | null;
  closedAt?: string | null; closedBy?: string | null; sentAt?: string | null;
  escolasCom?: number | null;
}
interface Pend { kind: string; label: string; weekId?: string }
interface AlertStock { name: string; available: number; unit: string }

interface DashboardData {
  weeks: LiveWeek[];
  pendencias: Pend[];
  estoqueAlertas: AlertStock[];
  atual: HeroWeekInfo | null;
  schoolPulse?: SchoolPulseItem[];
  resumo?: {
    totalLinhas: number;
    valorEstimado: number;
    estoqueCriticoTotal: number;
  };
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

const STATUS: Record<string, { txt: string; toneText: string; rowHover: string; dayWash: string; accentBar: string }> = {
  ABERTA: {
    txt: "em lançamento",
    toneText: "text-amber-700 dark:text-amber-400",
    rowHover: "hover:bg-amber-500/[0.06]",
    dayWash: "bg-amber-500/[0.035]",
    accentBar: "bg-amber-500",
  },
  FECHADA: {
    txt: "fechada · distribuir",
    toneText: "text-sky-700 dark:text-sky-400",
    rowHover: "hover:bg-sky-500/[0.06]",
    dayWash: "bg-sky-500/[0.05]",
    accentBar: "bg-sky-500",
  },
  ENVIADA: {
    txt: "enviada · pronta",
    toneText: "text-emerald-700 dark:text-emerald-400",
    rowHover: "hover:bg-emerald-600/[0.06]",
    dayWash: "bg-emerald-600/[0.035]",
    accentBar: "bg-emerald-600 dark:bg-emerald-400",
  },
};

const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

const semLancamento = (w: LiveWeek) => w.status === "ABERTA" && w.escolasCom === 0;
const weekTxt = (w: LiveWeek) => (semLancamento(w) ? "sem lançamento" : STATUS[w.status]?.txt ?? w.status);
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function groupByCat<T extends { category: string }>(items: T[]): [string, T[]][] {
  const out: [string, T[]][] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (last && last[0] === it.category) last[1].push(it);
    else out.push([it.category, [it]]);
  }
  return out;
}

function countdown(closeDue: string): { txt: string; late: boolean } {
  const ms = new Date(closeDue).getTime() - Date.now();
  const abs = Math.abs(ms);
  const d = Math.floor(abs / 86400000);
  const h = Math.floor((abs % 86400000) / 3600000);
  const rel = d >= 1 ? `${d}d ${h}h` : h >= 1 ? `${h}h` : "menos de 1h";
  return ms >= 0
    ? { txt: `fecha em ${rel}`, late: false }
    : { txt: `atrasado há ${rel}`, late: true };
}

function SupplierLabel({ supplier, cd }: { supplier: string | null; cd: boolean }) {
  if (cd) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-sky-700 dark:text-sky-400 shrink-0 max-w-[11rem]">
        <Warehouse className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate font-medium">CD</span>
      </span>
    );
  }
  if (supplier) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 shrink-0 max-w-[11rem]">
        <Truck className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate font-medium">{supplier}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground shrink-0 max-w-[11rem]">
      <Clock className="w-3.5 h-3.5 shrink-0" />
      <span className="truncate">a distribuir</span>
    </span>
  );
}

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
  return [...map.values()].sort((a, b) => {
    if (a.isCd !== b.isCd) return a.isCd ? -1 : 1;
    if (a.key === "__adistribuir") return 1;
    if (b.key === "__adistribuir") return -1;
    return a.name.localeCompare(b.name, "pt-BR");
  });
}

function SchoolDetailPanel({ s, hasQ, nq }: { s: DetailSchool | null; hasQ: boolean; nq: string }) {
  if (!s) {
    return (
      <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        Nenhuma escola nesta semana.
      </div>
    );
  }
  const nameHit = hasQ && normalizeSearch(s.name).includes(nq);
  const items = !hasQ || nameHit
    ? s.items
    : s.items.filter((it) => normalizeSearch(it.product).includes(nq) || (it.supplier && normalizeSearch(it.supplier).includes(nq)));

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center gap-2.5 flex-wrap">
        <School className="w-4 h-4 text-primary shrink-0" />
        <span className="font-semibold text-sm">{s.name}</span>
        {s.phase && (
          <span className="text-xs text-muted-foreground">· {phaseOf(s.phase).label}</span>
        )}
        <span className="ml-auto text-xs font-mono text-muted-foreground tabular-nums">
          {s.itens > 0 ? `${s.items.length} itens` : "sem lançamento"}
        </span>
      </div>
      {s.itens === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nenhum pedido lançado para esta escola nesta semana.</p>
      ) : items.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nenhum item desta escola corresponde à busca.</p>
      ) : (
        <div className="px-4 py-2.5">
          <div className="flex items-center gap-2 pb-1.5 text-xs font-medium text-muted-foreground border-b border-border/60">
            <span className="flex-1">Produto</span>
            <span className="w-[88px] shrink-0 text-right">Qtd</span>
          </div>
          {groupByCat(items).map(([cat, its]) => (
            <Fragment key={cat}>
              <div className="pt-3 pb-1 text-xs font-semibold text-muted-foreground">{cat}</div>
              <div className="divide-y divide-border/60">
                {its.map((it) => (
                  <div key={it.product} className="flex items-center gap-2.5 py-2 text-xs transition-colors hover:bg-muted/50 rounded px-1 -mx-1">
                    <span className="flex-1 min-w-0 truncate text-foreground" title={it.product}>{it.product}</span>
                    <SupplierLabel supplier={it.supplier} cd={it.cd} />
                    <span className="w-[88px] shrink-0 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                      {fmtQty(it.qty)} {it.unit}
                    </span>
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

function FornDetailPanel({ g, pedido, guias, hasQ, nq }: {
  g: FornGroup | null;
  pedido: DetailOrder | null;
  guias: DetailGuide[];
  hasQ: boolean;
  nq: string;
}) {
  if (!g) {
    return (
      <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        Nada para mostrar nesta semana.
      </div>
    );
  }
  const nameHit = hasQ && normalizeSearch(g.name).includes(nq);
  const its = !hasQ || nameHit ? g.itens : g.itens.filter((p) => normalizeSearch(p.product).includes(nq));
  const pendGuias = guias.filter((x) => !x.confirmed).length;

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center gap-2.5 flex-wrap">
        {g.isCd
          ? <Warehouse className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          : g.key === "__adistribuir"
            ? <Clock className="w-4 h-4 text-amber-600 shrink-0" />
            : <Truck className="w-4 h-4 text-primary shrink-0" />}
        <span className="font-semibold text-sm">{g.name}</span>
        {pedido && (
          <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
            · pedido gerado{pedido.version > 1 ? ` (REV ${pedido.version})` : ""}
          </span>
        )}
        <span className="ml-auto text-xs font-mono text-muted-foreground tabular-nums">
          {g.itens.length} {g.itens.length === 1 ? "item" : "itens"} · {g.entregas} {g.entregas === 1 ? "linha" : "linhas"}
        </span>
      </div>
      {pedido && (
        <p className="px-4 pt-2.5 text-xs text-muted-foreground">
          Pedido formal gerado em {fmtBR(pedido.generatedAt)} · {pedido.items.length} {pedido.items.length === 1 ? "linha" : "linhas"}.
        </p>
      )}
      {its.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nada corresponde à busca neste entregador.</p>
      ) : (
        <div className="px-4 py-2.5">
          <div className="flex items-center gap-2 pb-1.5 text-xs font-medium text-muted-foreground border-b border-border/60">
            <span className="flex-1">Produto</span>
            <span className="w-[88px] shrink-0 text-right">Qtd total</span>
          </div>
          {groupByCat(its).map(([cat, list]) => (
            <Fragment key={cat}>
              <div className="pt-3 pb-1 text-xs font-semibold text-muted-foreground">{cat}</div>
              <div className="divide-y divide-border/60">
                {list.map((p) => (
                  <div key={p.product} className="flex items-center gap-2 py-2 text-xs transition-colors hover:bg-muted/50 rounded px-1 -mx-1">
                    <span className="flex-1 min-w-0 truncate" title={p.product}>{p.product}</span>
                    <span className="w-[88px] shrink-0 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                      {fmtQty(p.qty)} {p.unit}
                    </span>
                  </div>
                ))}
              </div>
            </Fragment>
          ))}
        </div>
      )}
      {g.isCd && (
        <div className="border-t border-border px-4 py-3">
          <div className="flex items-center gap-2 pb-2">
            <span className="text-xs font-semibold text-foreground">Guias de entrega (CD)</span>
            {guias.length > 0 && (
              <span className="ml-auto text-xs font-mono tabular-nums">
                {pendGuias > 0
                  ? <span className="text-amber-700 dark:text-amber-400">{pendGuias} a confirmar</span>
                  : <span className="text-emerald-700 dark:text-emerald-400">todas confirmadas</span>}
              </span>
            )}
          </div>
          {guias.length === 0 ? (
            <p className="text-xs text-muted-foreground">Guias são geradas quando a semana é enviada (fechamento → distribuição → envio).</p>
          ) : (
            <div className="divide-y divide-border/60">
              {guias.map((gd) => (
                <div key={`${gd.school}-${gd.number}`} className="flex items-center gap-2 py-2 text-xs">
                  {gd.confirmed
                    ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    : <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />}
                  <span className="flex-1 min-w-0 truncate font-medium" title={gd.reason ?? undefined}>{gd.school}</span>
                  {gd.isSupplement && (
                    <span className="text-xs text-amber-700 dark:text-amber-400 font-medium shrink-0">suplementar</span>
                  )}
                  <span className="text-xs font-mono text-muted-foreground tabular-nums shrink-0">
                    guia {gd.number} · {gd.items.length} it.
                  </span>
                  <span className={cn(
                    "w-[84px] shrink-0 text-right text-xs tabular-nums",
                    gd.confirmed ? "text-muted-foreground" : "font-semibold text-amber-700 dark:text-amber-400",
                  )}>
                    {gd.confirmed ? "entregue" : "a confirmar"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {g.key === "__adistribuir" && (
        <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          Estes itens ainda não têm fornecedor definido — dependem da distribuição do CD.
        </p>
      )}
    </div>
  );
}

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

function CalendarCard({
  rows,
  month,
  onNav,
  onToday,
  onOpen,
  focusId,
  heroWeek,
  onJumpHeroMonth,
  compact,
  podeCadastros,
}: {
  rows: { monday: Date; week: LiveWeek | null }[];
  month: Date;
  onNav: (dir: 1 | -1) => void;
  onToday: () => void;
  onOpen: (w: LiveWeek) => void;
  focusId: string | null;
  heroWeek?: LiveWeek | null;
  onJumpHeroMonth?: () => void;
  compact: boolean;
  podeCadastros: boolean;
}) {
  const today = new Date();
  const todayIso = iso(today);
  const estreita = useNarrow();
  const apertado = compact || estreita;
  const [hoveredWeek, setHoveredWeek] = useState<LiveWeek | null>(null);

  const heroDate = heroWeek ? dateOnly(heroWeek.startDate) : null;
  const heroInOtherMonth = !!heroDate && (
    heroDate.getFullYear() !== month.getFullYear() ||
    heroDate.getMonth() !== month.getMonth()
  );

  const grid = apertado
    ? "grid grid-cols-[96px_repeat(7,1fr)]"
    : "grid grid-cols-[176px_repeat(7,1fr)]";

  return (
    <motion.div
      layoutId="week-calendar"
      transition={{ layout: { type: "spring", stiffness: 280, damping: 32 } }}
      className="min-w-0"
    >
      <div className={cn("surface-panel rounded-2xl overflow-hidden", !apertado && "hero-atmosphere")}>
        <div className={cn(
          "flex flex-wrap items-center gap-2 border-b border-border/80",
          apertado ? "px-3.5 py-2.5" : "px-5 py-3.5",
        )}>
          <div className="flex items-center gap-2.5 min-w-0">
            <span className={cn(
              "rounded-lg bg-primary/10 text-primary grid place-items-center shrink-0",
              apertado ? "w-7 h-7" : "w-8 h-8",
            )}>
              <CalendarDays className={cn(apertado ? "w-4 h-4" : "w-4 h-4")} />
            </span>
            <h2 className={cn("font-bold tracking-tight leading-none", apertado ? "text-sm" : "text-lg")}>
              {MESES[month.getMonth()]} <span className="font-mono text-muted-foreground font-semibold">{month.getFullYear()}</span>
            </h2>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            {!apertado && heroWeek && heroInOtherMonth && onJumpHeroMonth && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onJumpHeroMonth}
                className="h-8 text-xs px-2.5 gap-1.5 border-primary/30 text-primary hover:bg-primary/5 whitespace-nowrap"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                Ir para {heroWeek.label}
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" aria-label="Mês anterior" className="h-8 w-8 p-0" onClick={() => onNav(-1)}>
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs px-3" onClick={onToday}>Hoje</Button>
            <Button type="button" size="sm" variant="ghost" aria-label="Próximo mês" className="h-8 w-8 p-0" onClick={() => onNav(1)}>
              <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`${month.getFullYear()}-${month.getMonth()}`}
            initial={{ opacity: 0, x: apertado ? -8 : 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: apertado ? 8 : -12 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className={cn(
              grid,
              "font-medium text-muted-foreground border-b border-border/80 bg-muted/35",
              apertado ? "text-[10px]" : "text-xs",
            )}>
              <div className={cn("border-r border-border/70", apertado ? "px-2 py-1.5" : "px-3.5 py-2")}>Semana</div>
              {DIAS.map((d) => (
                <div key={d} className={cn("border-l border-border/60 text-center whitespace-nowrap", apertado ? "px-0.5 py-1.5" : "px-2 py-2")}>
                  {d}
                </div>
              ))}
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
              const isHeroRow = !compact && !!week && !!heroWeek && week.id === heroWeek.id;

              return (
                <button
                  key={iso(monday)}
                  type="button"
                  onMouseEnter={() => setHoveredWeek(week)}
                  onMouseLeave={() => setHoveredWeek(null)}
                  onClick={() => {
                    if (week) onOpen(week);
                    else {
                      toast.info(podeCadastros
                        ? "Nenhuma semana registrada nesta data — o calendário do ano é gerado em Cadastros."
                        : "Nenhuma semana registrada nesta data — o calendário do ano é gerado pelo Adm.");
                    }
                  }}
                  className={cn(
                    grid,
                    "w-full text-left border-b border-border/70 last:border-b-0 transition-colors cursor-pointer",
                    week
                      ? cn(ws?.rowHover, isTodayWeek && "bg-muted/35")
                      : "opacity-40 hover:opacity-75",
                    (focused || isHeroRow) && "ring-2 ring-inset ring-primary/45 bg-primary/[0.05]",
                  )}
                >
                  <div className={cn("flex items-center gap-2 border-r border-border/70 min-w-0", apertado ? "px-2 py-1.5" : "px-3.5 py-2.5")}>
                    <span className={cn("w-1 h-7 rounded-full shrink-0", ws?.accentBar ?? "bg-muted-foreground/25")} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className={cn("font-mono font-bold tabular-nums leading-none", apertado ? "text-xs" : "text-sm")}>
                          {week ? fmtBR(week.startDate) : fmtBR(monday)}
                        </span>
                        {shifted && (
                          <span title={week?.note ?? "Início da semana deslocado"} className="text-amber-600 dark:text-amber-400">
                            <CalendarClock className="w-3 h-3" />
                          </span>
                        )}
                        {!apertado && week && week.status === "ABERTA" && (week.escolasCom ?? 0) > 0 && (
                          <span className="ml-auto font-mono text-[10px] font-semibold text-muted-foreground tabular-nums">
                            {week.escolasCom} esc.
                          </span>
                        )}
                      </div>
                      <div className={cn("truncate mt-0.5", apertado ? "text-[10px]" : "text-[11px]", ws ? ws.toneText : "text-muted-foreground")}>
                        {week ? weekTxt(week) : "sem registro"}
                      </div>
                    </div>
                  </div>

                  {days.map((d, i) => {
                    const weekend = i >= 5;
                    const isToday = iso(d) === todayIso;
                    const isStart = shifted && startIso === iso(d);
                    return (
                      <div
                        key={i}
                        className={cn(
                          "border-l border-border/50 flex items-start",
                          apertado ? "px-1 py-1 min-h-10 text-[11px]" : "px-2 py-2 min-h-[3.5rem] text-xs",
                          weekend && "bg-muted/20",
                          week && !weekend && ws?.dayWash,
                          d.getMonth() !== month.getMonth() && "opacity-30",
                        )}
                      >
                        <span className={cn(
                          "inline-grid place-items-center rounded-full font-mono tabular-nums",
                          apertado ? "w-5 h-5 text-[10px]" : "w-7 h-7 text-xs",
                          isToday && "bg-primary text-primary-foreground font-bold shadow-xs",
                          isStart && !isToday && "ring-1 ring-amber-500/70 font-bold text-amber-700 dark:text-amber-400",
                        )}>
                          {d.getDate()}
                        </span>
                      </div>
                    );
                  })}
                </button>
              );
            })}
          </motion.div>
        </AnimatePresence>

        {/* Rodapé vivo do calendário: mostra prévia instantânea da semana sob o cursor */}
        {!apertado && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-xs text-muted-foreground border-t border-border/80 bg-muted/25 min-h-10">
            {hoveredWeek ? (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-foreground">
                <span className="font-semibold">{hoveredWeek.label}</span>
                <span aria-hidden="true" className="text-muted-foreground/50">·</span>
                <span className={STATUS[hoveredWeek.status]?.toneText}>{weekTxt(hoveredWeek)}</span>
                <span aria-hidden="true" className="text-muted-foreground/50">·</span>
                <span className="font-mono text-muted-foreground tabular-nums">
                  Fecha {fmtBR(dateOnly(hoveredWeek.closeDue))}
                </span>
                {hoveredWeek.deliveryDate && (
                  <>
                    <span aria-hidden="true" className="text-muted-foreground/50">·</span>
                    <span className="font-mono text-muted-foreground tabular-nums">
                      Consumo {fmtBR(dateOnly(hoveredWeek.deliveryDate))}
                    </span>
                  </>
                )}
                {hoveredWeek.status === "ABERTA" && hoveredWeek.escolasCom !== null && hoveredWeek.escolasCom !== undefined && (
                  <>
                    <span aria-hidden="true" className="text-muted-foreground/50">·</span>
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {hoveredWeek.escolasCom} escolas lançadas
                    </span>
                  </>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="text-amber-700 dark:text-amber-400 font-medium">Em lançamento</span>
                <span aria-hidden="true" className="text-muted-foreground/40">·</span>
                <span className="text-sky-700 dark:text-sky-400 font-medium">Fechada</span>
                <span aria-hidden="true" className="text-muted-foreground/40">·</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">Enviada</span>
              </div>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
}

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

  const [tab, setTab] = useState<"escolas" | "forn">("escolas");
  const [selSchool, setSelSchool] = useState<string | null>(null);
  const [selFornIdx, setSelFornIdx] = useState(0);
  const [prevWeekId, setPrevWeekId] = useState(detail.week.id);
  if (prevWeekId !== detail.week.id) {
    setPrevWeekId(detail.week.id);
    setSelSchool(null);
    setSelFornIdx(0);
  }

  const nq = normalizeSearch(q.trim());
  const hasQ = nq.length > 0;

  const escolasVis = detail.escolas.filter((s) =>
    !hasQ ||
    normalizeSearch(s.name).includes(nq) ||
    s.items.some((it) => normalizeSearch(it.product).includes(nq) || (it.supplier && normalizeSearch(it.supplier).includes(nq))));

  const fornGroups = buildFornGroups(detail);
  const fornsVis = fornGroups.filter((g) =>
    !hasQ || normalizeSearch(g.name).includes(nq) || g.itens.some((p) => normalizeSearch(p.product).includes(nq)));

  const schoolSel = escolasVis.find((s) => s.schoolId === selSchool) ?? escolasVis[0] ?? null;
  const fornSel = fornsVis[selFornIdx] ?? fornsVis[0] ?? null;
  const pedidosVis = detail.pedidos.filter((o) =>
    !hasQ || normalizeSearch(o.supplier).includes(nq) || o.items.some((i) => normalizeSearch(i.product).includes(nq)));
  const guiasVis = [...detail.guias.porEscola]
    .sort((a, b) => Number(a.confirmed) - Number(b.confirmed))
    .filter((g) => !hasQ || normalizeSearch(g.school).includes(nq) || g.items.some((i) => normalizeSearch(i.product).includes(nq)));

  const fornPedido = fornSel && !fornSel.isCd && fornSel.key !== "__adistribuir"
    ? pedidosVis.find((o) => o.supplier === fornSel.name) ?? null
    : null;

  return (
    <motion.div
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className="min-w-0"
    >
      <div className="surface-panel relative flex flex-col rounded-2xl overflow-hidden lg:h-[calc(100vh-4.5rem)]">
        {busy && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-background/55 backdrop-blur-[2px]">
            <LoaderCircle className="w-6 h-6 animate-spin text-primary" />
          </div>
        )}

        <div className="px-5 pt-4 pb-3 border-b border-border shrink-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0 -ml-1.5" onClick={onClose} aria-label="Voltar ao calendário" title="Voltar ao calendário">
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <h2 className="text-lg font-bold tracking-tight leading-none">{w.label}</h2>
            <span className={cn("text-xs font-semibold", st.toneText)}>{st.txt}</span>
            {cd && (
              <span className={cn("text-xs font-mono tabular-nums", cd.late ? "text-destructive font-semibold" : "text-muted-foreground")}>
                · {cd.txt}
              </span>
            )}

            <div className="flex flex-wrap items-center gap-2 ml-auto">
              {w.status === "ABERTA" && (
                <Button type="button" size="sm" onClick={() => onGo(w, "lancamento")}>
                  <PencilLine className="w-3.5 h-3.5" /> Lançar / conferir
                </Button>
              )}
              {w.status === "ABERTA" && isGestor(me) && (
                <Button type="button" size="sm" variant="outline" onClick={onFechar}>
                  <Lock className="w-3.5 h-3.5" /> Fechar semana
                </Button>
              )}
              {w.status === "FECHADA" && isGestor(me) && (
                <Button type="button" size="sm" onClick={() => onGo(w, "distribuicao")}>
                  <Split className="w-3.5 h-3.5" /> Distribuir
                </Button>
              )}
              {w.status === "ENVIADA" && (
                <Button type="button" size="sm" variant="outline" onClick={() => onGo(w, "impressos")}>
                  <Printer className="w-3.5 h-3.5" /> Guias e pedidos
                </Button>
              )}
              {(w.status === "FECHADA" || w.status === "ENVIADA") && (
                <Button type="button" size="sm" variant="outline" onClick={() => onGo(w, "lancamento")}>
                  <PencilLine className="w-3.5 h-3.5" /> Conferir
                </Button>
              )}
            </div>
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={onClose} aria-label="Fechar detalhes" title="Fechar (Esc)">
              <X className="w-4 h-4" />
            </Button>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground pl-7 font-mono tabular-nums">
            <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> Fecha {fmtBR(dateOnly(w.closeDue))}</span>
            <span className="inline-flex items-center gap-1"><Truck className="w-3.5 h-3.5" /> Vans {w.dispatchFrom ? `${fmtBR(dateOnly(w.dispatchFrom))} e ${fmtBR(dateOnly(w.dispatchTo ?? w.dispatchFrom))}` : "—"}</span>
            <span className="inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Consumo {w.deliveryDate ? fmtBR(dateOnly(w.deliveryDate)) : "—"}</span>
            {w.closedAt && (
              <span className="inline-flex items-center gap-1 font-sans"><Lock className="w-3.5 h-3.5" /> Fechou {fmtBR(w.closedAt)}{w.closedBy ? ` por ${w.closedBy}` : ""}</span>
            )}
            {w.sentAt && (
              <span className="inline-flex items-center gap-1 font-sans"><Printer className="w-3.5 h-3.5" /> Enviada {fmtBR(w.sentAt)}</span>
            )}
          </div>
          {w.note && <p className="text-xs text-amber-700 dark:text-amber-400 pl-7">{w.note}</p>}
        </div>

        <div className="flex-1 min-h-0 flex flex-col lg:overflow-hidden overflow-y-auto thin-scroll px-5 pt-3 pb-4">
          <div className="mb-3 flex items-center gap-2 shrink-0">
            <LayoutGroup id="detail-tabs">
              <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-1 border border-border/60">
                <button
                  type="button"
                  onClick={() => setTab("escolas")}
                  className={cn(
                    "relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
                    tab === "escolas" ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab === "escolas" && (
                    <motion.span
                      layoutId="detail-tab-active"
                      transition={{ type: "spring", stiffness: 460, damping: 36 }}
                      className="absolute inset-0 rounded-md bg-card shadow-xs border border-border/60"
                    />
                  )}
                  <School className="relative z-10 w-3.5 h-3.5" />
                  <span className="relative z-10">Escolas</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab("forn")}
                  className={cn(
                    "relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
                    tab === "forn" ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab === "forn" && (
                    <motion.span
                      layoutId="detail-tab-active"
                      transition={{ type: "spring", stiffness: 460, damping: 36 }}
                      className="absolute inset-0 rounded-md bg-card shadow-xs border border-border/60"
                    />
                  )}
                  <Truck className="relative z-10 w-3.5 h-3.5" />
                  <span className="relative z-10">Fornecedores</span>
                </button>
              </div>
            </LayoutGroup>
            <span className="ml-auto text-xs font-mono text-muted-foreground tabular-nums">
              {tab === "escolas"
                ? `${escolasVis.length} ${escolasVis.length === 1 ? "escola" : "escolas"}`
                : `${fornsVis.length} ${fornsVis.length === 1 ? "fornecedor" : "fornecedores"}`}
            </span>
          </div>

          {tab === "escolas" ? (
            <div className="grid gap-3.5 lg:grid-cols-[310px_minmax(0,1fr)] items-start lg:items-stretch lg:flex-1 lg:min-h-0">
              <div className="rounded-xl border border-border bg-card p-2.5 lg:overflow-y-auto thin-scroll lg:h-full lg:min-h-0 space-y-2.5">
                {PHASE_ORDER.map((phKey) => {
                  const list = escolasVis.filter((s) => phaseOf(s.phase).key === phKey);
                  if (list.length === 0) return null;
                  const ph = PHASES[phKey];
                  return (
                    <div key={phKey}>
                      <div className="flex items-center justify-between px-1 pb-1">
                        <span className={cn("text-xs font-semibold", ph.text)}>{ph.label}</span>
                        <span className="text-[11px] font-mono text-muted-foreground tabular-nums">{list.length}</span>
                      </div>
                      <div className="space-y-1">
                        {list.map((s) => {
                          const active = (schoolSel?.schoolId ?? null) === s.schoolId;
                          return (
                            <button
                              type="button"
                              key={s.schoolId}
                              onClick={() => setSelSchool(s.schoolId)}
                              title={`${s.name}${s.items.length > 0 ? ` · ${s.items.length} itens` : " — sem lançamento"}`}
                              className={cn(
                                "w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-xs transition-colors text-left",
                                active
                                  ? "bg-primary text-primary-foreground font-semibold"
                                  : "hover:bg-accent/70 text-foreground",
                              )}
                            >
                              {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                              <span className="flex-1 min-w-0 truncate">{s.name}</span>
                              {s.items.length > 0 && (
                                <span className={cn(
                                  "font-mono text-[11px] tabular-nums shrink-0",
                                  active ? "text-primary-foreground/85" : "text-muted-foreground",
                                )}>
                                  {s.items.length}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {escolasVis.length === 0 && (
                  <p className="p-2 text-sm text-muted-foreground">Nenhuma escola encontrada.</p>
                )}
              </div>
              <div className="lg:h-full lg:min-h-0 lg:overflow-y-auto thin-scroll">
                <SchoolDetailPanel s={schoolSel} hasQ={hasQ} nq={nq} />
              </div>
            </div>
          ) : (
            <div className="grid gap-3.5 lg:grid-cols-[260px_minmax(0,1fr)] items-start lg:items-stretch lg:flex-1 lg:min-h-0">
              <div className="hidden lg:block rounded-xl border border-border bg-card lg:overflow-y-auto thin-scroll lg:h-full lg:min-h-0 p-1.5 space-y-0.5">
                {fornsVis.map((g, i) => {
                  const active = (fornSel?.key ?? null) === g.key;
                  return (
                    <button
                      type="button"
                      key={g.key}
                      onClick={() => setSelFornIdx(i)}
                      title={g.name}
                      className={cn(
                        "w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left transition-colors text-xs",
                        active ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-accent/70",
                      )}
                    >
                      {g.isCd
                        ? <Warehouse className="w-3.5 h-3.5 shrink-0" />
                        : g.key === "__adistribuir"
                          ? <Clock className="w-3.5 h-3.5 shrink-0" />
                          : <Truck className="w-3.5 h-3.5 shrink-0" />}
                      <span className="flex-1 min-w-0 truncate">{g.name}</span>
                      <span className={cn("font-mono tabular-nums shrink-0", active ? "text-primary-foreground/85" : "text-muted-foreground")}>
                        {g.itens.length}
                      </span>
                    </button>
                  );
                })}
              </div>
              <select
                aria-label="Selecionar fornecedor"
                className="lg:hidden w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                value={fornSel?.key ?? ""}
                onChange={(e) => setSelFornIdx(Math.max(0, fornsVis.findIndex((g) => g.key === e.target.value)))}
              >
                {fornsVis.map((g) => (
                  <option key={g.key} value={g.key}>{g.name} · {g.itens.length} itens</option>
                ))}
              </select>
              <div className="lg:h-full lg:min-h-0 lg:overflow-y-auto thin-scroll">
                <FornDetailPanel key={fornSel?.key ?? "none"} g={fornSel} pedido={fornPedido} guias={fornSel?.isCd ? guiasVis : []} hasQ={hasQ} nq={nq} />
              </div>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

export function DashboardView() {
  const me = useApp((s) => s.me);
  const setView = useApp((s) => s.setView);
  const setWeek = useApp((s) => s.setWeek);
  const bumpWeeks = useApp((s) => s.bumpWeeks);
  const setSidebarMini = useApp((s) => s.setSidebarMini);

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
  const seqRef = useRef(0);
  const greeting = useSyncExternalStore(
    () => () => {},
    () => formatGreeting(me?.name),
    () => "",
  );

  useEffect(() => {
    let alive = true;
    api<DashboardData>("/api/dashboard")
      .then((d) => { if (alive) setData(d); })
      .catch((e) => toast.error((e as Error).message));
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!detail) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !closeOpen && !heroCloseOpen) setDetail(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, closeOpen, heroCloseOpen]);

  useEffect(() => {
    setSidebarMini(!!detail);
    return () => setSidebarMini(false);
  }, [detail, setSidebarMini]);

  const monthRows = useMemo(() => {
    const first = monthCursor;
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const dow1 = (first.getDay() + 6) % 7;
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - dow1);
    const dowL = (lastDay.getDay() + 6) % 7;
    const end = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() - dowL);
    const weeks = data?.weeks ?? [];
    const rows: { monday: Date; week: LiveWeek | null }[] = [];
    for (let d = new Date(start); d.getTime() <= end.getTime(); d.setDate(d.getDate() + 7)) {
      const monday = new Date(d);
      const lo = monday.getTime();
      const hi = lo + 6 * 86400000;
      const week = weeks.find((w) => {
        const t = dateOnly(w.startDate).getTime();
        return t >= lo && t <= hi;
      }) ?? null;
      rows.push({ monday, week });
    }
    return rows;
  }, [monthCursor, data]);

  const proximas = useMemo(() => {
    const t0 = new Date();
    t0.setHours(0, 0, 0, 0);
    return (data?.weeks ?? [])
      .filter((x) => dateOnly(x.startDate).getTime() > t0.getTime())
      .slice(0, 5);
  }, [data]);

  const schoolPulse = useMemo(() => data?.schoolPulse ?? [], [data?.schoolPulse]);
  const pulseSummary = useMemo(() => summarizePulse(schoolPulse), [schoolPulse]);

  const goWeek = (w: LiveWeek, targetView: "lancamento" | "distribuicao" | "impressos") => {
    setWeek(w.id, w.label, new Date(w.startDate).getUTCFullYear());
    setView(targetView);
  };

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
      if (mySeq !== seqRef.current) return;
      setDetail(d);
    } catch (e) { toast.error((e as Error).message); }
    finally { if (mySeq === seqRef.current) setDetailBusy(false); }
  };

  if (!data) {
    return <NutritionistLoader label="Atualizando o calendário da semana…" />;
  }

  const hero = data.atual;
  const cd = hero && hero.status === "ABERTA" ? countdown(hero.closeDue) : null;

  const steps: PipelineStage[] = hero ? [
    {
      key: "lancamento", step: "01.", label: "Lançamento", icon: PencilLine,
      state: hero.status === "ABERTA" ? "active" : "done",
      meta: `${pulseSummary.lancadas}/${pulseSummary.total} escolas`,
      onClick: () => goWeek(hero, "lancamento"),
    },
    {
      key: "fechamento", step: "02.", label: "Fechamento", icon: Lock,
      state: hero.status === "ABERTA" ? "todo" : "done",
      meta: cd ? cd.txt : `Fechada · ${fmtBR(dateOnly(hero.closeDue))}`,
      onClick: hero.status === "ABERTA" && isGestor(me) ? () => setHeroCloseOpen(true) : undefined,
    },
    {
      key: "distribuicao", step: "03.", label: "Distribuição", icon: Split,
      state: hero.status === "FECHADA" ? "active" : hero.status === "ENVIADA" ? "done" : "todo",
      meta: hero.status === "FECHADA"
        ? (isGestor(me) ? "Definir divisão" : "Com Adm ou Nutricionista")
        : hero.status === "ENVIADA" ? "Divisão enviada" : "Após o fechamento",
      onClick: hero.status === "FECHADA" && isGestor(me) ? () => goWeek(hero, "distribuicao") : undefined,
    },
    {
      key: "despacho", step: "04.", label: "Despacho CD", icon: Truck,
      state: hero.status === "ENVIADA" ? (hero.guiasPend && hero.guiasPend > 0 ? "active" : "done") : "todo",
      meta: hero.status === "ENVIADA"
        ? (hero.guiasPend && hero.guiasPend > 0 ? `${hero.guiasPend} guias a confirmar` : "Guias confirmadas")
        : "Guias do CD",
      onClick: hero.status === "ENVIADA" ? () => goWeek(hero, "impressos") : undefined,
    },
  ] : [];

  const primaryAction = hero
    ? getHeroPrimaryAction(hero.status, isGestor(me), semLancamento(hero))
    : null;

  const navMonth = (dir: 1 | -1) =>
    setMonthCursor(new Date(monthCursor.getFullYear(), monthCursor.getMonth() + dir, 1));
  const goToday = () => {
    const d = new Date();
    setMonthCursor(new Date(d.getFullYear(), d.getMonth(), 1));
  };
  const jumpHeroMonth = () => {
    if (!hero) return;
    const d = dateOnly(hero.startDate);
    setMonthCursor(new Date(d.getFullYear(), d.getMonth(), 1));
  };

  return (
    <div className={cn("p-4 sm:p-6 mx-auto space-y-5", detail ? "max-w-[1600px]" : "max-w-7xl")}>
      {!detail && (
        <>
          {/* Cabeçalho enxuto com saudação discreta por turno */}
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight leading-tight text-balance">
              Central da semana
            </h1>
            {greeting && (
              <p className="text-sm font-medium text-muted-foreground">
                {greeting}
              </p>
            )}
          </div>

          {/* 1. Calendário interativo — protagonista da página inicial */}
          <CalendarCard
            rows={monthRows}
            month={monthCursor}
            onNav={navMonth}
            onToday={goToday}
            onOpen={openWeek}
            focusId={null}
            heroWeek={hero}
            onJumpHeroMonth={jumpHeroMonth}
            compact={false}
            podeCadastros={isGestor(me)}
          />

          {/* 2. Painel da semana em foco (indicadores + pipeline das 4 etapas) */}
          {hero && primaryAction ? (
            <HeroMissionControl
              hero={hero}
              countdownText={cd?.txt ?? null}
              countdownLate={cd?.late ?? false}
              pulseSummary={pulseSummary}
              valorEstimado={data.resumo?.valorEstimado ?? 0}
              totalLinhas={data.resumo?.totalLinhas ?? 0}
              steps={steps}
              primaryAction={primaryAction}
              secondaryLabel={semLancamento(hero) ? "Ver grade" : "Conferir detalhes"}
              onPrimary={() => goWeek(hero, primaryAction.target)}
              onDetails={() => openWeek(hero)}
            />
          ) : (
            <div className="surface-panel rounded-2xl p-6 text-sm text-muted-foreground">
              Nenhuma semana cadastrada neste período.
            </div>
          )}

          {/* 3. Faixa operacional em 3 colunas */}
          <div className="grid gap-4 lg:grid-cols-3 items-stretch">
            {/* Pendências */}
            <section className="surface-panel rounded-2xl overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-border/80 flex items-center justify-between">
                <h3 className="text-sm font-bold tracking-tight">Pendências</h3>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {data.pendencias.length}
                </span>
              </div>
              <div className="p-3 space-y-1.5 flex-1">
                {data.pendencias.length === 0 ? (
                  <p className="px-2 py-4 text-sm text-muted-foreground">
                    Nenhuma pendência em aberto. Tudo em dia.
                  </p>
                ) : (
                  data.pendencias.map((p) => {
                    const soAviso = p.kind === "distribuir" && !isGestor(me);
                    const corpo = (
                      <>
                        {p.kind === "lancamento" && <PencilLine className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />}
                        {p.kind === "conferencia" && <ShieldCheck className="w-4 h-4 text-destructive shrink-0" />}
                        {p.kind === "distribuir" && <Split className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />}
                        {p.kind === "despacho" && <Truck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
                        <span className="flex-1 text-xs leading-snug">{p.label}</span>
                        {!soAviso && (
                          <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0 transition-transform group-hover:translate-x-0.5" />
                        )}
                      </>
                    );
                    return soAviso ? (
                      <div
                        key={`${p.kind}|${p.weekId ?? ""}|${p.label}`}
                        className="w-full flex items-center gap-2.5 text-left rounded-xl border border-border/70 px-3 py-2.5"
                      >
                        {corpo}
                      </div>
                    ) : (
                      <button
                        type="button"
                        key={`${p.kind}|${p.weekId ?? ""}|${p.label}`}
                        onClick={() => {
                          const wk = data.weeks.find((x) => x.id === p.weekId);
                          if (wk) {
                            goWeek(
                              wk,
                              p.kind === "lancamento" || p.kind === "conferencia"
                                ? "lancamento"
                                : p.kind === "distribuir"
                                  ? "distribuicao"
                                  : "impressos",
                            );
                          }
                        }}
                        className="group w-full flex items-center gap-2.5 text-left rounded-xl border border-border/75 px-3 py-2.5 hover:border-primary/40 hover:bg-accent/40 transition-all"
                      >
                        {corpo}
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            {/* Próximas semanas */}
            <section className="surface-panel rounded-2xl overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-border/80 flex items-center justify-between">
                <h3 className="text-sm font-bold tracking-tight flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-primary" /> Próximas semanas
                </h3>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {proximas.length}
                </span>
              </div>
              <div className="p-3 space-y-1 flex-1">
                {proximas.length === 0 ? (
                  <p className="px-2 py-4 text-sm text-muted-foreground">
                    {isGestor(me)
                      ? "Nada marcado à frente — o calendário do ano é gerado em Cadastros."
                      : "Nada marcado à frente — o calendário do ano é gerado pelo Adm."}
                  </p>
                ) : (
                  proximas.map((x) => {
                    const xs = STATUS[x.status] ?? STATUS.ABERTA;
                    return (
                      <button
                        type="button"
                        key={x.id}
                        onClick={() => openWeek(x)}
                        className="group w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 hover:bg-accent/50 transition-colors text-left"
                      >
                        <span className={cn("w-1 h-5 rounded-full shrink-0", xs.accentBar)} />
                        <span className="font-mono font-semibold text-xs tabular-nums">{fmtBR(x.startDate)}</span>
                        <span className={cn("text-xs truncate", xs.toneText)}>{weekTxt(x)}</span>
                        <span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
                          fecha {fmtBR(dateOnly(x.closeDue))}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            {/* Estoque CD */}
            <section className="surface-panel rounded-2xl overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-border/80 flex items-center justify-between">
                <h3 className="text-sm font-bold tracking-tight flex items-center gap-2">
                  <Boxes className="w-4 h-4 text-primary" /> Estoque CD
                </h3>
                <button
                  type="button"
                  onClick={() => setView("estoque")}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Abrir CD
                </button>
              </div>
              <div className="p-3 space-y-1.5 flex-1">
                {data.estoqueAlertas.length === 0 ? (
                  <p className="px-2 py-4 text-sm text-muted-foreground">
                    Saldo disponível positivo em todos os itens do CD.
                  </p>
                ) : (
                  data.estoqueAlertas.map((a) => (
                    <button
                      type="button"
                      key={a.name}
                      onClick={() => setView("estoque")}
                      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs hover:bg-destructive/5 transition-colors"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-destructive shrink-0" />
                      <span className="flex-1 min-w-0 truncate font-medium">{a.name}</span>
                      <span className="font-mono font-semibold text-destructive tabular-nums shrink-0">
                        {a.available < 0 ? `${a.available.toLocaleString("pt-BR")} ${a.unit}` : "esgotado"}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </section>
          </div>
        </>
      )}

      {/* Modo foco com calendário compacto + painel de conferência */}
      {detail && (
        <div className="grid gap-4 lg:grid-cols-[minmax(300px,370px)_minmax(0,1fr)] items-start">
          <div className="min-w-0 lg:sticky lg:top-6 space-y-3.5">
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
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="surface-panel rounded-2xl p-3"
            >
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
                    type="button"
                    aria-label="Limpar busca"
                    onClick={() => setQ("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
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
          onGoConference={() => {
            setCloseOpen(false);
            setWeek(detail.week.id);
            setView("lancamento");
          }}
          onClosed={() => {
            bumpWeeks();
            api<DashboardData>("/api/dashboard").then(setData).catch(() => void 0);
            openWeek(detail.week, true);
          }}
        />
      )}

      {hero && (
        <CloseWeekDialog
          weekId={hero.id}
          label={hero.label}
          open={heroCloseOpen}
          onOpenChange={setHeroCloseOpen}
          onGoConference={() => {
            setHeroCloseOpen(false);
            setWeek(hero.id);
            setView("lancamento");
          }}
          onClosed={() => {
            bumpWeeks();
            api<DashboardData>("/api/dashboard").then(setData).catch(() => void 0);
          }}
        />
      )}
    </div>
  );
}
