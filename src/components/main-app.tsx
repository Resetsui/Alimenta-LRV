"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession, signOut } from "next-auth/react";
import { useApp, api, fmtBR, dateOnly, readStoredWeek, writeStoredWeek, type ViewKey, type Me } from "@/store/app-store";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BrandLogo } from "@/components/brand-logo";
import { cn } from "@/lib/utils";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { toast } from "sonner";
import {
  Home, PencilLine, Split, Printer, Boxes, FileBarChart,
  Settings, ScrollText, Moon, Sun, LogOut, CalendarDays,
  ChevronDown, ChevronLeft, ChevronRight, Check, AlertTriangle, Menu, X,
} from "lucide-react";
import { adjacentWeeks, cycleStageState, groupWeeksByMonth, type CycleStageKey } from "@/lib/week-nav";
import { NutritionistLoader } from "@/components/nutritionist-loader";
import { PrimeiroAcessoDialog } from "@/components/primeiro-acesso-dialog";

// ─── Views ───────────────────────────────────────────────────────────────────
import { DashboardView } from "@/components/views/dashboard";
import { LancamentoView } from "@/components/views/lancamento";
import { DistribuicaoView } from "@/components/views/distribuicao";
import { ImpressosView } from "@/components/views/impressos";
import { EstoqueView } from "@/components/views/estoque";
import { RelatoriosView } from "@/components/views/relatorios";
import { CadastrosView } from "@/components/views/cadastros";
import { AuditoriaView } from "@/components/views/auditoria";
import { isGestor } from "@/lib/roles";

const NAV: { key: ViewKey; label: string; icon: React.ElementType; gestorOnly?: boolean }[] = [
  { key: "painel", label: "Iniciar", icon: Home },
  { key: "lancamento", label: "Lançamento", icon: PencilLine },
  { key: "distribuicao", label: "Distribuição", icon: Split, gestorOnly: true },
  { key: "impressos", label: "Impressos", icon: Printer },
  { key: "estoque", label: "Estoque CD", icon: Boxes },
  { key: "relatorios", label: "Relatórios", icon: FileBarChart },
  { key: "cadastros", label: "Cadastros", icon: Settings, gestorOnly: true },
];

interface WeekOpt {
  id: string; label: string; status: string; startDate: string;
  closeDue: string; deliveryDate: string | null; semester: number; monthIndex: number; year: number;
}
interface OnlineUser { id: string; name: string; role: string }

const ROLE_TAG: Record<string, string> = { ADMIN: "adm", NUTRI: "nutrição", ESTOQUE: "CD" };
const WEEK_VIEWS = ["lancamento", "distribuicao", "impressos"];

export function MainApp() {
  const { data: session, update: updateSession } = useSession();
  // v0.6.15 — conta que entrou pelo primeiro acesso (sem senha ainda): o
  // sistema só abre o cadastro da senha. Nenhum efeito abaixo roda enquanto
  // isso não for feito — toda rota devolve 401 para essa sessão.
  const pendente = session?.user?.senhaPendente === true;
  const me = useApp((s) => s.me);
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const setMe = useApp((s) => s.setMe);
  const activeWeekId = useApp((s) => s.activeWeekId);
  const weekLabel = useApp((s) => s.weekLabel);
  const setWeek = useApp((s) => s.setWeek);
  const weeksRev = useApp((s) => s.weeksRev);
  const sidebarMini = useApp((s) => s.sidebarMini);

  const [weeks, setWeeks] = useState<WeekOpt[]>([]);
  const [online, setOnline] = useState<OnlineUser[]>([]);
  const [dark, setDark] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [weekOpen, setWeekOpen] = useState(false);
  const [yearOpts, setYearOpts] = useState<number[]>([]);
  const [selYear, setSelYear] = useState(() => readStoredWeek().year ?? new Date().getFullYear());
  const [loadingWeeks, setLoadingWeeks] = useState(true);
  const firstRun = useRef(true);

  const autoSyncDone = useRef(false);
  useEffect(() => {
    if (pendente || autoSyncDone.current || !isGestor(me)) return;
    autoSyncDone.current = true;
    api<{ ran: boolean; at: string | null; atualizados?: number; recebimentos?: { entradas: number } | null }>("/api/sync-saldos?auto=1")
      .then((r) => {
        if (!r.ran) return;
        const e = r.recebimentos?.entradas ?? 0;
        toast.success(
          `Saldos sincronizados com o contratos${e > 0 ? ` — ${e} entrada${e > 1 ? "s" : ""} no estoque` : ""}`,
        );
      })
      .catch(() => { /* offline — o botão manual segue lá */ });
  }, [pendente, me]);

  useEffect(() => {
    if (session?.user && !pendente) {
      setMe({ id: session.user.id, name: session.user.name ?? "", role: (session.user.role as Me["role"]) ?? "NUTRI" });
    }
  }, [session, pendente, setMe]);

  useEffect(() => {
    const isDark = localStorage.getItem("lrv-theme") === "dark";
    document.documentElement.classList.toggle("dark", isDark);
    const id = requestAnimationFrame(() => setDark(isDark));
    return () => cancelAnimationFrame(id);
  }, []);

  const toggleDark = useCallback(() => {
    setDark((prev) => {
      const next = !prev;
      localStorage.setItem("lrv-theme", next ? "dark" : "light");
      document.documentElement.classList.toggle("dark", next);
      return next;
    });
  }, []);

  const loadWeeks = useCallback(async (year: number) => {
    setLoadingWeeks(true);
    try {
      const r = await api<{ weeks: WeekOpt[] }>(`/api/weeks?year=${year}`);
      setWeeks(r.weeks);
      setYearOpts((prev) => [...new Set([...prev, ...r.weeks.map((w) => w.year)])].sort((a, b) => b - a));
      if (firstRun.current) {
        firstRun.current = false;
        const now = Date.now() - 7 * 86400000;
        const cand = r.weeks.find((w) => dateOnly(w.startDate).getTime() >= now) ?? r.weeks[r.weeks.length - 1];
        if (cand && (!activeWeekId || !r.weeks.some((w) => w.id === activeWeekId))) {
          setWeek(cand.id, cand.label, cand.year);
        }
      }
      const aw = useApp.getState().activeWeekId;
      const cur = aw ? r.weeks.find((w) => w.id === aw) : null;
      if (cur) writeStoredWeek({ id: cur.id, label: cur.label, year: cur.year });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoadingWeeks(false);
    }
  }, [activeWeekId, setWeek]);

  useEffect(() => {
    if (pendente) return;
    const id = requestAnimationFrame(() => { void loadWeeks(selYear); });
    return () => cancelAnimationFrame(id);
  }, [pendente, selYear, weeksRev, loadWeeks]);

  // presença + hidratação do usuário em modo offline (sem tela de login)
  useEffect(() => {
    if (pendente) return;
    let alive = true;
    const ping = async () => {
      try {
        const r = await api<{ me?: { id: string; name: string; role: string }; online: OnlineUser[] }>("/api/ping", { method: "POST" });
        if (!alive) return;
        setOnline(r.online);
        if (r.me && !session?.user) {
          setMe({ id: r.me.id, name: r.me.name, role: (r.me.role as Me["role"]) ?? "ADMIN" });
        }
      } catch { /* offline momentâneo */ }
    };
    ping();
    const t = setInterval(ping, 45000);
    return () => { alive = false; clearInterval(t); };
  }, [pendente, session, setMe]);

  const activeWeek = useMemo(() => weeks.find((w) => w.id === activeWeekId) ?? null, [weeks, activeWeekId]);
  const monthGroups = useMemo(() => groupWeeksByMonth(weeks), [weeks]);
  const { prev: prevWeek, next: nextWeek } = useMemo(() => adjacentWeeks(weeks, activeWeekId), [weeks, activeWeekId]);
  const nav = NAV.filter((n) => !n.gestorOnly || isGestor(me));
  const cycleSteps = useMemo(() => {
    const all: { key: CycleStageKey; label: string; icon: React.ElementType; gestorOnly?: boolean }[] = [
      { key: "lancamento", label: "Lançamento", icon: PencilLine },
      { key: "distribuicao", label: "Distribuição", icon: Split, gestorOnly: true },
      { key: "impressos", label: "Impressos", icon: Printer },
    ];
    return all.filter((s) => !s.gestorOnly || isGestor(me));
  }, [me]);

  // v0.6.15 — primeiro acesso: só o cadastro da senha aparece (ver pendente)
  if (pendente && session?.user) {
    return (
      <div className="min-h-dvh bg-background">
        <div className="flex items-center gap-2.5 p-6">
          <BrandLogo className="w-9 h-9 drop-shadow-xs" />
          <div className="leading-tight">
            <div className="font-bold tracking-tight text-[15px]">LRV Alimenta</div>
            <div className="text-[11px] text-muted-foreground">Lucas do Rio Verde</div>
          </div>
        </div>
        <PrimeiroAcessoDialog
          nome={session.user.name ?? ""}
          email={session.user.email ?? ""}
          onConcluido={async () => { await updateSession(); }}
        />
      </div>
    );
  }

  if (!me) {
    return (
      <NutritionistLoader
        variant="fullscreen"
        label="Preparando o painel…"
        hint="Carregando seu acesso e o ciclo da semana."
      />
    );
  }

  return (
    <div className="h-dvh overflow-hidden flex bg-background">
      {/* ─── Sidebar com indicador de navegação por mola ────────────────── */}
      <aside
        className={cn(
          "no-print fixed lg:static z-40 inset-y-0 left-0 shrink-0 bg-sidebar border-r border-sidebar-border flex flex-col transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] overflow-hidden",
          "w-[252px]",
          sidebarMini && "lg:w-[70px]",
          menuOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
        )}
      >
        {/* Marca */}
        <div className={cn(
          "h-15 flex items-center gap-2.5 border-b border-sidebar-border shrink-0",
          sidebarMini ? "lg:justify-center lg:px-0" : "px-4",
        )}>
          <BrandLogo
            className="w-9 h-9 drop-shadow-xs transition-transform duration-200 hover:scale-[1.04]"
            title={sidebarMini ? "LRV Alimenta" : undefined}
          />
          <div className={cn("leading-tight whitespace-nowrap transition-opacity duration-200", sidebarMini && "lg:hidden")}>
            <div className="font-bold tracking-tight text-[15px]">LRV Alimenta</div>
            <div className="text-[11px] text-muted-foreground">Lucas do Rio Verde</div>
          </div>
          <button
            type="button"
            aria-label="Fechar menu"
            className="ml-auto lg:hidden p-1.5 rounded-lg hover:bg-sidebar-accent"
            onClick={() => setMenuOpen(false)}
          >
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>

        {/* Navegação com layoutId spring */}
        <nav aria-label="Navegação principal" className="flex-1 p-2.5 space-y-0.5 overflow-y-auto thin-scroll">
          <LayoutGroup id="main-sidebar-nav">
            <div className={cn(
              "px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground/80",
              sidebarMini && "lg:hidden",
            )}>
              Ciclo semanal
            </div>
            {nav.map((n) => {
              const active = view === n.key;
              return (
                <React.Fragment key={n.key}>
                  {n.key === "estoque" && (
                    <div className={cn(
                      "px-2.5 pt-3.5 pb-1 text-[11px] font-medium text-muted-foreground/80",
                      sidebarMini && "lg:hidden",
                    )}>
                      Gestão e consulta
                    </div>
                  )}
                  <button
                    type="button"
                    title={sidebarMini ? n.label : undefined}
                    aria-current={active ? "page" : undefined}
                    onClick={() => { setView(n.key); setMenuOpen(false); }}
                    className={cn(
                      "relative w-full flex items-center rounded-lg h-10 text-sm font-medium transition-colors whitespace-nowrap shrink-0",
                      sidebarMini ? "lg:justify-center lg:px-0" : "gap-3 px-3",
                      active
                        ? "text-primary-foreground"
                        : "text-foreground/75 hover:text-foreground hover:bg-sidebar-accent/70",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="nav-active-pill"
                        transition={{ type: "spring", stiffness: 420, damping: 34 }}
                        className="absolute inset-0 rounded-lg bg-primary shadow-xs"
                      />
                    )}
                    <n.icon className="relative z-10 w-[18px] h-[18px] shrink-0" />
                    <span className={cn("relative z-10 whitespace-nowrap", sidebarMini && "lg:hidden")}>
                      {n.label}
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
          </LayoutGroup>
        </nav>

        {/* Rodapé do usuário */}
        <div className="p-2.5 border-t border-sidebar-border shrink-0">
          <div className={cn(
            "rounded-xl bg-muted/55 border border-border/70 p-2.5 transition-colors",
            sidebarMini && "lg:bg-transparent lg:border-0 lg:p-0",
          )}>
            <div className={cn("flex items-center gap-2.5", sidebarMini && "lg:justify-center")}>
              <div className="relative shrink-0" title={sidebarMini ? me.name : undefined}>
                <div className="w-8 h-8 rounded-full bg-primary/15 text-primary grid place-items-center text-[11px] font-bold font-mono">
                  {me.name.split(" ").map((p) => p[0]).slice(0, 2).join("")}
                </div>
              </div>
              <div className={cn("min-w-0 leading-tight", sidebarMini && "lg:hidden")}>
                <div className="text-xs font-semibold truncate">{me.name}</div>
                <div className="text-[11px] text-muted-foreground truncate">
                  {me.role === "ADMIN" ? "Administrador" : me.role === "ESTOQUE" ? "Estoquista" : "Nutricionista"}
                  {activeWeek ? ` · ${activeWeek.semester}º sem` : ""}
                </div>
              </div>
              {online.filter((o) => o.id !== me.id).length > 0 && (
                <div
                  className={cn("ml-auto flex items-center -space-x-1.5", sidebarMini && "lg:hidden")}
                  title={online.map((o) => `${o.name} (${ROLE_TAG[o.role] ?? o.role})`).join("\n")}
                >
                  {online.filter((o) => o.id !== me.id).slice(0, 3).map((o) => (
                    <div
                      key={o.id}
                      className={cn(
                        "w-6 h-6 rounded-full border-2 border-card grid place-items-center text-[9px] font-bold text-white",
                        o.role === "ADMIN" ? "bg-primary" : o.role === "ESTOQUE" ? "bg-amber-600" : "bg-emerald-600",
                      )}
                    >
                      {o.name.split(" ").map((p) => p[0]).slice(0, 2).join("")}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={cn("mt-2.5 pt-2 border-t border-border/60 flex items-center gap-2 text-xs", sidebarMini && "lg:border-0 lg:pt-0 lg:justify-center")}>
              <button
                type="button"
                title={sidebarMini ? "Auditoria" : undefined}
                onClick={() => { setView("auditoria"); setMenuOpen(false); }}
                className={cn(
                  "flex items-center gap-1.5 font-medium transition-colors hover:text-primary",
                  view === "auditoria" ? "text-primary" : "text-muted-foreground",
                )}
              >
                <ScrollText className="w-3.5 h-3.5" />
                <span className={cn("whitespace-nowrap", sidebarMini && "lg:hidden")}>Auditoria</span>
              </button>
              {session?.user && (
                <button
                  type="button"
                  title={sidebarMini ? "Sair" : undefined}
                  onClick={() => signOut({ callbackUrl: "/" })}
                  className="flex items-center gap-1.5 font-medium text-muted-foreground transition-colors hover:text-destructive"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className={cn("whitespace-nowrap", sidebarMini && "lg:hidden")}>Sair</span>
                </button>
              )}
              <button
                type="button"
                onClick={toggleDark}
                aria-label={dark ? "Ativar tema claro" : "Ativar tema escuro"}
                className="ml-auto w-7 h-7 grid place-items-center rounded-lg hover:bg-accent text-muted-foreground hover:text-foreground transition-colors shrink-0"
                title={dark ? "Tema claro" : "Tema escuro"}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={dark ? "sun" : "moon"}
                    initial={{ opacity: 0, rotate: -45, scale: 0.7 }}
                    animate={{ opacity: 1, rotate: 0, scale: 1 }}
                    exit={{ opacity: 0, rotate: 45, scale: 0.7 }}
                    transition={{ duration: 0.16 }}
                    className="grid place-items-center"
                  >
                    {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
                  </motion.span>
                </AnimatePresence>
              </button>
            </div>
          </div>
        </div>
      </aside>

      {menuOpen && (
        <div
          className="no-print fixed inset-0 z-30 bg-black/40 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMenuOpen(false)}
        />
      )}

      {/* ─── Conteúdo principal ──────────────────────────────────────────── */}
      <div className="flex-1 min-w-0 flex flex-col">
        {WEEK_VIEWS.includes(view) ? (
          <header className="no-print h-14 shrink-0 border-b border-border bg-card/85 backdrop-blur-md supports-[backdrop-filter]:bg-card/75 flex items-center justify-between gap-3 px-4 sticky top-0 z-20">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                aria-label="Abrir menu"
                className="lg:hidden p-1.5 -ml-1 rounded-lg hover:bg-accent shrink-0"
                onClick={() => setMenuOpen(true)}
              >
                <Menu className="w-5 h-5" />
              </button>

              {/* Navegador de semana 1-clique: < [Semana ▾] > */}
              <div className="inline-flex items-center h-9 rounded-xl border border-border bg-background/90 shadow-2xs shrink-0 overflow-hidden divide-x divide-border/80">
                <button
                  type="button"
                  disabled={!prevWeek}
                  onClick={() => prevWeek && setWeek(prevWeek.id, prevWeek.label, prevWeek.year)}
                  title={prevWeek ? `Semana anterior: ${prevWeek.label}` : "Primeira semana do ano"}
                  aria-label="Semana anterior"
                  className="w-8 h-full grid place-items-center text-muted-foreground hover:text-foreground hover:bg-accent/60 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <Popover open={weekOpen} onOpenChange={setWeekOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      title="Escolher semana"
                      className="flex items-center gap-2 h-full px-3 hover:bg-accent/60 transition-colors text-sm font-semibold whitespace-nowrap data-[state=open]:bg-accent/60"
                    >
                      <CalendarDays className="w-4 h-4 text-primary shrink-0" />
                      <span className="truncate max-w-[9.5rem] sm:max-w-[12.5rem] tabular-nums">
                        {weekLabel || "Escolher semana"}
                      </span>
                      {activeWeek && (
                        <span className={cn(
                          "hidden sm:inline text-xs font-medium",
                          activeWeek.status === "ABERTA" && "text-amber-600 dark:text-amber-400",
                          activeWeek.status === "FECHADA" && "text-sky-600 dark:text-sky-400",
                          activeWeek.status === "ENVIADA" && "text-emerald-600 dark:text-emerald-400",
                        )}>
                          · {activeWeek.status === "ABERTA" ? "aberta" : activeWeek.status === "FECHADA" ? "fechada" : "enviada"}
                        </span>
                      )}
                      <ChevronDown className={cn("w-3.5 h-3.5 text-muted-foreground transition-transform duration-200", weekOpen && "rotate-180")} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    sideOffset={6}
                    onOpenAutoFocus={(e) => e.preventDefault()}
                    className="w-80 max-h-[440px] overflow-y-auto thin-scroll rounded-2xl p-2 shadow-xl"
                  >
                    <div className="flex items-center gap-1 px-2 pb-2 mb-1.5 border-b border-border/70 text-xs">
                      <span className="text-muted-foreground mr-1">Ano</span>
                      {yearOpts.map((y) => (
                        <button
                          type="button"
                          key={y}
                          onClick={() => setSelYear(y)}
                          className={cn(
                            "px-2.5 py-1 rounded-lg font-mono font-semibold transition-colors",
                            y === selYear ? "bg-primary text-primary-foreground" : "hover:bg-accent text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {y}
                        </button>
                      ))}
                    </div>

                    {loadingWeeks && <div className="p-4 text-sm text-muted-foreground">Carregando…</div>}
                    {!loadingWeeks && weeks.length === 0 && (
                      <div className="p-4 text-sm text-muted-foreground">Nenhuma semana — gere o calendário em Cadastros.</div>
                    )}

                    <div className="space-y-2">
                      {monthGroups.map((group) => (
                        <div key={group.monthIndex} className="space-y-0.5">
                          <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                            {group.monthLabel}
                          </div>
                          {group.weeks.map((w) => {
                            const selected = w.id === activeWeekId;
                            const late = w.status === "ABERTA" && new Date(w.closeDue) < new Date();
                            return (
                              <button
                                type="button"
                                key={w.id}
                                onClick={() => { setWeek(w.id, w.label, w.year); setWeekOpen(false); }}
                                className={cn(
                                  "w-full flex items-center gap-2 px-2.5 h-9 rounded-lg text-sm transition-colors",
                                  selected ? "bg-primary/10 text-primary font-semibold" : "hover:bg-accent",
                                )}
                              >
                                <span className="flex-1 text-left tabular-nums">{w.label}</span>
                                {late && <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                                <span className={cn(
                                  "text-xs font-medium",
                                  w.status === "ABERTA" ? "text-amber-600 dark:text-amber-400" :
                                  w.status === "FECHADA" ? "text-sky-600 dark:text-sky-400" : "text-emerald-600 dark:text-emerald-400",
                                )}>
                                  {w.status === "ABERTA" ? "aberta" : w.status === "FECHADA" ? "fechada" : "enviada"}
                                </span>
                                {selected && <Check className="w-4 h-4 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>

                <button
                  type="button"
                  disabled={!nextWeek}
                  onClick={() => nextWeek && setWeek(nextWeek.id, nextWeek.label, nextWeek.year)}
                  title={nextWeek ? `Próxima semana: ${nextWeek.label}` : "Última semana do ano"}
                  aria-label="Próxima semana"
                  className="w-8 h-full grid place-items-center text-muted-foreground hover:text-foreground hover:bg-accent/60 disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {activeWeek && (
                <div className="hidden 2xl:flex items-center gap-2 text-xs text-muted-foreground pl-1 whitespace-nowrap">
                  <span>Fecha {fmtBR(activeWeek.closeDue)} 15h</span>
                  <span aria-hidden="true">·</span>
                  <span>Consumo {activeWeek.deliveryDate ? fmtBR(activeWeek.deliveryDate) : "a definir"}</span>
                </div>
              )}
            </div>

            {/* Trilho clicável do ciclo semanal: Lançamento › Distribuição › Impressos */}
            <nav aria-label="Etapas do ciclo semanal" className="hidden md:flex items-center shrink-0">
              <LayoutGroup id="week-cycle-stepper">
                <div className="inline-flex items-center gap-0.5 rounded-xl bg-muted/85 p-1 border border-border/75">
                  {cycleSteps.map((step, idx) => {
                    const active = view === step.key;
                    const stageState = cycleStageState(step.key, activeWeek?.status);
                    const Icon = step.icon;
                    return (
                      <React.Fragment key={step.key}>
                        {idx > 0 && (
                          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/45 shrink-0" aria-hidden="true" />
                        )}
                        <button
                          type="button"
                          onClick={() => setView(step.key)}
                          aria-current={active ? "step" : undefined}
                          className={cn(
                            "relative inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0",
                            active
                              ? "text-foreground"
                              : stageState === "done"
                                ? "text-emerald-700 dark:text-emerald-400 hover:text-foreground"
                                : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {active && (
                            <motion.span
                              layoutId="week-cycle-active"
                              transition={{ type: "spring", stiffness: 440, damping: 34 }}
                              className="absolute inset-0 rounded-lg bg-card shadow-xs border border-border/80"
                            />
                          )}
                          {stageState === "done" && !active ? (
                            <Check className="relative z-10 w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <Icon className={cn("relative z-10 w-3.5 h-3.5 shrink-0", active && "text-primary")} />
                          )}
                          <span className="relative z-10">{step.label}</span>
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              </LayoutGroup>
            </nav>
          </header>
        ) : (
          <header className="no-print h-14 shrink-0 flex items-center justify-between px-4 border-b border-border/60 bg-card/80 backdrop-blur-md lg:hidden">
            <button
              type="button"
              aria-label="Abrir menu"
              className="p-1.5 -ml-1 rounded-lg hover:bg-accent"
              onClick={() => setMenuOpen(true)}
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2">
              <BrandLogo className="w-7 h-7" />
              <span className="font-bold tracking-tight text-sm">LRV Alimenta</span>
            </div>
            <div className="w-8" />
          </header>
        )}

        {/* View com entrada imediata (sem atraso de saída da aba anterior) */}
        <main className="flex-1 min-h-0 overflow-y-auto thin-scroll">
          <motion.div
            key={view}
            initial={{ opacity: 0.01 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
            className="h-full"
          >
            {view === "painel" && <DashboardView />}
            {view === "lancamento" && <LancamentoView />}
            {view === "distribuicao" && <DistribuicaoView />}
            {view === "impressos" && <ImpressosView />}
            {view === "estoque" && <EstoqueView />}
            {view === "relatorios" && <RelatoriosView />}
            {view === "cadastros" && <CadastrosView />}
            {view === "auditoria" && <AuditoriaView />}
          </motion.div>
        </main>
      </div>
    </div>
  );
}
