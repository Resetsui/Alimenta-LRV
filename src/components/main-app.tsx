"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession, signOut } from "next-auth/react";
import { useApp, api, fmtBR, dateOnly, readStoredWeek, writeStoredWeek, type ViewKey, type Me } from "@/store/app-store";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import {
  Home, PencilLine, Split, Printer, Boxes, FileBarChart,
  Settings, ScrollText, Leaf, Moon, Sun, LogOut, CalendarDays,
  ChevronDown, Check, AlertTriangle, LoaderCircle, Menu, X,
} from "lucide-react";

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
  // v0.56 — "gestorOnly" = Adm + Nutrição (antes adminOnly: a Nutrição não
  // via Distribuição nem Cadastros; agora tem o dia a dia inteiro, menos usuários)
  // v0.18 — "Painel" virou "Iniciar": é a porta de entrada do fluxo semanal
  // (semana em andamento → pendências → calendário), não só um painel de dados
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

// v0.40 — views que trabalham SOBRE uma semana: só nelas a topbar mostra o
// seletor de semana (o Iniciar tem o mini-cal próprio; Cadastros/Auditoria
// não dependem de semana nenhuma)
// v0.41 — só as views que TRABALHAM sobre uma semana têm a topbar (com o
// seletor). Estoque/Relatórios não usam a semana ativa e Iniciar/Cadastros/
// Auditoria já têm o próprio título — a barra ali só repetia o nome da página.
const WEEK_VIEWS = ["lancamento", "distribuicao", "impressos"];

export function MainApp() {
  const { data: session } = useSession();
  const me = useApp((s) => s.me);
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const setMe = useApp((s) => s.setMe);
  const activeWeekId = useApp((s) => s.activeWeekId);
  const weekLabel = useApp((s) => s.weekLabel);
  const setWeek = useApp((s) => s.setWeek);
  const weeksRev = useApp((s) => s.weeksRev);
  const sidebarMini = useApp((s) => s.sidebarMini); // v0.33 — ícones só, no modo foco
  const [weeks, setWeeks] = useState<WeekOpt[]>([]);
  const [online, setOnline] = useState<OnlineUser[]>([]);
  const [dark, setDark] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // v0.29 — seletor de semana virou Popover Radix: fecha ao clicar fora / Esc,
  // abre por portal (por cima das colunas sticky z-30 do lançamento) e anima.
  const [weekOpen, setWeekOpen] = useState(false);
  const [yearOpts, setYearOpts] = useState<number[]>([]);
  // v0.45 — abre no ano da semana persistida (semana de dezembro do ano
  // passado tem que reabrir no ano dela, não no corrente)
  const [selYear, setSelYear] = useState(() => readStoredWeek().year ?? new Date().getFullYear());
  const [loadingWeeks, setLoadingWeeks] = useState(true);
  const firstRun = useRef(true);
  // v0.24 — auto-sync 1× por sessão: se o admin abrir o sistema com a última
  // sincronização passada de 2h, o servidor sincroniza saldos + recebimentos
  // sozinho (GET ?auto=1) e aqui só avisa com 1 toast. Não admin: nada (a
  // sincronização diária do cron cobre; o botão manual continua no Cadastros).
  const autoSyncDone = useRef(false);
  useEffect(() => {
    // v0.56 — vale para Adm e Nutrição (ambos têm a sincronização manual no Cadastros)
    if (autoSyncDone.current || !isGestor(me)) return;
    autoSyncDone.current = true;
    api<{ ran: boolean; at: string | null; atualizados?: number; recebimentos?: { entradas: number } | null }>("/api/sync-saldos?auto=1")
      .then((r) => {
        if (!r.ran) return;
        const e = r.recebimentos?.entradas ?? 0;
        toast.success(
          `Saldos sincronizados com o contratos${e > 0 ? ` — ${e} entrada${e > 1 ? "s" : ""} no estoque` : ""}`,
        );
      })
      .catch(() => { /* offline/banco frio — o botão manual segue lá */ });
  }, [me]);

  // session → store
  useEffect(() => {
    if (session?.user) {
      setMe({ id: session.user.id, name: session.user.name ?? "", role: (session.user.role as Me["role"]) ?? "NUTRI" });
    }
  }, [session, setMe]);

  // dark mode
  useEffect(() => {
    const stored = localStorage.getItem("lrv-theme");
    const isDark = stored === "dark";
    setDark(isDark);
    document.documentElement.classList.toggle("dark", isDark);
  }, []);
  const toggleDark = () => {
    const next = !dark;
    setDark(next);
    localStorage.setItem("lrv-theme", next ? "dark" : "light");
    document.documentElement.classList.toggle("dark", next);
  };

  // semanas do ano selecionado
  const loadWeeks = useCallback(async (year: number) => {
    setLoadingWeeks(true);
    try {
      const r = await api<{ weeks: WeekOpt[] }>(`/api/weeks?year=${year}`);
      setWeeks(r.weeks);
      setYearOpts((prev) => [...new Set([...prev, ...r.weeks.map((w) => w.year)])].sort((a, b) => b - a));
      if (firstRun.current) {
        firstRun.current = false;
        // default: semana de consumo mais próxima (início >= hoje - 7d) senão a última
        const now = Date.now() - 7 * 86400000;
        const cand = r.weeks.find((w) => dateOnly(w.startDate).getTime() >= now) ?? r.weeks[r.weeks.length - 1];
        // v0.45 — a semana persistida pode ter sido apagada: o seletor já abre
        // no ANO dela, então se ela não veio na lista do próprio ano, cai para
        // a default (em trocas de ano no seletor, a semana ativa é preservada)
        if (cand && (!activeWeekId || !r.weeks.some((w) => w.id === activeWeekId))) {
          setWeek(cand.id, cand.label, cand.year);
        }
      }
      // v0.45 — o ano da semana ativa fica no registro persistido: recarregar
      // reabre o seletor no ano certo
      const aw = useApp.getState().activeWeekId;
      const cur = aw ? r.weeks.find((w) => w.id === aw) : null;
      if (cur) writeStoredWeek({ id: cur.id, label: cur.label, year: cur.year });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoadingWeeks(false);
    }
  }, [activeWeekId, setWeek]);

  useEffect(() => { loadWeeks(selYear); }, [selYear, weeksRev]);

  // presença
  useEffect(() => {
    let alive = true;
    const ping = async () => {
      try {
        const r = await api<{ online: OnlineUser[] }>("/api/ping", { method: "POST" });
        if (alive) setOnline(r.online);
      } catch { /* offline momentâneo */ }
    };
    ping();
    const t = setInterval(ping, 45000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const activeWeek = useMemo(() => weeks.find((w) => w.id === activeWeekId) ?? null, [weeks, activeWeekId]);
  const nav = NAV.filter((n) => !n.gestorOnly || isGestor(me));

  if (!me) {
    return (
      <div className="min-h-screen grid place-items-center">
        <LoaderCircle className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    // app-shell de altura fixa: o documento NUNCA rola (acaba com o "scroll da
    // página"); quem rola é o <main> (views longas) ou a área interna de cada
    // view (grade de lançamento). h-dvh acompanha a barra de endereço no mobile.
    // A impressão não é afetada: .print-doc é position:absolute relativo ao
    // bloco inicial (fora do shell), então o overflow-hidden não o recorta.
    <div className="h-dvh overflow-hidden flex bg-background">
      {/* ─── Sidebar ─────────────────────────────────────────────────────── */}
      <aside
        className={cn(
          // v0.33 — no modo foco do dashboard o menu recolhe a ícones (só no
          // desktop; o drawer do mobile mantém 240px), com animação de largura
          "no-print fixed lg:static z-40 inset-y-0 left-0 shrink-0 bg-sidebar border-r border-sidebar-border flex flex-col transition-all duration-300 overflow-hidden",
          "w-[240px]",
          sidebarMini && "lg:w-[68px]",
          menuOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        <div className={cn("h-14 flex items-center gap-2.5 border-b border-sidebar-border", sidebarMini ? "lg:justify-center lg:px-0" : "px-4")}>
          <div className="w-8 h-8 rounded-lg bg-primary grid place-items-center text-primary-foreground shrink-0 shadow-sm" title={sidebarMini ? "LRV Alimenta" : undefined}>
            <Leaf className="w-4 h-4" />
          </div>
          <div className={cn("leading-tight whitespace-nowrap transition-opacity duration-200", sidebarMini && "lg:hidden")}>
            <div className="font-bold tracking-tight">LRV Alimenta</div>
            <div className="text-[11px] text-muted-foreground">Alimentação Escolar · LRV</div>
          </div>
          <button className="ml-auto lg:hidden" onClick={() => setMenuOpen(false)}>
            <X className="w-5 h-5 text-muted-foreground" />
          </button>
        </div>

        <nav className="flex-1 p-2 space-y-1 overflow-y-auto">
          {/* v0.39 — rótulos de seção: FLUXO da semana em cima (o que o usuário
              faz toda semana), CONSULTA embaixo (estoque/relatórios); orienta
              sem poluir — só um caps miúdo entre os blocos */}
          <div className={cn("px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70", sidebarMini && "lg:hidden")}>Fluxo da semana</div>
          {nav.map((n) => {
            const active = view === n.key;
            return (
              <React.Fragment key={n.key}>
                {n.key === "estoque" && (
                  <div className={cn("px-3 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70", sidebarMini && "lg:hidden")}>Consulta</div>
                )}
                <button
                  title={sidebarMini ? n.label : undefined}
                  onClick={() => { setView(n.key); setMenuOpen(false); }}
                  className={cn(
                    "w-full flex items-center rounded-lg h-10 text-sm font-medium transition-colors",
                    sidebarMini ? "lg:justify-center lg:px-0" : "gap-3 px-3",
                    active
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}
                >
                  <n.icon className="w-[18px] h-[18px] shrink-0" />
                  <span className={cn("whitespace-nowrap transition-opacity duration-200", sidebarMini && "lg:hidden")}>{n.label}</span>
                </button>
              </React.Fragment>
            );
          })}
        </nav>

        {/* v0.39 — rodapé da sidebar em cartão: usuário, papel e ações de conta
            agrupadas — mais acabado que o texto solto em cima da borda.
            v0.40 — presença (online) e tema vieram da topbar para cá: junto do
            usuário, sem ocupar a barra de cima nas views de leitura */}
        <div className="p-2.5 border-t border-sidebar-border">
          <div className={cn("rounded-xl bg-muted/50 border border-border/60 p-2.5", sidebarMini && "lg:bg-transparent lg:border-0 lg:p-0")}>
            <div className={cn("flex items-center gap-2", sidebarMini && "lg:justify-center")}>
              <div className="relative shrink-0" title={sidebarMini ? me.name : undefined}>
                <div className="w-8 h-8 rounded-full bg-primary/15 text-primary grid place-items-center text-[11px] font-bold">
                  {me.name.split(" ").map((p) => p[0]).slice(0, 2).join("")}
                </div>
                <span
                  className={cn(
                    "absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-sidebar",
                    online.some((o) => o.id === me.id) ? "bg-emerald-500" : "bg-muted-foreground/40",
                  )}
                  title={online.some((o) => o.id === me.id) ? "online" : "offline"}
                />
              </div>
              <div className={cn("min-w-0 leading-tight", sidebarMini && "lg:hidden")}>
                <div className="text-xs font-semibold truncate">{me.name}</div>
                <div className="text-[10px] text-muted-foreground truncate">
                  {me.role === "ADMIN" ? "Administrador" : me.role === "ESTOQUE" ? "Estoquista" : "Nutrição"} · S{activeWeek?.semester ?? "—"}
                </div>
              </div>
              {/* presença dos colegas — tooltips com quem está online */}
              <div
                className={cn("ml-auto flex items-center -space-x-1.5", sidebarMini && "lg:hidden")}
                title={online.map((o) => `${o.name} (${ROLE_TAG[o.role] ?? o.role})`).join("\n")}
              >
                {online.filter((o) => o.id !== me.id).slice(0, 4).map((o) => (
                  <div
                    key={o.id}
                    className={cn(
                      "w-6 h-6 rounded-full border-2 border-card grid place-items-center text-[9px] font-bold text-white",
                      o.role === "ADMIN" ? "bg-primary" : o.role === "ESTOQUE" ? "bg-amber-600" : "bg-emerald-600"
                    )}
                  >
                    {o.name.split(" ").map((p) => p[0]).slice(0, 2).join("")}
                  </div>
                ))}
              </div>
            </div>
            <div className={cn("mt-2.5 flex items-center gap-3 text-xs", sidebarMini && "lg:justify-center")}>
              <button
                title={sidebarMini ? "Auditoria" : undefined}
                onClick={() => { setView("auditoria"); setMenuOpen(false); }}
                className={cn(
                  "flex items-center gap-1.5 font-medium transition-colors hover:text-primary",
                  view === "auditoria" && "text-primary"
                )}
              >
                <ScrollText className="w-3.5 h-3.5" /><span className={cn("whitespace-nowrap", sidebarMini && "lg:hidden")}>Auditoria</span>
              </button>
              <button
                title={sidebarMini ? "Sair" : undefined}
                onClick={() => signOut({ callbackUrl: "/" })}
                className="flex items-center gap-1.5 font-medium transition-colors hover:text-destructive"
              >
                <LogOut className="w-3.5 h-3.5" /><span className={cn("whitespace-nowrap", sidebarMini && "lg:hidden")}>Sair</span>
              </button>
              <button
                onClick={toggleDark}
                className="ml-auto w-7 h-7 grid place-items-center rounded-md hover:bg-accent/60 transition-colors shrink-0"
                title="Alternar claro/escuro"
              >
                {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      </aside>

      {menuOpen && <div className="no-print fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setMenuOpen(false)} />}

      {/* ─── Conteúdo ────────────────────────────────────────────────────── */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Topbar — v0.41: existe SÓ nas views de semana. Nas outras some de
            vez no desktop (o título já está na própria página — a barra só a
            repetia); no mobile vira apenas o botão de menu, senão a sidebar
            fica inacessível. A presença e o tema ficam no rodapé da sidebar. */}
        {WEEK_VIEWS.includes(view) ? (
          <header className="no-print h-14 shrink-0 border-b bg-card/85 backdrop-blur-md supports-[backdrop-filter]:bg-card/70 flex items-center gap-2 px-3 sm:px-4 sticky top-0 z-20">
          <button className="lg:hidden" onClick={() => setMenuOpen(true)}>
            <Menu className="w-5 h-5" />
          </button>

          {/* seletor global de semana — week-centric */}
          <div className="flex items-center gap-2 min-w-0">
                <CalendarDays className="w-[18px] h-[18px] text-muted-foreground shrink-0" />
                <Popover open={weekOpen} onOpenChange={setWeekOpen}>
                  <PopoverTrigger asChild>
                    <button
                      title="Trocar a semana de trabalho"
                      className="flex items-center gap-2 h-9 pl-3 pr-2 rounded-lg border bg-background hover:bg-accent/60 transition-colors text-sm font-semibold data-[state=open]:bg-accent/60"
                    >
                      <span className="truncate max-w-[9rem] sm:max-w-[14rem]">{weekLabel || "Escolher semana"}</span>
                      {activeWeek && (
                        <span className={cn(
                          "hidden sm:inline text-[10px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wide",
                          activeWeek.status === "ABERTA" && "bg-amber-500/15 text-amber-700 dark:text-amber-400",
                          activeWeek.status === "FECHADA" && "bg-sky-500/15 text-sky-700 dark:text-sky-400",
                          activeWeek.status === "ENVIADA" && "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
                        )}>
                          {activeWeek.status === "ABERTA" ? "aberta" : activeWeek.status === "FECHADA" ? "fechada" : "enviada"}
                        </span>
                      )}
                      <ChevronDown className={cn("w-4 h-4 text-muted-foreground transition-transform", weekOpen && "rotate-180")} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    sideOffset={6}
                    onOpenAutoFocus={(e) => e.preventDefault()}
                    className="w-80 max-h-[420px] overflow-y-auto thin-scroll rounded-xl p-1.5"
                  >
                    <div className="flex items-center gap-1 px-2 py-1.5 text-xs">
                      <span className="text-muted-foreground">Ano</span>
                      {yearOpts.map((y) => (
                        <button
                          key={y}
                          onClick={() => setSelYear(y)}
                          className={cn(
                            "px-2 py-0.5 rounded font-semibold",
                            y === selYear ? "bg-primary text-primary-foreground" : "hover:bg-accent"
                          )}
                        >{y}</button>
                      ))}
                    </div>
                    {loadingWeeks && <div className="p-4 text-sm text-muted-foreground">carregando…</div>}
                    {!loadingWeeks && weeks.length === 0 && (
                      <div className="p-4 text-sm text-muted-foreground">Nenhuma semana — gere o calendário em Cadastros.</div>
                    )}
                    {weeks.map((w) => {
                      const selected = w.id === activeWeekId;
                      const late = w.status === "ABERTA" && new Date(w.closeDue) < new Date();
                      return (
                        <button
                          key={w.id}
                          onClick={() => { setWeek(w.id, w.label, w.year); setWeekOpen(false); }}
                          className={cn(
                            "w-full flex items-center gap-2 px-2.5 h-10 rounded-lg text-sm",
                            selected ? "bg-primary/10 text-primary font-semibold" : "hover:bg-accent"
                          )}
                        >
                          <span className="flex-1 text-left">{w.label}</span>
                          {late && <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />}
                          <span className={cn(
                            "text-[10px] px-1.5 py-0.5 rounded font-bold uppercase",
                            w.status === "ABERTA" ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" :
                            w.status === "FECHADA" ? "bg-sky-500/15 text-sky-700 dark:text-sky-400" : "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400"
                          )}>
                            {w.status === "ABERTA" ? "aberta" : w.status === "FECHADA" ? "fechada" : "enviada"}
                          </span>
                          {selected && <Check className="w-4 h-4" />}
                        </button>
                      );
                    })}
                  </PopoverContent>
                </Popover>
                {activeWeek && (
                  <div className="hidden xl:flex items-center gap-2 text-xs text-muted-foreground pl-1">
                    <span>fecha {fmtBR(activeWeek.closeDue)} 15h</span>
                    <span className="text-border">·</span>
                    <span>entrega {activeWeek.deliveryDate ? fmtBR(activeWeek.deliveryDate) : "a definir"}</span>
                  </div>
                )}
              </div>

              <div className="flex-1" />
          </header>
        ) : (
          /* views sem semana — só o botão de menu, e só no mobile */
          <header className="no-print h-14 shrink-0 flex items-center px-3 sm:px-4 lg:hidden">
            <button onClick={() => setMenuOpen(true)}>
              <Menu className="w-5 h-5" />
            </button>
          </header>
        )}

        {/* View */}
        <main className="flex-1 min-h-0 overflow-y-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={view}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.15 }}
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
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
