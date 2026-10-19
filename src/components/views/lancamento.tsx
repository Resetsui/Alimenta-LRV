"use client";

import { useCallback, useEffect, useMemo, useRef, useState, Fragment } from "react";
import { api, useApp, fmtQty, fmtMoney } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogCancel, AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { CloseWeekDialog } from "@/components/close-week-dialog";
import { BlindCheckDialog } from "@/components/blind-check-dialog";
import { PHASES, PHASE_ORDER, phaseOf, checkStateOf, CHECK_META } from "@/lib/phases";
import {
  LoaderCircle, Star, AlertTriangle, Search, Package, TrendingUp, Lock, Info,
  Check, ChevronDown, ChevronUp, School, Split, Eye, ShieldCheck, RefreshCw, X,
} from "lucide-react";

interface ProductCol {
  id: string; name: string; unit: string; category: string; origin: string;
  isStockable: boolean; approvedBrand: string | null; licitName: string | null;
  suppliers: string[]; price: number; balance: number;
}
interface SchoolCol {
  id: string; name: string; phase: string; isProduction: boolean; totalStudents: number; mealsPerDay: number;
}
interface MatrixData {
  week: { id: string; label: string; status: string };
  products: ProductCol[];
  schools: SchoolCol[];
  cells: Record<string, Record<string, number>>;
  cells2: Record<string, Record<string, number>>;
  checkMeta: Record<string, { checkedAt: string | null; checkedBy: string | null }>;
}

const MAX_SCHOOLS = 7;
const selKey = (userId?: string) => `lrv-alimenta:schools:${userId ?? "anon"}`;

// nome curto p/ colunas estreitas: "Fund. Regular EÇA DE QUEIRÓS" → "EÇA DE QUEIRÓS"
const shortName = (n: string) =>
  n.replace(/^(fund\.?\s*regular|fund\.?\s*integral|pré[\s-]?escola|creche|cei|interior|apae)\s+/i, "").trim() || n;

interface SchoolCheckInfo {
  itens: number; conferidos: number; divergentes: number; state: ReturnType<typeof checkStateOf>;
}

export function LancamentoView() {
  const me = useApp((s) => s.me);
  const activeWeekId = useApp((s) => s.activeWeekId);
  const setView = useApp((s) => s.setView);
  const bumpWeeks = useApp((s) => s.bumpWeeks);

  const [data, setData] = useState<MatrixData | null>(null);
  const [mySchoolIds, setMySchoolIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [schoolSearch, setSchoolSearch] = useState("");
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [sel, setSel] = useState<string[]>([]); // escolas selecionadas (grade de lançamento)
  const [qty, setQty] = useState<Record<string, number>>({}); // "schoolId:productId" → valor
  const [savedFlash, setSavedFlash] = useState<Record<string, boolean>>({});
  const [closeOpen, setCloseOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // v0.4 — crosshair, relançamento (2ª digitação) e prompt pós-lançamento
  const [focusCell, setFocusCell] = useState<{ pid: string; sid: string } | null>(null);
  const [blindSchool, setBlindSchool] = useState<SchoolCol | null>(null);
  const [blindOpen, setBlindOpen] = useState(false);
  const [promptSchool, setPromptSchool] = useState<SchoolCol | null>(null);
  const promptedRef = useRef<Set<string>>(new Set());
  const promptTimer = useRef<number | null>(null);
  const blindOpenRef = useRef(false);
  const dataRef = useRef<MatrixData | null>(null);
  const selRef = useRef<string[]>([]);
  const initedWeekRef = useRef<string | null>(null);
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  // espelhos "valor mais recente" para uso em timers/efeitos assíncronos
  useEffect(() => { selRef.current = sel; }, [sel]);
  useEffect(() => { blindOpenRef.current = blindOpen; }, [blindOpen]);
  useEffect(() => { dataRef.current = data; }, [data]);

  // células do banco → estado de digitação (chave "schoolId:productId")
  const buildQty = (d: MatrixData, schoolIds: string[]): Record<string, number> => {
    const next: Record<string, number> = {};
    for (const sid of schoolIds) {
      const cells = d.cells[sid] ?? {};
      for (const [pid, q] of Object.entries(cells)) next[`${sid}:${pid}`] = q;
    }
    return next;
  };

  // dados + atribuição + preferência salva de escolas
  useEffect(() => {
    (async () => {
      if (!activeWeekId) return;
      try {
        const r = await api<MatrixData>(`/api/entries?weekId=${activeWeekId}&matrix=1`);
        const a = await api<{ assignments: { userId: string; schoolId: string }[] }>("/api/assignments");
        setMySchoolIds(new Set(a.assignments.filter((x) => x.userId === me?.id).map((x) => x.schoolId)));
        // recarregou (fechamento/conferência): MANTÉM a seleção atual da grade;
        // primeira carga da semana: usa a preferência salva do usuário
        let selIds: string[];
        if (initedWeekRef.current === activeWeekId && selRef.current.length > 0) {
          selIds = selRef.current.filter((id) => r.schools.some((s) => s.id === id));
        } else {
          initedWeekRef.current = activeWeekId;
          let saved: string[] = [];
          try {
            saved = JSON.parse(localStorage.getItem(selKey(me?.id)) ?? "[]");
          } catch { saved = []; }
          const valid = saved.filter((id) => r.schools.some((s) => s.id === id)).slice(0, MAX_SCHOOLS);
          selIds = valid.length ? valid : r.schools.length ? [r.schools[0].id] : [];
          setSel(selIds);
          // já tem escolas na grade → seletor começa recolhido (menos scroll);
          // sem seleção → abre para a primeira escolha
          setSelectorOpen(selIds.length === 0);
        }
        setData(r);
        setQty(buildQty(r, selIds));
      } catch (e) { toast.error((e as Error).message); }
    })();
  }, [activeWeekId, me?.id, reloadKey]);

  const persistSel = (ids: string[]) => {
    setSel(ids);
    selRef.current = ids;
    try { localStorage.setItem(selKey(me?.id), JSON.stringify(ids)); } catch { /* ignore */ }
  };

  const toggleSchool = (id: string) => {
    if (sel.includes(id)) {
      persistSel(sel.filter((s) => s !== id));
      // removeu a última escola da grade → abre o seletor para escolher outra
      if (sel.length === 1) setSelectorOpen(true);
    } else {
      if (sel.length >= MAX_SCHOOLS) {
        toast.info(`Máximo de ${MAX_SCHOOLS} escolas ao mesmo tempo na grade`);
        return;
      }
      persistSel([...sel, id]);
      // células já lançadas dessa escola entram na grade
      if (data) {
        const cells = data.cells[id] ?? {};
        setQty((q) => {
          const next = { ...q };
          for (const [pid, v] of Object.entries(cells)) next[`${id}:${pid}`] = v;
          return next;
        });
      }
    }
  };

  // escolas ordenadas: minhas primeiro, depois alfabético
  const schoolsOrdered = useMemo(() => {
    if (!data) return [];
    return [...data.schools].sort((a, b) => {
      const am = mySchoolIds.has(a.id) ? 0 : 1;
      const bm = mySchoolIds.has(b.id) ? 0 : 1;
      return am - bm || a.name.localeCompare(b.name);
    });
  }, [data, mySchoolIds]);

  // seletor agrupado por fase (v0.4)
  const selectorGroups = useMemo(() => {
    const term = schoolSearch.trim().toLowerCase();
    const g = new Map<string, SchoolCol[]>();
    for (const s of schoolsOrdered) {
      if (term && !s.name.toLowerCase().includes(term)) continue;
      const key = PHASES[s.phase] ? s.phase : "REGULAR";
      const arr = g.get(key) ?? [];
      arr.push(s);
      g.set(key, arr);
    }
    return PHASE_ORDER.filter((k) => g.has(k)).map((k) => [k, g.get(k)!] as const);
  }, [schoolsOrdered, schoolSearch]);

  const selectMine = () => {
    const mine = schoolsOrdered.filter((s) => mySchoolIds.has(s.id)).slice(0, MAX_SCHOOLS).map((s) => s.id);
    if (mine.length === 0) return toast.info("Você não tem escolas atribuídas — todas podem ser lançadas");
    persistSel(mine);
    if (data) setQty(buildQty(data, mine));
  };

  const selSchools = useMemo(
    () => sel.map((id) => data?.schools.find((s) => s.id === id)).filter(Boolean) as SchoolCol[],
    [sel, data]
  );

  // estado da conferência cega de uma escola (1ª × 2ª digitação)
  const checkInfo = useCallback((schoolId: string): SchoolCheckInfo => {
    if (!data) return { itens: 0, conferidos: 0, divergentes: 0, state: "vazia" };
    const cells = data.cells[schoolId] ?? {};
    const cells2 = data.cells2[schoolId] ?? {};
    let itens = 0, conferidos = 0, divergentes = 0;
    for (const [pid, q1] of Object.entries(cells)) {
      if (q1 <= 0) continue;
      itens++;
      const q2 = cells2[pid];
      if (q2 === undefined) continue;
      if (Math.abs(q2 - q1) < 0.001) conferidos++;
      else divergentes++;
    }
    // itens "só na 2ª" (1ª = 0) também são divergência
    for (const [pid, q2] of Object.entries(cells2)) {
      if (q2 > 0 && !(cells[pid] > 0)) divergentes++;
    }
    return { itens, conferidos, divergentes, state: checkStateOf(itens, conferidos, divergentes) };
  }, [data]);

  // produtos visíveis (busca) agrupados por categoria
  const visibleProducts = useMemo(() => {
    if (!data) return [];
    const term = search.trim().toLowerCase();
    return data.products.filter((p) => !term || p.name.toLowerCase().includes(term) || (p.licitName ?? "").toLowerCase().includes(term));
  }, [data, search]);

  const groups = useMemo(() => {
    const g = new Map<string, ProductCol[]>();
    for (const p of visibleProducts) {
      const arr = g.get(p.category) ?? [];
      arr.push(p);
      g.set(p.category, arr);
    }
    return [...g.entries()];
  }, [visibleProducts]);

  const cellOf = (schoolId: string, productId: string) => data?.cells[schoolId]?.[productId] ?? 0;

  // salvar um item (auto-save ao sair do campo)
  const saveItem = useCallback(async (schoolId: string, productId: string, value: number) => {
    if (!activeWeekId) return;
    const prev = cellOf(schoolId, productId);
    if (value === prev) return;
    try {
      await api("/api/entries", {
        method: "POST",
        body: JSON.stringify({ weekId: activeWeekId, schoolId, productId, quantity: value }),
      });
      setData((d) => {
        if (!d) return d;
        const cells = { ...d.cells };
        const row = { ...(cells[schoolId] ?? {}) };
        if (value > 0) row[productId] = value; else delete row[productId];
        cells[schoolId] = row;
        // editar a 1ª digitação invalida a conferência daquele item
        const cells2 = { ...d.cells2 };
        const row2 = { ...(cells2[schoolId] ?? {}) };
        delete row2[productId];
        cells2[schoolId] = row2;
        return { ...d, cells, cells2 };
      });
      const key = `${schoolId}:${productId}`;
      setSavedFlash((f) => ({ ...f, [key]: true }));
      setTimeout(() => setSavedFlash((f) => ({ ...f, [key]: false })), 900);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [activeWeekId, data]);

  // navegação tipo planilha: Enter/setas ↓↑ = produto | ←→ = escola
  const handleKey = (pIdx: number, sIdx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    const prods = visibleProducts;
    let target: string | null = null;
    if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = prods[pIdx + 1];
      if (next) target = `${selSchools[sIdx]?.id}:${next.id}`;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = prods[pIdx - 1];
      if (prev) target = `${selSchools[sIdx]?.id}:${prev.id}`;
    } else if (e.key === "ArrowRight" || e.key === "Tab") {
      const nextSchool = selSchools[sIdx + 1];
      if (nextSchool) { e.preventDefault(); target = `${nextSchool.id}:${prods[pIdx]?.id}`; }
    } else if (e.key === "ArrowLeft") {
      const prevSchool = selSchools[sIdx - 1];
      if (prevSchool) { e.preventDefault(); target = `${prevSchool.id}:${prods[pIdx]?.id}`; }
    }
    if (target) inputRefs.current.get(target)?.focus();
  };

  const isAberta = data?.week.status === "ABERTA";

  // prompt pós-lançamento: ao focar célula de OUTRA escola, a anterior "terminou"
  const onCellFocus = (pid: string, sid: string) => {
    setFocusCell({ pid, sid });
    if (!data || !isAberta || blindOpenRef.current) return;
    for (const sc of selSchools) {
      if (sc.id === sid || promptedRef.current.has(sc.id)) continue;
      const st = checkInfo(sc.id);
      if (st.itens > 0 && st.state !== "conferida") {
        promptedRef.current.add(sc.id);
        setPromptSchool(sc);
        break; // um convite por vez
      }
    }
  };

  // ...e ao sair da grade (blur), a última escola editada também pode ser relançada
  const onCellBlur = (schoolId: string) => {
    if (!data || !isAberta || blindOpenRef.current) return;
    const st = checkInfo(schoolId);
    const temDigitadoLocal = Object.entries(qty).some(([k, v]) => k.startsWith(`${schoolId}:`) && v > 0);
    if (st.state === "conferida" || promptedRef.current.has(schoolId)) return;
    if (st.itens === 0 && !temDigitadoLocal) return;
    if (promptTimer.current) window.clearTimeout(promptTimer.current);
    promptTimer.current = window.setTimeout(() => {
      // ainda digitando nesta escola (ou diálogo aberto)? não interromper
      const activeKey = [...inputRefs.current.entries()].find(([, el]) => el === document.activeElement)?.[0];
      if ((activeKey && activeKey.startsWith(`${schoolId}:`)) || blindOpenRef.current) return;
      // relê os dados já salvos (o auto-save do blur pode ter acabado de gravar)
      const d = dataRef.current;
      if (!d) return;
      const itens = Object.values(d.cells[schoolId] ?? {}).filter((v) => v > 0).length;
      if (itens === 0) return;
      const sc = d.schools.find((x) => x.id === schoolId);
      if (sc && !promptedRef.current.has(schoolId)) {
        promptedRef.current.add(schoolId);
        setPromptSchool(sc);
      }
    }, 1600);
  };

  const openBlind = (s: SchoolCol) => {
    if (!isAberta) {
      toast.info("Semana fechada — a conferência cega acontece com a semana aberta");
      return;
    }
    setBlindSchool(s);
    setBlindOpen(true);
  };

  // déficit real da semana (todas as escolas × saldo) — o mesmo cálculo do fechamento
  const weekDeficits = useMemo(() => {
    if (!data) return [] as { id: string; name: string; total: number; balance: number; unit: string }[];
    return data.products
      .map((p) => ({
        id: p.id, name: p.name, unit: p.unit,
        total: data.schools.reduce((s, sc) => s + (data.cells[sc.id]?.[p.id] ?? 0), 0),
        balance: p.balance,
      }))
      .filter((p) => p.total > p.balance)
      .sort((a, b) => (b.total - b.balance) - (a.total - a.balance));
  }, [data]);

  if (!activeWeekId) {
    return <Empty hint="Escolha uma semana no topo para lançar pedidos." />;
  }
  if (!data) {
    return <div className="p-8 grid place-items-center text-muted-foreground"><LoaderCircle className="w-6 h-6 animate-spin" /></div>;
  }

  const isAdmin = me?.role === "ADMIN";

  return (
    <div className="h-full flex flex-col p-4 sm:p-6 max-w-[1600px] mx-auto gap-3 sm:gap-4">
      <div className="flex flex-wrap items-end gap-3 shrink-0">
        <div className="flex-1 min-w-[220px]">
          <h1 className="text-2xl font-bold tracking-tight">Lançamento</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {data.week.label} — {isAberta
              ? "até 7 escolas na grade · Enter/↓↑ produto · ←→ escola · linha e coluna ativas em destaque"
              : `semana ${data.week.status === "FECHADA" ? "fechada" : "enviada"} — conferência somente leitura`}
          </p>
        </div>
        {isAberta && isAdmin && (
          <Button onClick={() => setCloseOpen(true)}>
            <Lock className="w-4 h-4" /> Fechar semana
          </Button>
        )}
        {!isAberta && isAdmin && data.week.status === "FECHADA" && (
          <Button onClick={() => setView("distribuicao")}>
            <Split className="w-4 h-4" /> Ir para a distribuição
          </Button>
        )}
      </div>

      {/* Semana não aberta: conferência em modo leitura (não precisa reabrir para ver) */}
      {!isAberta && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm flex items-center gap-2 shrink-0">
          <Eye className="w-4 h-4 text-primary shrink-0" />
          <span>
            Semana <b>{data.week.status === "FECHADA" ? "fechada" : "enviada aos fornecedores"}</b> — grade em modo leitura.
            {isAdmin
              ? " Para corrigir, reabra em Cadastros › Calendário (com motivo) ou use lançamento extra em Impressos."
              : " Peça ao gestor para reabrir ou lançar extra."}
          </span>
        </div>
      )}

      <Tabs defaultValue="grade" className="flex-1 min-h-0 flex flex-col">
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <TabsList>
            <TabsTrigger value="grade">Lançamento</TabsTrigger>
            <TabsTrigger value="conferencia">Conferência (todas as escolas)</TabsTrigger>
          </TabsList>
          <div className="relative ml-auto">
            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar produto…" className="pl-8 h-9 w-44 sm:w-56"
            />
          </div>
        </div>

        {/* ── GRADE MULTI-ESCOLA ─────────────────────────────────────── */}
        <TabsContent value="grade" className="flex-1 min-h-0 flex flex-col gap-3 mt-3">
          {/* seletor de escolas — recolhido mostra as escolas da grade (chips com ×) */}
          <Card className="shrink-0">
            <CardContent className="p-3 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <School className="w-4 h-4 text-muted-foreground" />
                <span className="text-sm font-semibold">Escolas na grade</span>
                <Badge variant="secondary" className={cn(sel.length > 0 && "bg-primary/15 text-primary")}>
                  {sel.length}/{MAX_SCHOOLS}
                </Badge>
                <div className="relative ml-auto">
                  <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={schoolSearch} onChange={(e) => setSchoolSearch(e.target.value)}
                    placeholder="Buscar escola…" className="pl-8 h-8 w-40 sm:w-52"
                  />
                </div>
                <Button size="sm" variant="outline" className="h-8" onClick={selectMine}>
                  <Star className="w-3.5 h-3.5" /> Minhas escolas
                </Button>
                <Button
                  size="sm" variant="ghost" className="h-8"
                  onClick={() => setSelectorOpen((o) => !o)}
                >
                  {selectorOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  {selectorOpen ? "Recolher" : "Expandir"}
                </Button>
              </div>

              {/* recolhido: escolas atuais da grade, clicáveis para remover */}
              {!selectorOpen && selSchools.length > 0 && (
                <div className="flex flex-wrap gap-1.5 -mt-0.5">
                  {selSchools.map((s) => {
                    const ph = phaseOf(s.phase);
                    return (
                      <button
                        key={s.id}
                        onClick={() => toggleSchool(s.id)}
                        title={`${s.name} — remover da grade`}
                        className={cn(
                          "h-6 pl-2 pr-1 rounded-full border flex items-center gap-1 text-[11px] font-medium transition-colors hover:brightness-95 dark:hover:brightness-125",
                          ph.chip
                        )}
                      >
                        {shortName(s.name)}
                        <X className="w-3 h-3 opacity-60" />
                      </button>
                    );
                  })}
                </div>
              )}

              {selectorOpen && (
                <div className="space-y-2 max-h-56 overflow-y-auto thin-scroll pr-0.5">
                  {selectorGroups.map(([phKey, list]) => {
                    const ph = PHASES[phKey];
                    return (
                      <div key={phKey}>
                        <div className="flex items-center gap-1.5 mb-1 sticky top-0 bg-card/95 backdrop-blur py-0.5 z-10">
                          <span className={cn("w-2 h-2 rounded-full", ph.dot)} />
                          <span className={cn("text-[11px] font-bold uppercase tracking-wide", ph.text)}>{ph.label}</span>
                          <span className="text-[10px] text-muted-foreground">{list.length}</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {list.map((s) => {
                            const count = Object.keys(data.cells[s.id] ?? {}).length;
                            const mine = mySchoolIds.has(s.id);
                            const active = sel.includes(s.id);
                            const chk = checkInfo(s.id);
                            return (
                              <button
                                key={s.id}
                                onClick={() => toggleSchool(s.id)}
                                title={`${s.name} — ${ph.label}${count > 0 ? ` · ${count} itens` : ""}`}
                                className={cn(
                                  "h-8 pl-2.5 pr-2 rounded-full border flex items-center gap-1.5 text-xs transition-colors",
                                  active
                                    ? cn(ph.chipOn, "font-semibold")
                                    : cn(ph.chip, "hover:brightness-95 dark:hover:brightness-125")
                                )}
                              >
                                {active ? <Check className="w-3 h-3" /> : mine ? <Star className="w-3 h-3 fill-current" /> : null}
                                <span className="max-w-[11rem] truncate">{shortName(s.name)}</span>
                                {count > 0 && (
                                  <span className={cn(
                                    "text-[10px] font-bold rounded-full px-1.5 min-w-5",
                                    chk.state === "divergente"
                                      ? "bg-destructive/15 text-destructive"
                                      : chk.state === "conferida"
                                        ? "bg-emerald-600/20 text-emerald-800 dark:text-emerald-300"
                                        : active ? "bg-white/25" : "bg-black/[0.06] dark:bg-white/10"
                                  )}>{count}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                  {selectorGroups.length === 0 && (
                    <div className="text-sm text-muted-foreground py-2 text-center">Nenhuma escola encontrada.</div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground pt-0.5">
                <span className="flex items-center gap-1"><ShieldCheck className="w-3.5 h-3.5" /> balão com número = escola já lançada · relance na coluna da grade</span>
                <span className="ml-auto flex items-center gap-2 flex-wrap">
                  {PHASE_ORDER.map((k) => (
                    <span key={k} className="flex items-center gap-1">
                      <span className={cn("w-1.5 h-1.5 rounded-full", PHASES[k].dot)} />{PHASES[k].label.replace(" (padaria)", "")}
                    </span>
                  ))}
                </span>
              </div>
            </CardContent>
          </Card>

          {selSchools.length === 0 ? (
            <Card className="shrink-0"><CardContent className="p-8 text-center text-sm text-muted-foreground">
              Selecione ao menos uma escola acima para começar a lançar.
            </CardContent></Card>
          ) : (
            <Card className="flex-1 min-h-0 flex flex-col">
              <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
                <div className="flex-1 min-h-0 overflow-auto thin-scroll">
                  <table
                    className="text-sm tabular-nums"
                    style={{ minWidth: 250 + selSchools.length * 110 + 210 }}
                  >
                    <thead className="sticky top-0 z-20">
                      <tr className="bg-muted">
                        <th className="text-left font-semibold px-3 py-2 border-r border-b sticky left-0 bg-muted z-30 min-w-[230px]">
                          Produto
                        </th>
                        {selSchools.map((s) => {
                          const ph = phaseOf(s.phase);
                          const chk = checkInfo(s.id);
                          const activeCol = focusCell?.sid === s.id;
                          // sinalização binária: conferida (✓ verde) ou não (relançar);
                          // contagem e detalhes ficam no tooltip, não no rosto da coluna
                          const tip = `${s.name} · ${chk.itens} ${chk.itens === 1 ? "item" : "itens"}${chk.itens > 0 ? ` · ${chk.conferidos} conferido${chk.conferidos === 1 ? "" : "s"}${chk.divergentes > 0 ? ` · ${chk.divergentes} divergência${chk.divergentes === 1 ? "" : "s"}` : ""}` : ""}`;
                          return (
                            <th key={s.id} className={cn("relative px-1.5 py-1.5 border-r border-b text-xs whitespace-nowrap", activeCol && "bg-primary/10")}>
                              <div className={cn("absolute top-0 inset-x-0 h-[3px] rounded-t", ph.bar)} />
                              <div className="flex flex-col items-center justify-center gap-0.5 min-w-[86px] h-10">
                                <span className="inline-block max-w-[96px] truncate align-bottom font-semibold h-4 leading-4" title={tip}>
                                  {shortName(s.name)}
                                </span>
                                <div className="h-5 flex items-center">
                                  {isAberta ? (
                                    chk.state === "vazia" ? null : (
                                      <button
                                        onClick={() => openBlind(s)}
                                        title={chk.state === "conferida"
                                          ? "Conferida — 1ª e 2ª digitação batem. Clique para refazer a conferência"
                                          : chk.state === "divergente"
                                            ? `Divergência aberta (${chk.divergentes}) — relançar para resolver`
                                            : "Relançar — 2ª digitação (cega) desta escola"}
                                        className={cn(
                                          "flex items-center gap-1 h-5 px-1.5 rounded-full text-[10px] font-bold border transition-colors",
                                          chk.state === "conferida"
                                            ? "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400 border-emerald-600/30 hover:bg-emerald-600/25"
                                            : chk.state === "divergente"
                                              ? "bg-destructive/10 text-destructive border-destructive/40 hover:bg-destructive/20"
                                              : "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30 hover:bg-amber-500/25"
                                        )}
                                      >
                                        {chk.state === "conferida"
                                          ? <Check className="w-3 h-3" />
                                          : chk.state === "divergente"
                                            ? <AlertTriangle className="w-3 h-3" />
                                            : <RefreshCw className="w-3 h-3" />}
                                        {chk.state === "conferida" ? "" : "relançar"}
                                      </button>
                                    )
                                  ) : (
                                    <span className="flex items-center h-3" title={CHECK_META[chk.state].label}>
                                      {chk.state === "conferida" ? <Check className={cn("w-3 h-3", CHECK_META.conferida.text)} />
                                        : chk.state === "divergente" ? <AlertTriangle className={cn("w-3 h-3", CHECK_META.divergente.text)} />
                                          : chk.state === "vazia" ? null
                                            : <span className={cn("w-2 h-2 rounded-full", CHECK_META[chk.state].dot)} />}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </th>
                          );
                        })}
                        <th className="px-2 py-2 border-r border-b text-right text-xs bg-primary/10 whitespace-nowrap">TOTAL</th>
                        <th className="px-2 py-2 border-b text-right text-xs whitespace-nowrap">saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groups.map(([cat, prods]) => (
                        <Fragment key={cat}>
                          <tr>
                            <td
                              colSpan={selSchools.length + 3}
                              className="sticky top-[53px] z-10 bg-muted/90 backdrop-blur px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground border-b"
                            >
                              {cat}
                            </td>
                          </tr>
                          {prods.map((p) => {
                            const totalSel = selSchools.reduce((s, sc) => s + (qty[`${sc.id}:${p.id}`] ?? 0), 0);
                            const overTotal = totalSel > p.balance;
                            const activeRow = focusCell?.pid === p.id;
                            return (
                              <tr
                                key={p.id} id={`row-${p.id}`}
                                className={cn("border-b border-border/60", activeRow && "bg-[#eef5f0] dark:bg-[#1c2b21]")}
                              >
                                <td className={cn(
                                  "px-3 py-1 border-r sticky left-0 z-10 min-w-[230px]",
                                  activeRow ? "bg-[#e8f1ec] dark:bg-[#1e3024]" : "bg-card"
                                )}>
                                  <div className="text-[13px] font-medium truncate" title={p.licitName ?? p.name}>
                                    {p.name}
                                    {p.licitName && p.licitName !== p.name && (
                                      <span className="ml-1.5 text-[10px] text-muted-foreground font-normal">({p.licitName})</span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                                    <span>{p.unit}</span>
                                    {p.price > 0 && <span>· ref. {fmtMoney(p.price)}</span>}
                                    {p.approvedBrand && <Badge variant="outline" className="h-3.5 px-1 text-[9px]">{p.approvedBrand}</Badge>}
                                  </div>
                                </td>
                                {selSchools.map((sc) => {
                                  const key = `${sc.id}:${p.id}`;
                                  const v = qty[key] ?? 0;
                                  const above = v > p.balance;
                                  const q2 = data.cells2[sc.id]?.[p.id];
                                  const div = q2 !== undefined && Math.abs(q2 - (data.cells[sc.id]?.[p.id] ?? 0)) >= 0.001;
                                  const ok = q2 !== undefined && !div;
                                  const activeCol = focusCell?.sid === sc.id;
                                  const isActive = focusCell?.sid === sc.id && focusCell?.pid === p.id;
                                  return (
                                    <td key={key} className={cn(
                                      "px-1.5 py-1 border-r relative",
                                      above && "bg-destructive/10",
                                      activeCol && !activeRow && "bg-[#eef5f0] dark:bg-[#1c2b21]",
                                      isActive && "bg-[#dcebe2] dark:bg-[#22371f]",
                                      div && "bg-amber-500/10"
                                    )}>
                                      {isAberta ? (
                                        <Input
                                          ref={(el) => { if (el) inputRefs.current.set(key, el); else inputRefs.current.delete(key); }}
                                          type="number" inputMode="decimal" min={0} step="any"
                                          className={cn(
                                            "qty-input h-8 text-sm font-semibold text-right",
                                            above && "border-destructive bg-destructive text-destructive-foreground",
                                            savedFlash[key] && "border-primary",
                                            isActive && "ring-2 ring-primary/50"
                                          )}
                                          value={v === 0 ? "" : String(v)}
                                          placeholder="·"
                                          onFocus={(e) => { e.currentTarget.select(); onCellFocus(p.id, sc.id); }}
                                          onChange={(e) => setQty((q) => ({ ...q, [key]: Number(e.target.value) || 0 }))}
                                          onBlur={(e) => { saveItem(sc.id, p.id, Math.max(0, Number(e.target.value) || 0)); onCellBlur(sc.id); }}
                                          onKeyDown={(e) => handleKey(visibleProducts.indexOf(p), selSchools.indexOf(sc), e)}
                                        />
                                      ) : (
                                        <div className={cn("h-8 grid place-items-center text-sm font-semibold", v > 0 ? "" : "text-muted-foreground/40")}>
                                          {v > 0 ? fmtQty(v) : "·"}
                                        </div>
                                      )}
                                      {savedFlash[key] && (
                                        <span className="absolute -top-1 -right-1 text-[9px] text-primary font-bold bg-card rounded">✓</span>
                                      )}
                                      {div && (
                                        <span
                                          className="absolute top-0.5 right-1 text-[10px] text-amber-600 dark:text-amber-400 font-bold"
                                          title={`Divergência aberta — 1ª: ${fmtQty(data.cells[sc.id]?.[p.id] ?? 0)} · 2ª: ${fmtQty(q2 ?? 0)}. Relance a coluna para resolver.`}
                                        >
                                          <AlertTriangle className="w-3 h-3" />
                                        </span>
                                      )}
                                      {ok && !savedFlash[key] && (
                                        <span className="absolute bottom-0.5 right-1 text-[8px] text-emerald-600 dark:text-emerald-400" title="conferido (2ª digitação igual)">●</span>
                                      )}
                                    </td>
                                  );
                                })}
                                <td className={cn("px-2 py-1 text-right border-r font-bold bg-primary/5", overTotal && "text-destructive")}>
                                  {totalSel > 0 ? fmtQty(totalSel) : "·"}
                                </td>
                                <td className={cn(
                                  "px-2 py-1 text-right text-[11px]",
                                  overTotal ? "text-destructive font-semibold" : "text-muted-foreground"
                                )}>
                                  {fmtQty(p.balance)} {p.unit}
                                </td>
                              </tr>
                            );
                          })}
                        </Fragment>
                      ))}
                      {visibleProducts.length === 0 && (
                        <tr><td colSpan={selSchools.length + 3} className="p-8 text-center text-sm text-muted-foreground">
                          Nenhum produto encontrado.
                        </td></tr>
                      )}
                    </tbody>
                    {/* rodapé: uma linha só — quantos itens cada escola tem;
                        o estado de conferência (✓/relançar) vive no cabeçalho da coluna */}
                    <tfoot className="sticky bottom-0">
                      <tr className="bg-muted">
                        <td className="px-3 py-2 text-xs font-semibold sticky left-0 bg-muted z-10">itens lançados</td>
                        {selSchools.map((sc) => (
                          <td key={sc.id} className="px-2 py-2 text-center text-xs font-semibold border-r bg-muted">
                            {Object.entries(qty).filter(([k, v]) => k.startsWith(`${sc.id}:`) && v > 0).length || "—"}
                          </td>
                        ))}
                        <td className="px-2 py-2 text-right text-xs font-bold text-primary border-r bg-muted">
                          {Object.entries(qty).filter(([k, v]) => v > 0 && sel.some((sid) => k.startsWith(`${sid}:`))).length}
                        </td>
                        <td className="bg-muted" />
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* barra inferior */}
                <div id="above-bar" className={cn(
                  "shrink-0 flex flex-wrap items-center gap-3 px-4 py-2.5 border-t text-sm",
                  weekDeficits.length > 0 ? "bg-destructive/10" : "bg-muted/40"
                )}>
                  {weekDeficits.length > 0 ? (
                    <button
                      className="flex items-center gap-2 text-destructive font-medium text-left"
                      onClick={() => document.getElementById(`row-${weekDeficits[0].id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      {weekDeficits.length} {weekDeficits.length === 1 ? "item acima do saldo" : "itens acima do saldo"}:
                      <span className="font-normal truncate max-w-[40%] underline decoration-dotted underline-offset-2">
                        {weekDeficits.slice(0, 3).map((a) => `${a.name} (${fmtQty(a.total)}/${fmtQty(a.balance)})`).join("; ")}
                        {weekDeficits.length > 3 && ` +${weekDeficits.length - 3}`}
                      </span>
                    </button>
                  ) : (
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Package className="w-4 h-4" /> tudo dentro do saldo
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-muted-foreground hidden sm:flex items-center gap-1">
                      <Info className="w-3.5 h-3.5" /> Enter/↓↑ produto · ←→ escola · crosshair segue o cursor
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ══ CONFERÊNCIA (TODAS AS ESCOLAS) ══ */}
        <ConferenceTab data={data} isAberta={isAberta} onRelaunch={openBlind} search={search} />

      </Tabs>

      {/* fechamento da semana */}
      <CloseWeekDialog
        weekId={activeWeekId}
        label={data.week.label}
        open={closeOpen}
        onOpenChange={setCloseOpen}
        onClosed={() => {
          bumpWeeks();
          // otimista: a semana virou FECHADA agora — o botão troca na hora para
          // "Ir para a distribuição" (o reload confirma com os dados do banco)
          setData((d) => (d ? { ...d, week: { ...d.week, status: "FECHADA" } } : d));
          setReloadKey((k) => k + 1);
        }}
      />

      {/* relançamento (2ª digitação cega) */}
      <BlindCheckDialog
        weekId={activeWeekId}
        school={blindSchool}
        products={data.products.map((p) => ({ id: p.id, name: p.name, unit: p.unit, category: p.category, licitName: p.licitName }))}
        open={blindOpen}
        onOpenChange={setBlindOpen}
        onDone={() => setReloadKey((k) => k + 1)}
      />

      {/* convite pós-lançamento: "relançar agora?" */}
      <AlertDialog open={!!promptSchool} onOpenChange={(o) => { if (!o) setPromptSchool(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              Relançar {promptSchool ? shortName(promptSchool.name) : ""} agora?
            </AlertDialogTitle>
            <AlertDialogDescription className="leading-relaxed">
              {promptSchool && (() => {
                const chk = checkInfo(promptSchool.id);
                return <>A escola foi lançada com <b>{chk.itens} {chk.itens === 1 ? "item" : "itens"}</b>.</>;
              })()}{" "}
              A checagem dupla pede a <b>2ª digitação (cega)</b>: o pedido é digitado de novo, sem ver os valores da 1ª, e o sistema compara os dois.
              Pode ser agora — o pedido ainda está fresco — ou depois, pelo botão na coluna da escola.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setPromptSchool(null)}>Mais tarde</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const s = promptSchool;
                setPromptSchool(null);
                if (s) openBlind(s);
              }}
            >
              <RefreshCw className="w-4 h-4" /> Relançar agora
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ─── CONFERÊNCIA (TODAS AS ESCOLAS) ─────────────────────────────────────────
// v0.4: resumo no topo, colunas agrupadas por fase (com as cores dos balões),
// hover de coluna/linha, estado da 2ª digitação por escola e R$ estimado.
function ConferenceTab({
  data, isAberta, onRelaunch, search,
}: {
  data: MatrixData; isAberta: boolean; onRelaunch: (s: SchoolCol) => void; search: string;
}) {
  const [hoverCol, setHoverCol] = useState<string | null>(null);

  // estatísticas gerais da semana
  const stats = useMemo(() => {
    let itens = 0, conferidos = 0, divergentes = 0, escolasCom = 0, escolasConferidas = 0;
    for (const s of data.schools) {
      const cells = data.cells[s.id] ?? {};
      const cells2 = data.cells2[s.id] ?? {};
      let it = 0, conf = 0, div = 0;
      for (const [pid, q1] of Object.entries(cells)) {
        if (q1 <= 0) continue;
        itens++; it++;
        const q2 = cells2[pid];
        if (q2 === undefined) continue;
        if (Math.abs(q2 - q1) < 0.001) { conferidos++; conf++; } else { divergentes++; div++; }
      }
      for (const [pid, q2] of Object.entries(cells2)) {
        if (q2 > 0 && !(cells[pid] > 0)) { divergentes++; div++; }
      }
      if (it > 0) escolasCom++;
      if (it > 0 && div === 0 && conf >= it) escolasConferidas++;
    }
    return { itens, conferidos, divergentes, escolasCom, escolasTotal: data.schools.length, escolasConferidas };
  }, [data]);

  // estado por escola (1ª × 2ª digitação)
  const bySchool = useMemo(() => {
    const m = new Map<string, { itens: number; conferidos: number; divergentes: number }>();
    for (const s of data.schools) {
      const cells = data.cells[s.id] ?? {};
      const cells2 = data.cells2[s.id] ?? {};
      let it = 0, conf = 0, div = 0;
      for (const [pid, q1] of Object.entries(cells)) {
        if (q1 <= 0) continue;
        it++;
        const q2 = cells2[pid];
        if (q2 === undefined) continue;
        if (Math.abs(q2 - q1) < 0.001) conf++; else div++;
      }
      for (const [pid, q2] of Object.entries(cells2)) {
        if (q2 > 0 && !(cells[pid] > 0)) div++;
      }
      m.set(s.id, { itens: it, conferidos: conf, divergentes: div });
    }
    return m;
  }, [data]);

  // colunas agrupadas por fase
  const confGroups = useMemo(() => {
    const g = new Map<string, SchoolCol[]>();
    for (const s of data.schools) {
      const key = PHASES[s.phase] ? s.phase : "REGULAR";
      const arr = g.get(key) ?? [];
      arr.push(s);
      g.set(key, arr);
    }
    return PHASE_ORDER.filter((k) => g.has(k)).map((k) => [k, g.get(k)!] as const);
  }, [data.schools]);

  const confSchools = useMemo(() => confGroups.flatMap(([, list]) => list), [confGroups]);

  // produtos lançados (com filtro de busca)
  const term = search.trim().toLowerCase();
  const productsShown = useMemo(() => (
    data.products.filter((p) =>
      Object.values(data.cells).some((row) => (row[p.id] ?? 0) > 0) &&
      (!term || p.name.toLowerCase().includes(term))
    )
  ), [data, term]);

  const priceOf = useMemo(() => new Map(data.products.map((p) => [p.id, p.price])), [data.products]);
  const schoolValue = (sid: string) =>
    Object.entries(data.cells[sid] ?? {}).reduce((sum, [pid, q]) => sum + q * (priceOf.get(pid) ?? 0), 0);
  const totalValue = confSchools.reduce((s, sc) => s + schoolValue(sc.id), 0);

  return (
    <TabsContent value="conferencia" className="mt-3 flex-1 min-h-0 flex flex-col gap-3">
      {/* resumo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        <Card>
          <CardContent className="p-3">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted-foreground font-medium uppercase tracking-wide">escolas lançaram</span>
              <span className="text-lg font-bold tabular-nums">{stats.escolasCom}<span className="text-muted-foreground text-sm font-medium">/{stats.escolasTotal}</span></span>
            </div>
            <Progress value={stats.escolasTotal ? (stats.escolasCom / stats.escolasTotal) * 100 : 0} className="h-1.5 mt-1.5" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted-foreground font-medium uppercase tracking-wide">itens lançados</span>
              <span className="text-lg font-bold tabular-nums">{stats.itens}</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1.5">células preenchidas na grade</p>
          </CardContent>
        </Card>
        <Card className={cn(stats.escolasConferidas === stats.escolasCom && stats.escolasCom > 0 && "border-emerald-600/40")}>
          <CardContent className="p-3">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted-foreground font-medium uppercase tracking-wide">conferência cega</span>
              <span className={cn("text-lg font-bold tabular-nums", stats.escolasConferidas === stats.escolasCom && stats.escolasCom > 0 ? "text-emerald-600 dark:text-emerald-400" : "")}>
                {stats.escolasConferidas}<span className="text-muted-foreground text-sm font-medium">/{stats.escolasCom}</span>
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1.5">
              {stats.conferidos} células idênticas na 2ª digitação
            </p>
          </CardContent>
        </Card>
        <Card className={cn(stats.divergentes > 0 && "border-destructive/40")}>
          <CardContent className="p-3">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted-foreground font-medium uppercase tracking-wide">divergências</span>
              <span className={cn("text-lg font-bold tabular-nums", stats.divergentes > 0 ? "text-destructive" : "text-emerald-600 dark:text-emerald-400")}>
                {stats.divergentes}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1.5">
              {stats.divergentes > 0 ? "valores diferentes entre as duas digitações — relance a escola para resolver" : "nenhuma — tudo bateu"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="flex-1 min-h-0 flex flex-col">
        <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
          {/* legenda de fases */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2 border-b text-[11px] text-muted-foreground shrink-0">
            {confGroups.map(([k, list]) => (
              <span key={k} className="flex items-center gap-1.5">
                <span className={cn("w-2 h-2 rounded-full", PHASES[k].dot)} />
                <span className={cn("font-semibold", PHASES[k].text)}>{PHASES[k].label}</span>
                <span>{list.length}</span>
              </span>
            ))}
            <span className="ml-auto hidden sm:block">
              {isAberta ? "clique no nome da escola para relançar (2ª digitação)" : "conferência em modo leitura"}
            </span>
          </div>

          <div className="flex-1 min-h-0 overflow-auto thin-scroll">
            <table className="text-sm tabular-nums" style={{ minWidth: Math.max(680, 150 + confSchools.length * 92) }}>
              <thead className="sticky top-0 z-20">
                <tr className="bg-muted">
                  <th rowSpan={2} className="text-left font-semibold px-3 py-2 border-r border-b sticky left-0 bg-muted z-30 min-w-[150px]">
                    Produto
                  </th>
                  {confGroups.map(([k, list]) => (
                    <th key={k} colSpan={list.length} className={cn("px-1 py-1 border-r border-b", PHASES[k].soft)}>
                      <span className={cn("flex items-center justify-center gap-1 text-[10px] font-bold uppercase tracking-wide", PHASES[k].text)}>
                        <span className={cn("w-1.5 h-1.5 rounded-full", PHASES[k].dot)} />
                        {PHASES[k].label.replace(" (padaria)", "")}
                      </span>
                    </th>
                  ))}
                  <th rowSpan={2} className="px-3 py-2 text-right font-bold bg-primary/10 border-b whitespace-nowrap">TOTAL</th>
                  <th rowSpan={2} className="px-2 py-2 text-right font-semibold text-xs border-b whitespace-nowrap">saldo</th>
                </tr>
                <tr className="bg-muted">
                  {confSchools.map((s) => {
                    const chk = bySchool.get(s.id) ?? { itens: 0, conferidos: 0, divergentes: 0 };
                    const state = checkStateOf(chk.itens, chk.conferidos, chk.divergentes);
                    const active = hoverCol === s.id;
                    return (
                      <th
                        key={s.id}
                        onMouseEnter={() => setHoverCol(s.id)}
                        onMouseLeave={() => setHoverCol((c) => (c === s.id ? null : c))}
                        className={cn(
                          "relative px-1.5 py-1 border-r border-b text-xs whitespace-nowrap",
                          active && "bg-primary/10",
                          isAberta && "cursor-pointer"
                        )}
                        onClick={() => isAberta && onRelaunch(s)}
                        title={isAberta ? `${s.name} — relançar (2ª digitação cega)` : s.name}
                      >
                        <div className={cn("absolute top-0 inset-x-0 h-[3px] rounded-t", phaseOf(s.phase).bar)} />
                        <div className="pt-0.5 flex flex-col items-center gap-0.5 min-w-[74px]">
                          <span className="inline-block max-w-[82px] truncate align-bottom font-semibold" title={s.name}>{shortName(s.name)}</span>
                          {/* binário: ✓ conferida · ⚠ divergência · ● lançada sem conferir · nada = sem lançamento */}
                          <span
                            className={cn("flex items-center h-3", CHECK_META[state].text)}
                            title={`${s.name} · ${chk.itens} ${chk.itens === 1 ? "item" : "itens"}${chk.itens > 0 ? ` · ${chk.conferidos} conferido${chk.conferidos === 1 ? "" : "s"}${chk.divergentes > 0 ? ` · ${chk.divergentes} divergência${chk.divergentes === 1 ? "" : "s"}` : ""}` : " · sem lançamento"}`}
                          >
                            {state === "conferida" ? <Check className="w-3 h-3" />
                              : state === "divergente" ? <AlertTriangle className="w-3 h-3" />
                                : chk.itens === 0 ? null
                                  : <span className={cn("w-2 h-2 rounded-full", CHECK_META[state].dot)} />}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {productsShown.map((p, i) => {
                  const total = data.schools.reduce((s, sc) => s + (data.cells[sc.id]?.[p.id] ?? 0), 0);
                  const over = total > p.balance;
                  return (
                    <tr key={p.id} className={cn("border-b hover:bg-muted/30 transition-colors", i % 2 === 1 && "bg-muted/[0.12]")}>
                      <td className={cn("px-3 py-1.5 border-r sticky left-0 z-10 min-w-[150px]", i % 2 === 1 ? "bg-muted" : "bg-card")}>
                        <div className="text-xs font-medium truncate" title={p.name}>{p.name}</div>
                        <div className="text-[10px] text-muted-foreground">{p.unit} · {p.category}</div>
                      </td>
                      {confSchools.map((sc) => {
                        const v = data.cells[sc.id]?.[p.id] ?? 0;
                        const q2 = data.cells2[sc.id]?.[p.id];
                        const div = v > 0 && q2 !== undefined && Math.abs(q2 - v) >= 0.001;
                        const ok = q2 !== undefined && !div;
                        return (
                          <td
                            key={sc.id}
                            onMouseEnter={() => setHoverCol(sc.id)}
                            onMouseLeave={() => setHoverCol((c) => (c === sc.id ? null : c))}
                            className={cn(
                              "px-2 py-1.5 border-r text-right text-xs",
                              v > 0 ? "" : "text-muted-foreground/40",
                              hoverCol === sc.id && "bg-primary/[0.07]",
                              div && "bg-amber-500/15 font-bold"
                            )}
                            title={div ? `1ª: ${fmtQty(v)} · 2ª: ${fmtQty(q2 ?? 0)} — relance a escola para resolver` : ok ? "conferido ✓" : undefined}
                          >
                            {v > 0 ? fmtQty(v) : "·"}
                          </td>
                        );
                      })}
                      <td className={cn("px-3 py-1.5 text-right font-bold bg-primary/5 border-r", over && "text-destructive")}>
                        {fmtQty(total)}
                      </td>
                      <td className={cn("px-2 py-1.5 text-right text-xs", over ? "text-destructive font-semibold" : "text-muted-foreground")}>
                        {fmtQty(p.balance)}
                      </td>
                    </tr>
                  );
                })}
                {productsShown.length === 0 && (
                  <tr><td colSpan={confSchools.length + 3} className="p-8 text-center text-sm text-muted-foreground">
                    {term ? "Nenhum item encontrado com essa busca." : "Nenhum lançamento nesta semana ainda."}
                  </td></tr>
                )}
              </tbody>
              <tfoot className="sticky bottom-0 bg-muted">
                <tr className="border-t">
                  <td className="px-3 py-1.5 font-semibold text-xs sticky left-0 bg-muted z-10 flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5" /> itens/escola
                  </td>
                  {confSchools.map((sc) => (
                    <td key={sc.id} className={cn("px-2 py-1.5 text-right text-xs font-semibold border-r", hoverCol === sc.id && "bg-primary/10")}>
                      {Object.keys(data.cells[sc.id] ?? {}).length || "—"}
                    </td>
                  ))}
                  <td className="px-3 py-1.5 text-right font-bold text-primary border-r" colSpan={2}>
                    {stats.itens} itens
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-1.5 font-semibold text-xs sticky left-0 bg-muted z-10">R$ estimado</td>
                  {confSchools.map((sc) => (
                    <td key={sc.id} className={cn("px-2 py-1.5 text-right text-[11px] text-muted-foreground border-r", hoverCol === sc.id && "bg-primary/10")}>
                      {schoolValue(sc.id) > 0 ? fmtMoney(schoolValue(sc.id)) : "—"}
                    </td>
                  ))}
                  <td className="px-3 py-1.5 text-right text-xs font-bold text-primary border-r" colSpan={2}>
                    {totalValue > 0 ? fmtMoney(totalValue) : "—"}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="px-4 py-2.5 border-t text-[11px] text-muted-foreground leading-relaxed shrink-0">
            ✓ conferida · ⚠ divergência (relance a escola para resolver) · ● lançada, sem conferência ainda · célula âmbar: divergência aberta entre 1ª e 2ª digitação · célula vermelha: total acima do saldo · R$ estimado usa o preço de referência do item licitado.
          </div>
        </CardContent>
      </Card>
    </TabsContent>
  );
}

function Empty({ hint }: { hint: string }) {
  return (
    <div className="p-8 max-w-6xl mx-auto">
      <div className="rounded-xl border border-dashed p-10 text-center text-muted-foreground text-sm">{hint}</div>
    </div>
  );
}
