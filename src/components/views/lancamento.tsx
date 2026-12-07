"use client";

import { useCallback, useEffect, useMemo, useRef, useState, Fragment } from "react";
import { api, useApp, fmtQty, fmtMoney, parseQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { isGestor } from "@/lib/roles";
import { toast } from "sonner";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogCancel, AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { CloseWeekDialog } from "@/components/close-week-dialog";
import { ExtraOrderDialog } from "@/components/extra-order-dialog";
import { ExtraStockDialog } from "@/components/extra-stock-dialog";
import { PageHeader } from "@/components/page-header";
import { CatChip, catRowWash } from "@/lib/cat-tone";
import { BlindCheckDialog } from "@/components/blind-check-dialog";
import { AnimatedNumber } from "@/components/animated-number";
import { NutritionistLoader } from "@/components/nutritionist-loader";
import { EmptyIllustration } from "@/components/empty-illustration";
import { PHASES, PHASE_ORDER, phaseOf, checkStateOf, CHECK_META } from "@/lib/phases";
import { normalizeSearch } from "@/lib/dashboard-pulse";
import {
  computeFuelGauge,
  filterLancamentoProducts,
  summarizeGradeLive,
} from "@/lib/lancamento-metrics";
import { celulasAlteradas, rebaseQty, somasForaDaGrade } from "@/lib/grade-live";
import {
  Star, AlertTriangle, Search, Package, PackagePlus, Lock, PencilLine,
  Check, ChevronDown, ChevronUp, School, Split, ShieldCheck, RefreshCw,
  X, Plus, FilePlus2, Filter, Keyboard, Eye,
} from "lucide-react";

interface ProductCol {
  id: string; name: string; unit: string; category: string; origin: string;
  isStockable: boolean; approvedBrand: string | null; licitName: string | null;
  suppliers: string[]; price: number; balance: number;
  saldos?: { supplier: string; balance: number; balanceMoney: number | null; price?: number }[];
}

const saldoTitle = (p: ProductCol): string => {
  const parts = p.saldos ?? [];
  if (p.isStockable) return `Estoque CD — disponível ${fmtQty(p.balance)} ${p.unit} (físico − comprometido; não conta saldo de fornecedor)`;
  if (parts.length === 0) return "Sem fornecedor licitado — saldo 0 (item acima do saldo vira aviso no fechamento)";
  const linhas = parts.map((s) =>
    `${s.supplier}: ${fmtQty(s.balance)}${s.balanceMoney != null ? ` (R$ ${s.balanceMoney.toLocaleString("pt-BR", { maximumFractionDigits: 0 })})` : ""}${s.price && s.price > 0 ? ` · ${fmtMoney(s.price)}/${p.unit}` : ""}`);
  return parts.length > 1
    ? `${linhas.join("\n")}\n= soma ${parts.length} fornecedores: ${fmtQty(p.balance)} ${p.unit}`
    : `${linhas[0]} — saldo disponível do contrato`;
};

const priceLabel = (p: ProductCol): string => {
  const prices = (p.saldos ?? []).map((s) => s.price ?? 0).filter((v) => v > 0);
  if (prices.length === 0) return p.price > 0 ? `ref. ${fmtMoney(p.price)}` : "";
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  if (prices.length === 1 || max - min <= Math.max(0.01, min * 0.005)) {
    return `ref. ${fmtMoney(min)}`;
  }
  return `ref. ${fmtMoney(min)}–${fmtMoney(max).replace("R$", "").trim()}`;
};

interface SchoolCol {
  id: string; name: string; phase: string;
}
interface MatrixData {
  week: { id: string; label: string; status: string };
  products: ProductCol[];
  schools: SchoolCol[];
  cells: Record<string, Record<string, number>>;
  cells2: Record<string, Record<string, number>>;
  // v0.6.15 — sinal da semana (quantidade de lançamentos + soma dos
  // instantes de edição): a grade manda de volta ao perguntar se algo mudou
  sinal?: { n: number; s: string };
}

// v0.6.15 — resposta do vigia (GET /api/entries?…&vigia=1)
interface VigiaResp {
  mudou: boolean;
  n?: number; s?: string; st?: string;
  cells?: Record<string, Record<string, number>>;
  cells2?: Record<string, Record<string, number>>;
}

// Cadência da grade ao vivo (v0.6.15): digitando/mexendo na grade o servidor
// é perguntado a cada 5 s; parado só olhando (ou com a semana fechada), a cada
// 15 s; a cada 45 s recarrega o conjunto inteiro (produtos, saldos, escolas).
const VIGIA_ATIVO_MS = 5000;
const VIGIA_OCISO_MS = 15000;
const CHEIO_MS = 45000;
const OCIOSO_APOS_MS = 60000;

const MAX_SCHOOLS = 7;
const selKey = (userId?: string) => `lrv-alimenta:schools:${userId ?? "anon"}`;

const shortName = (n: string) =>
  n.replace(/^(fund\.?\s*regular|fund\.?\s*integral|pré[\s-]?escola|creche|cei|interior|apae)\s+/i, "").trim() || n;

interface SchoolCheckInfo {
  itens: number; conferidos: number; divergentes: number; state: ReturnType<typeof checkStateOf>;
}

interface BalanceOver { id: string; name: string; unit: string; total: number; balance: number }
interface BalanceOverFora extends BalanceOver {
  schools: { id: string; name: string; phase: string; qty: number; inGrade: boolean }[];
}

const buildQty = (d: MatrixData, schoolIds: string[]): Record<string, number> => {
  const next: Record<string, number> = {};
  for (const sid of schoolIds) {
    const cells = d.cells[sid] ?? {};
    for (const [pid, q] of Object.entries(cells)) next[`${sid}:${pid}`] = q;
  }
  return next;
};

export function LancamentoView() {
  const me = useApp((s) => s.me);
  const activeWeekId = useApp((s) => s.activeWeekId);
  const activeSchoolId = useApp((s) => s.activeSchoolId);
  const setSchool = useApp((s) => s.setSchool);
  const setView = useApp((s) => s.setView);
  const bumpWeeks = useApp((s) => s.bumpWeeks);

  const [modeTab, setModeTab] = useState<"grade" | "conferencia">("grade");
  const [data, setData] = useState<MatrixData | null>(null);
  const [mySchoolIds, setMySchoolIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState("TODAS");
  const [onlyFilled, setOnlyFilled] = useState(false);
  const [schoolSearch, setSchoolSearch] = useState("");
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const liveOf = useCallback((schoolId: string, productId: string): number => {
    const raw = drafts[`${schoolId}:${productId}`];
    return raw !== undefined ? parseQty(raw) : qty[`${schoolId}:${productId}`] ?? 0;
  }, [drafts, qty]);

  const [savedFlash, setSavedFlash] = useState<Record<string, boolean>>({});
  // v0.6.15 — célula que acabou de mudar por causa de OUTRA pessoa (realce azul curto)
  const [remoteFlash, setRemoteFlash] = useState<Record<string, boolean>>({});
  const [failedSaves, setFailedSaves] = useState<Record<string, { value: number }>>({});
  // v0.6.15 — estado da grade ao vivo (o selo "Ao vivo" da barra inferior)
  const [aoVivo, setAoVivo] = useState<{ minuto: number; erro: boolean }>({ minuto: 0, erro: false });
  const [closeOpen, setCloseOpen] = useState(false);
  const [extraSupplierOpen, setExtraSupplierOpen] = useState(false);
  const [extraStockOpen, setExtraStockOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [warnOpen, setWarnOpen] = useState<null | "grade" | "fora">(null);

  const [focusCell, setFocusCell] = useState<{ pid: string; sid: string } | null>(null);
  const [blindSchool, setBlindSchool] = useState<SchoolCol | null>(null);
  const [blindOpen, setBlindOpen] = useState(false);
  const [promptSchool, setPromptSchool] = useState<SchoolCol | null>(null);

  const promptedRef = useRef<Set<string>>(new Set());
  const promptedKey = (w: string) => `lrv-prompted:${w}`;
  const promptedLoad = (w: string): Set<string> => {
    try {
      const raw = sessionStorage.getItem(promptedKey(w));
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch { return new Set(); }
  };
  const promptedSave = (w: string) => {
    try { sessionStorage.setItem(promptedKey(w), JSON.stringify([...promptedRef.current])); } catch { /* ignore */ }
  };
  useEffect(() => {
    promptedRef.current = activeWeekId ? promptedLoad(activeWeekId) : new Set<string>();
  }, [activeWeekId]);

  const promptTimer = useRef<number | null>(null);
  const blindOpenRef = useRef(false);
  const dataRef = useRef<MatrixData | null>(null);
  const selRef = useRef<string[]>([]);
  const initedWeekRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const lastCellRef = useRef<string | null>(null);

  const refocusGrid = useCallback(() => {
    const k = lastCellRef.current;
    if (k) window.setTimeout(() => { inputRefs.current.get(k)?.focus(); }, 80);
  }, []);

  useEffect(() => { selRef.current = sel; }, [sel]);
  useEffect(() => { blindOpenRef.current = blindOpen; }, [blindOpen]);
  useEffect(() => { dataRef.current = data; }, [data]);

  const promptSchoolRef = useRef(false);
  const closeOpenRef = useRef(false);
  const activeWeekIdRef = useRef(activeWeekId);
  const savingRef = useRef(0);
  // v0.6.15 — grade ao vivo. saveSeqRef sobe a cada gravação que começa: uma
  // leitura do servidor iniciada ANTES de uma gravação não pode ser aplicada
  // DEPOIS dela (traria o valor antigo por cima do que a pessoa acabou de
  // gravar — o campo parecia voltar a ficar vazio).
  const saveSeqRef = useRef(0);
  // fila de gravação por célula (chave "escola:produto")
  const saveChainRef = useRef<Record<string, Promise<void>>>({});
  const ultimaInteracaoRef = useRef(Date.now());
  const ultimaMudancaRef = useRef(0);
  const ultimoCheioRef = useRef(0);
  const remoteFlashTimer = useRef<number | null>(null);
  useEffect(() => { promptSchoolRef.current = promptSchool !== null; }, [promptSchool]);
  useEffect(() => { closeOpenRef.current = closeOpen; }, [closeOpen]);
  useEffect(() => { activeWeekIdRef.current = activeWeekId; }, [activeWeekId]);

  const draftsRef = useRef<Record<string, string>>({});
  useEffect(() => { draftsRef.current = drafts; }, [drafts]);
  const cellsRef = useRef<Record<string, Record<string, number>>>({});
  useEffect(() => { cellsRef.current = data?.cells ?? {}; }, [data?.cells]);
  useEffect(() => () => {
    const weekId = activeWeekIdRef.current;
    if (!weekId) return;
    for (const [key, raw] of Object.entries(draftsRef.current)) {
      const [schoolId, productId] = key.split(":");
      const v = parseQty(raw);
      const prev = cellsRef.current[schoolId]?.[productId] ?? 0;
      if (v <= 0 || v === prev) continue;
      void fetch("/api/entries", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weekId, schoolId, productId, quantity: v }),
      }).catch(() => { /* best-effort */ });
    }
  }, []);

  // ── v0.6.15 — grade ao vivo ────────────────────────────────────────────────
  // Antes a atualização automática (15 s) era PULADA sempre que o cursor estava
  // numa célula de quantidade — ou seja, nunca enquanto a pessoa digitava — e
  // ninguém via o lançamento do colega sem apertar F5. Agora a grade pergunta
  // ao servidor se algo mudou na semana (resposta de uma linha quando não
  // mudou) mesmo durante a digitação, e reaplica as células sem perder o que
  // é local (rascunho, gravação em voo, valor que falhou e está para repetir).
  const marcaInteracao = useCallback(() => { ultimaInteracaoRef.current = Date.now(); }, []);

  const avisarEstadoSemana = useCallback((antes: string, depois: string) => {
    if (antes === depois) return;
    if (depois === "ABERTA") toast.info("A semana foi reaberta por outra pessoa — a grade voltou a aceitar lançamentos");
    else toast.info(`A semana foi ${depois === "ENVIADA" ? "enviada" : "fechada"} por outra pessoa — a grade agora é somente leitura`);
  }, []);

  // Reaplica na tela uma leitura do servidor (célula por célula). `cur` é o
  // que a tela tinha confirmado antes; `next` é a leitura nova.
  const aplicarLeitura = useCallback((cur: MatrixData, next: MatrixData) => {
    const mudadas = celulasAlteradas(cur.cells, next.cells, selRef.current, (k) => k in draftsRef.current);
    setData(next);
    setQty((q) => rebaseQty(q, cur.cells, next.cells, selRef.current));
    if (mudadas.length > 0) {
      ultimaMudancaRef.current = Date.now();
      setRemoteFlash((f) => {
        const n = { ...f };
        for (const k of mudadas) n[k] = true;
        return n;
      });
      if (remoteFlashTimer.current) window.clearTimeout(remoteFlashTimer.current);
      remoteFlashTimer.current = window.setTimeout(() => setRemoteFlash({}), 2600);
    }
  }, []);

  // Carga completa: produtos, saldos, escolas e células da semana.
  const recarregarCheio = useCallback(async (): Promise<void> => {
    const weekId = activeWeekIdRef.current;
    const seq = saveSeqRef.current;
    const r = await api<MatrixData>(`/api/entries?weekId=${weekId}&matrix=1`);
    if (activeWeekIdRef.current !== weekId || saveSeqRef.current !== seq) return;
    const cur = dataRef.current;
    if (!cur) return;
    ultimoCheioRef.current = Date.now();
    avisarEstadoSemana(cur.week.status, r.week.status);
    aplicarLeitura(cur, r);
  }, [aplicarLeitura, avisarEstadoSemana]);

  // Pergunta leve: "mudou algo nesta semana?" — roda com o cursor numa célula.
  const vigiar = useCallback(async (): Promise<void> => {
    const weekId = activeWeekIdRef.current;
    const cur = dataRef.current;
    if (!weekId || !cur || !cur.sinal) return;
    const seq = saveSeqRef.current;
    const r = await api<VigiaResp>(
      `/api/entries?weekId=${weekId}&vigia=1&n=${cur.sinal.n}&s=${encodeURIComponent(cur.sinal.s)}&st=${encodeURIComponent(cur.week.status)}`,
    );
    if (activeWeekIdRef.current !== weekId || saveSeqRef.current !== seq) return;
    if (!r.mudou || !r.cells || !r.cells2 || r.n === undefined || r.s === undefined) return;
    // semana fechada, enviada ou reaberta por outra pessoa: recarrega tudo
    // (o saldo disponível muda junto com o status)
    if (r.st !== cur.week.status) { await recarregarCheio(); return; }
    aplicarLeitura(cur, { ...cur, cells: r.cells, cells2: r.cells2, sinal: { n: r.n, s: r.s } });
  }, [aplicarLeitura, recarregarCheio]);

  useEffect(() => {
    if (!activeWeekId) return;
    let parado = false;
    let timer = 0;
    let erros = 0;
    const agendar = (ms: number) => {
      timer = window.setTimeout(() => { void ciclo(); }, ms);
    };
    const ciclo = async () => {
      if (parado) return;
      // conferência cega aberta: a grade fica parada atrás do diálogo (ele
      // recarrega tudo ao terminar)
      if (blindOpenRef.current) { agendar(VIGIA_ATIVO_MS); return; }
      const visivel = document.visibilityState === "visible";
      if (visivel && dataRef.current) {
        try {
          if (Date.now() - ultimoCheioRef.current >= CHEIO_MS) await recarregarCheio();
          else await vigiar();
          erros = 0;
          // o selo mostra hora cheia: a grade só redesenha quando o minuto vira
          const minuto = Math.floor(Date.now() / 60000);
          setAoVivo((a) => (a.minuto === minuto && !a.erro ? a : { minuto, erro: false }));
        } catch {
          erros++;
          setAoVivo((a) => (a.erro ? a : { minuto: a.minuto, erro: true }));
        }
      }
      const agora = Date.now();
      const ocioso = agora - ultimaInteracaoRef.current > OCIOSO_APOS_MS && agora - ultimaMudancaRef.current > OCIOSO_APOS_MS;
      const fechada = dataRef.current?.week.status !== "ABERTA";
      // sem resposta do servidor: espera dobrando (5 s → 10 s → … → 60 s)
      const espera = erros > 0
        ? Math.min(60000, VIGIA_ATIVO_MS * 2 ** erros)
        : (!visivel || ocioso || fechada) ? VIGIA_OCISO_MS : VIGIA_ATIVO_MS;
      agendar(espera);
    };
    // ao voltar para a aba: pergunta na hora
    const aoVoltar = () => {
      if (parado || document.visibilityState !== "visible") return;
      window.clearTimeout(timer);
      agendar(400);
    };
    agendar(VIGIA_ATIVO_MS);
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    return () => {
      parado = true;
      window.clearTimeout(timer);
      if (remoteFlashTimer.current) window.clearTimeout(remoteFlashTimer.current);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, [activeWeekId, recarregarCheio, vigiar]);

  useEffect(() => {
    const seq = ++loadSeqRef.current;
    (async () => {
      if (!activeWeekId) return;
      try {
        const r = await api<MatrixData>(`/api/entries?weekId=${activeWeekId}&matrix=1`);
        const a = await api<{ assignments: { userId: string; schoolId: string }[] }>("/api/assignments");
        if (seq !== loadSeqRef.current) return;
        setMySchoolIds(new Set(a.assignments.filter((x) => x.userId === me?.id).map((x) => x.schoolId)));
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
          const requestedSchool = useApp.getState().activeSchoolId;
          if (requestedSchool && r.schools.some((s) => s.id === requestedSchool)) {
            selIds = [requestedSchool, ...selIds.filter((id) => id !== requestedSchool)].slice(0, MAX_SCHOOLS);
            setSchool(null);
            try { localStorage.setItem(selKey(me?.id), JSON.stringify(selIds)); } catch { /* ignore */ }
          }
          setSel(selIds);
          setSelectorOpen(selIds.length === 0);
        }
        setDrafts({});
        setFailedSaves({});
        setData(r);
        setQty(buildQty(r, selIds));
      } catch (e) { toast.error((e as Error).message); }
    })();
  }, [activeWeekId, me?.id, reloadKey, setSchool]);

  // Se o usuário já estiver no Lançamento e escolher uma escola via Ctrl+K
  useEffect(() => {
    if (!activeSchoolId || !data) return;
    const raf = requestAnimationFrame(() => {
      if (!data.schools.some((s) => s.id === activeSchoolId)) {
        setSchool(null);
        return;
      }
      const next = [activeSchoolId, ...selRef.current.filter((id) => id !== activeSchoolId)].slice(0, MAX_SCHOOLS);
      setSel(next);
      selRef.current = next;
      setQty(buildQty(data, next));
      setSelectorOpen(false);
      setModeTab("grade");
      try { localStorage.setItem(selKey(me?.id), JSON.stringify(next)); } catch { /* ignore */ }
      setSchool(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [activeSchoolId, data, me?.id, setSchool]);

  const persistSel = (ids: string[]) => {
    setSel(ids);
    selRef.current = ids;
    try { localStorage.setItem(selKey(me?.id), JSON.stringify(ids)); } catch { /* ignore */ }
  };

  const toggleSchool = (id: string) => {
    if (sel.includes(id)) {
      persistSel(sel.filter((s) => s !== id));
      if (sel.length === 1) setSelectorOpen(true);
    } else {
      if (sel.length >= MAX_SCHOOLS) {
        toast.info(`Máximo de ${MAX_SCHOOLS} escolas ao mesmo tempo na grade`);
        return;
      }
      persistSel([...sel, id]);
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

  const schoolsOrdered = useMemo(() => {
    if (!data) return [];
    return [...data.schools].sort((a, b) => {
      const am = mySchoolIds.has(a.id) ? 0 : 1;
      const bm = mySchoolIds.has(b.id) ? 0 : 1;
      return am - bm || a.name.localeCompare(b.name);
    });
  }, [data, mySchoolIds]);

  const selectorGroups = useMemo(() => {
    const term = normalizeSearch(schoolSearch.trim());
    const g = new Map<string, SchoolCol[]>();
    for (const s of schoolsOrdered) {
      if (term && !normalizeSearch(s.name).includes(term)) continue;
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
    [sel, data],
  );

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
    for (const [pid, q2] of Object.entries(cells2)) {
      if (q2 > 0 && !(cells[pid] > 0)) divergentes++;
    }
    return { itens, conferidos, divergentes, state: checkStateOf(itens, conferidos, divergentes) };
  }, [data]);

  const categories = useMemo(() => {
    if (!data) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const p of data.products) {
      if (!seen.has(p.category)) {
        seen.add(p.category);
        out.push(p.category);
      }
    }
    return out;
  }, [data]);

  const selIds = useMemo(() => selSchools.map((s) => s.id), [selSchools]);

  // v0.6.15 — por produto, o que foi lançado nas escolas FORA desta grade.
  // O medidor de saldo usa isso para medir a semana inteira: cada pessoa tem
  // escolas diferentes na tela, e com várias lançando ao mesmo tempo o saldo
  // de um item é o mesmo para todas.
  const foraDaGrade = useMemo(
    () => somasForaDaGrade(data?.cells ?? {}, selIds),
    [data?.cells, selIds],
  );

  const visibleProducts = useMemo(() => {
    if (!data) return [];
    return filterLancamentoProducts(data.products, {
      search,
      category: catFilter,
      onlyFilled,
      schoolIds: selIds,
      getLiveQty: liveOf,
    });
  }, [data, search, catFilter, onlyFilled, selIds, liveOf]);

  const groups = useMemo(() => {
    const g = new Map<string, ProductCol[]>();
    for (const p of visibleProducts) {
      const arr = g.get(p.category) ?? [];
      arr.push(p);
      g.set(p.category, arr);
    }
    return [...g.entries()];
  }, [visibleProducts]);

  const gradeSummary = useMemo(() => {
    if (!data) return { filledCells: 0, activeProducts: 0, estimatedValue: 0, overBalanceCount: 0 };
    return summarizeGradeLive(data.products, selIds, liveOf);
  }, [data, selIds, liveOf]);

  // Contador global de escolas lançadas e pendentes de conferência (para a badge da aba Conferência)
  const weekConferenceCounts = useMemo(() => {
    if (!data) return { launched: 0, pendingCheck: 0 };
    let launched = 0;
    let pendingCheck = 0;
    for (const s of data.schools) {
      const info = checkInfo(s.id);
      if (info.itens > 0) {
        launched++;
        if (info.state !== "conferida") pendingCheck++;
      }
    }
    return { launched, pendingCheck };
  }, [data, checkInfo]);

  const saveItem = useCallback(async (schoolId: string, productId: string, value: number) => {
    if (!activeWeekId) return;
    const key = `${schoolId}:${productId}`;
    const prev = dataRef.current?.cells[schoolId]?.[productId] ?? 0;
    if (value === prev) {
      setFailedSaves((f) => { if (!(key in f)) return f; const rest = { ...f }; delete rest[key]; return rest; });
      return;
    }
    const wkId = activeWeekId;
    // v0.6.15 — o valor digitado aparece NA HORA na célula. Antes ele sumia
    // enquanto o servidor respondia e voltava com o ✓: com a rede mais lenta
    // ou o servidor atendendo vários usuários, a célula ficava vazia por um
    // instante e parecia que o lançamento tinha se perdido. Se a gravação
    // falhar, a célula volta ao que o servidor tem.
    setQty((q) => ({ ...q, [key]: value }));
    // v0.6.15 — gravações da MESMA célula saem em fila: a pessoa corrigia o
    // valor antes de a gravação anterior responder e as duas podiam chegar ao
    // servidor invertidas (ficava gravado o valor antigo). Cada célula tem a
    // sua fila; células diferentes seguem em paralelo.
    const executar = async () => {
      savingRef.current++;
      saveSeqRef.current++;
      try {
        await api("/api/entries", {
          method: "POST",
          body: JSON.stringify({ weekId: wkId, schoolId, productId, quantity: value }),
        });
        if (activeWeekIdRef.current === wkId) {
          setQty((q) => ({ ...q, [`${schoolId}:${productId}`]: value }));
          setData((d) => {
            if (!d) return d;
            const cells = { ...d.cells };
            const row = { ...(cells[schoolId] ?? {}) };
            if (value > 0) row[productId] = value; else delete row[productId];
            cells[schoolId] = row;
            const cells2 = { ...d.cells2 };
            const row2 = { ...(cells2[schoolId] ?? {}) };
            delete row2[productId];
            cells2[schoolId] = row2;
            return { ...d, cells, cells2 };
          });
          setSavedFlash((f) => ({ ...f, [key]: true }));
          setFailedSaves((f) => { if (!(key in f)) return f; const rest = { ...f }; delete rest[key]; return rest; });
          setTimeout(() => setSavedFlash((f) => ({ ...f, [key]: false })), 950);
        }
      } catch (e) {
        // volta ao que o servidor confirmou — só se a célula ainda mostra
        // ESTE valor (pode já haver uma correção mais nova na fila)
        const confirmado = dataRef.current?.cells[schoolId]?.[productId] ?? 0;
        setQty((q) => (q[key] === value ? { ...q, [key]: confirmado } : q));
        setFailedSaves((f) => ({ ...f, [key]: { value } }));
        toast.error((e as Error).message);
      } finally {
        savingRef.current--;
      }
    };
    const fila = saveChainRef.current;
    const esta = (fila[key] ?? Promise.resolve()).catch(() => undefined).then(executar);
    fila[key] = esta;
    void esta.finally(() => { if (fila[key] === esta) delete fila[key]; });
    await esta;
  }, [activeWeekId]);

  const retryFailedSaves = async () => {
    const pending = Object.entries(failedSaves);
    for (const [key, { value }] of pending) {
      const [schoolId, productId] = key.split(":");
      await saveItem(schoolId, productId, value);
    }
  };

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

  const onCellFocus = (pid: string, sid: string) => {
    setFocusCell({ pid, sid });
    const prevKey = lastCellRef.current;
    lastCellRef.current = `${sid}:${pid}`;
    if (!data || !isAberta || blindOpenRef.current) return;
    const prevSid = prevKey?.split(":")[0];
    if (prevSid && prevSid !== sid && !promptedRef.current.has(prevSid)) {
      const st = checkInfo(prevSid);
      if (st.itens > 0 && st.state !== "conferida") {
        promptedRef.current.add(prevSid);
        if (activeWeekId) promptedSave(activeWeekId);
        const sc = selSchools.find((x) => x.id === prevSid);
        if (sc) setPromptSchool(sc);
      }
    }
  };

  const onCellBlur = (schoolId: string, justSaved = 0) => {
    if (!data || !isAberta || blindOpenRef.current) return;
    const st = checkInfo(schoolId);
    const temDigitadoLocal = justSaved > 0
      || Object.entries(qty).some(([k, v]) => k.startsWith(`${schoolId}:`) && v > 0);
    if (st.state === "conferida" || promptedRef.current.has(schoolId)) return;
    if (st.itens === 0 && !temDigitadoLocal) return;
    if (promptTimer.current) window.clearTimeout(promptTimer.current);
    promptTimer.current = window.setTimeout(() => {
      const activeKey = [...inputRefs.current.entries()].find(([, el]) => el === document.activeElement)?.[0];
      if ((activeKey && activeKey.startsWith(`${schoolId}:`)) || blindOpenRef.current) return;
      const d = dataRef.current;
      if (!d) return;
      const itens = Object.values(d.cells[schoolId] ?? {}).filter((v) => v > 0).length;
      if (itens === 0) return;
      const sc = d.schools.find((x) => x.id === schoolId);
      if (sc && !promptedRef.current.has(schoolId)) {
        promptedRef.current.add(schoolId);
        if (activeWeekId) promptedSave(activeWeekId);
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

  const scrollRow = (pid: string) =>
    document.getElementById(`row-${pid}`)?.scrollIntoView({ behavior: "smooth", block: "center" });

  const balanceWarn = useMemo(() => {
    if (!data) return { grade: [] as BalanceOver[], fora: [] as BalanceOverFora[] };
    const inGrade = new Set(selSchools.map((s) => s.id));
    const grade = data.products
      .map((p) => ({
        id: p.id, name: p.name, unit: p.unit,
        total: selSchools.reduce((s, sc) => s + liveOf(sc.id, p.id), 0),
        balance: p.balance,
      }))
      .filter((p) => p.total > p.balance)
      .sort((a, b) => (b.total - b.balance) - (a.total - a.balance));
    const naGrade = new Set(grade.map((g) => g.id));
    const fora = data.products
      .filter((p) => !naGrade.has(p.id))
      .map((p) => {
        let total = 0;
        const schools: BalanceOverFora["schools"] = [];
        for (const sc of data.schools) {
          const v = inGrade.has(sc.id) ? liveOf(sc.id, p.id) : (data.cells[sc.id]?.[p.id] ?? 0);
          if (v > 0) {
            total += v;
            schools.push({ id: sc.id, name: sc.name, phase: sc.phase, qty: v, inGrade: inGrade.has(sc.id) });
          }
        }
        schools.sort((a, b) => b.qty - a.qty);
        return { id: p.id, name: p.name, unit: p.unit, total, balance: p.balance, schools };
      })
      .filter((p) => p.total > p.balance)
      .sort((a, b) => (b.total - b.balance) - (a.total - a.balance));
    return { grade, fora };
  }, [data, selSchools, liveOf]);

  // Largura da coluna Produto ajustada ao maior nome visível na lista (sem espaço ocioso)
  const prodColW = useMemo(() => {
    const longest = visibleProducts.reduce((max, p) => Math.max(max, p.name.length), 14);
    return Math.min(285, Math.max(168, Math.round(longest * 7.6 + 40)));
  }, [visibleProducts]);

  if (!activeWeekId) {
    return <Empty hint="Escolha uma semana no topo para lançar pedidos." />;
  }
  if (!data) {
    return <NutritionistLoader label="Conferindo a grade de lançamento…" />;
  }

  const isAdmin = isGestor(me);

  return (
    <div
      className="h-full flex flex-col p-4 sm:p-5 max-w-[1600px] mx-auto gap-3"
      // v0.6.15 — toda interação avisa que a pessoa está trabalhando na grade
      // (o servidor passa a ser perguntado a cada 5 s em vez de 15 s)
      onKeyDownCapture={marcaInteracao}
      onPointerDownCapture={marcaInteracao}
      onFocusCapture={marcaInteracao}
    >
      {/* Cabeçalho + Ações da semana */}
      <div className="flex flex-wrap items-end gap-3 shrink-0">
        <PageHeader
          icon={PencilLine}
          title="Lançamento"
          desc={!isAberta ? "Somente leitura" : undefined}
          className="flex-1 min-w-[220px]"
        />
        <div className="flex flex-wrap items-center gap-2">
          {isAberta && isAdmin && (
            <Button size="sm" className="h-9 shadow-xs" onClick={() => setCloseOpen(true)}>
              <Lock className="w-4 h-4" /> Fechar semana
            </Button>
          )}
          {!isAberta && isAdmin && data.week.status === "FECHADA" && (
            <Button size="sm" className="h-9 shadow-xs" onClick={() => setView("distribuicao")}>
              <Split className="w-4 h-4" /> Ir para a distribuição
            </Button>
          )}
          {!isAberta && isAdmin && (
            <Button size="sm" variant="outline" className="h-9" onClick={() => setExtraSupplierOpen(true)}>
              <FilePlus2 className="w-3.5 h-3.5" /> Extra fornecedor
            </Button>
          )}
          {data.week.status === "ENVIADA" && isAdmin && (
            <Button size="sm" variant="outline" className="h-9" onClick={() => setExtraStockOpen(true)}>
              <PackagePlus className="w-3.5 h-3.5" /> Extra estoque
            </Button>
          )}
        </div>
      </div>

      {/* Barra de controle: Abas com mola + Filtros rápidos + Busca */}
      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
        <LayoutGroup id="lancamento-mode-tabs">
          <div className="inline-flex items-center gap-1 rounded-xl bg-muted/85 p-1 border border-border/75">
            <button
              type="button"
              onClick={() => setModeTab("grade")}
              className={cn(
                "relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap",
                modeTab === "grade" ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {modeTab === "grade" && (
                <motion.span
                  layoutId="lancamento-mode-tab"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  className="absolute inset-0 rounded-lg bg-card shadow-xs border border-border/70"
                />
              )}
              <PencilLine className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Grade de digitação</span>
            </button>

            <button
              type="button"
              onClick={() => setModeTab("conferencia")}
              className={cn(
                "relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap",
                modeTab === "conferencia" ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {modeTab === "conferencia" && (
                <motion.span
                  layoutId="lancamento-mode-tab"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  className="absolute inset-0 rounded-lg bg-card shadow-xs border border-border/70"
                />
              )}
              <ShieldCheck className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Conferência</span>
              {weekConferenceCounts.pendingCheck > 0 && (
                <span className="relative z-10 font-mono text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-400 tabular-nums">
                  {weekConferenceCounts.pendingCheck} pend.
                </span>
              )}
            </button>
          </div>
        </LayoutGroup>

        {/* Filtros rápidos da grade */}
        {modeTab === "grade" && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar por categoria"
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="h-9 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="TODAS">Todas as categorias ({data.products.length})</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setOnlyFilled((v) => !v)}
              className={cn(
                "h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap",
                onlyFilled
                  ? "border-primary bg-primary/10 text-primary font-semibold"
                  : "border-border bg-card text-muted-foreground hover:text-foreground hover:bg-accent/50",
              )}
            >
              <Filter className="w-3.5 h-3.5" />
              Só preenchidos
              {gradeSummary.activeProducts > 0 && (
                <span className="font-mono text-[11px] tabular-nums opacity-80">
                  ({gradeSummary.activeProducts})
                </span>
              )}
            </button>
          </div>
        )}

        {/* Busca de produto */}
        <div className="relative ml-auto">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar produto…"
            className="pl-8 pr-8 h-9 w-48 sm:w-60 bg-card"
          />
          {search && (
            <button
              type="button"
              aria-label="Limpar busca de produto"
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* ── CONTEÚDO: GRADE MULTI-ESCOLA ─────────────────────────────────────── */}
      {modeTab === "grade" ? (
        <div className="flex-1 min-h-0 flex flex-col gap-3">
          {/* Dock seletor de escolas — enxuto em 1 linha quando fechado */}
          <div className="surface-panel rounded-xl px-3 py-1.5 shrink-0">
            <div className={cn(
              "flex items-center gap-2 min-w-0",
              selectorOpen ? "flex-wrap py-0.5" : "flex-nowrap",
            )}>
              <div className="flex items-center gap-1.5 shrink-0">
                <School className="w-3.5 h-3.5 text-primary shrink-0" />
                <span className="text-xs font-semibold tracking-tight whitespace-nowrap">Escolas</span>
                <span className={cn(
                  "font-mono text-[10px] font-bold px-1.5 py-0.5 rounded-md tabular-nums",
                  sel.length > 0 ? "bg-primary/12 text-primary" : "bg-muted text-muted-foreground",
                )}>
                  {sel.length}/{MAX_SCHOOLS}
                </span>
              </div>

              {!selectorOpen && (
                <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5">
                  {selSchools.map((s) => {
                    const ph = phaseOf(s.phase);
                    const chk = checkInfo(s.id);
                    return (
                      <button
                        type="button"
                        key={s.id}
                        onClick={() => toggleSchool(s.id)}
                        title={`${s.name} — clique para remover da grade`}
                        className={cn(
                          "h-6 pl-2 pr-1 rounded-md border inline-flex items-center gap-1 text-[11px] font-medium shrink-0 whitespace-nowrap transition-all hover:brightness-95 dark:hover:brightness-125",
                          ph.chip,
                        )}
                      >
                        {chk.state === "conferida" && <Check className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400 shrink-0" />}
                        {chk.state === "divergente" && <AlertTriangle className="w-2.5 h-2.5 text-destructive shrink-0" />}
                        {(chk.state === "rascunho" || chk.state === "conferindo") && (
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                        )}
                        <span className="max-w-[7.5rem] truncate">{shortName(s.name)}</span>
                        <X className="w-2.5 h-2.5 opacity-55 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="ml-auto flex items-center gap-1 shrink-0">
                {selectorOpen && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={schoolSearch}
                      onChange={(e) => setSchoolSearch(e.target.value)}
                      placeholder="Filtrar escola…"
                      className="pl-8 h-7 w-40 sm:w-52 text-xs"
                    />
                  </div>
                )}
                <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-[11px] gap-1 shrink-0" onClick={selectMine}>
                  <Star className="w-3 h-3" /> Minhas
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={selectorOpen ? "secondary" : "ghost"}
                  className="h-7 px-2.5 text-[11px] gap-1 shrink-0"
                  onClick={() => setSelectorOpen((o) => !o)}
                >
                  {selectorOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  {selectorOpen ? "Fechar" : "Escolher"}
                </Button>
              </div>
            </div>

            <AnimatePresence initial={false}>
              {selectorOpen && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  className="overflow-hidden"
                >
                  <div className="mt-3 pt-2.5 border-t border-border/75 space-y-2.5 max-h-56 overflow-y-auto thin-scroll pr-1">
                    {selectorGroups.map(([phKey, list]) => {
                      const ph = PHASES[phKey];
                      return (
                        <div key={phKey}>
                          <div className="flex items-center gap-1.5 mb-1.5 sticky top-0 bg-card/95 backdrop-blur py-0.5 z-10">
                            <span className={cn("w-2 h-2 rounded-full", ph.dot)} />
                            <span className={cn("text-[11px] font-bold uppercase tracking-wide", ph.text)}>{ph.label}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">{list.length}</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {list.map((s) => {
                              const count = Object.keys(data.cells[s.id] ?? {}).length;
                              const mine = mySchoolIds.has(s.id);
                              const active = sel.includes(s.id);
                              const chk = checkInfo(s.id);
                              return (
                                <button
                                  type="button"
                                  key={s.id}
                                  onClick={() => toggleSchool(s.id)}
                                  title={`${s.name} — ${ph.label}${count > 0 ? ` · ${count} itens` : ""}`}
                                  className={cn(
                                    "h-8 pl-2.5 pr-2 rounded-lg border flex items-center gap-1.5 text-xs transition-all",
                                    active
                                      ? cn(ph.chipOn, "font-semibold shadow-xs")
                                      : cn(ph.chip, "hover:brightness-95 dark:hover:brightness-125"),
                                  )}
                                >
                                  {active ? <Check className="w-3 h-3" /> : mine ? <Star className="w-3 h-3 fill-current" /> : null}
                                  <span className="max-w-[11rem] truncate">{shortName(s.name)}</span>
                                  {count > 0 && (
                                    <span className={cn(
                                      "font-mono text-[10px] font-bold rounded px-1.5 py-0.5 tabular-nums",
                                      chk.state === "divergente"
                                        ? "bg-destructive/15 text-destructive"
                                        : chk.state === "conferida"
                                          ? "bg-emerald-600/20 text-emerald-800 dark:text-emerald-300"
                                          : active ? "bg-white/25" : "bg-black/[0.06] dark:bg-white/10",
                                    )}>
                                      {count}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                    {selectorGroups.length === 0 && (
                      <div className="text-sm text-muted-foreground py-3 text-center">Nenhuma escola encontrada.</div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {selSchools.length === 0 ? (
            <div className="surface-panel rounded-2xl p-10 text-center text-sm text-muted-foreground">
              Selecione ao menos uma escola acima para começar a lançar.
            </div>
          ) : (
            <div className="surface-panel rounded-2xl overflow-hidden flex-1 min-h-0 flex flex-col">
              {/* Falha de auto-save visível até resolver */}
              {Object.keys(failedSaves).length > 0 && (
                <div className="flex items-center gap-2 px-4 py-2.5 border-b border-amber-500/30 bg-amber-500/10 text-xs">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="flex-1 text-amber-800 dark:text-amber-300 font-medium">
                    {Object.keys(failedSaves).length} célula{Object.keys(failedSaves).length > 1 ? "s" : ""} não salva{Object.keys(failedSaves).length > 1 ? "s" : ""} — o que você digitou pode se perder ao recarregar.
                  </span>
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => void retryFailedSaves()}>
                    Tentar de novo
                  </Button>
                </div>
              )}

              {/* Matriz de precisão com coluna Produto auto-ajustável */}
              <div className="flex-1 min-h-0 overflow-auto thin-scroll bg-muted/20">
                <table
                  className="text-sm tabular-nums w-max border-separate border-spacing-0 bg-card"
                  style={{ minWidth: prodColW + selSchools.length * 98 + 213 }}
                >
                  <thead className="sticky top-0 z-20">
                    <tr className="bg-muted">
                      <th
                        style={{ width: prodColW, minWidth: prodColW, maxWidth: prodColW }}
                        className="text-left font-semibold px-3.5 py-2 border-r border-b border-border sticky left-0 bg-muted z-30 text-xs text-muted-foreground uppercase tracking-wider"
                      >
                        Produto
                      </th>
                      {selSchools.map((s) => {
                        const ph = phaseOf(s.phase);
                        const chk = checkInfo(s.id);
                        const activeCol = focusCell?.sid === s.id;
                        const label = chk.state === "conferida"
                          ? "conferida — 1ª e 2ª digitação batem"
                          : chk.state === "divergente"
                            ? "divergência aberta — clique para relançar e resolver"
                            : chk.state === "vazia"
                              ? "sem lançamento"
                              : isAberta ? "lançada — clique para 2ª digitação cega" : "lançada, sem conferência";
                        return (
                          <th
                            key={s.id}
                            onClick={() => isAberta && chk.state !== "vazia" && openBlind(s)}
                            onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && isAberta && chk.state !== "vazia") { e.preventDefault(); openBlind(s); } }}
                            tabIndex={isAberta && chk.state !== "vazia" ? 0 : undefined}
                            role={isAberta && chk.state !== "vazia" ? "button" : undefined}
                            title={`${s.name} — ${label}`}
                            className={cn(
                              "relative px-1.5 py-2 border-r border-b border-border text-xs whitespace-nowrap select-none transition-colors w-[100px] min-w-[96px] bg-muted",
                              isAberta && chk.state !== "vazia" && "cursor-pointer hover:bg-accent/70",
                              activeCol && "bg-primary/12",
                            )}
                          >
                            <div className={cn("absolute top-0 inset-x-0 h-[3px]", ph.bar)} />
                            <div className="flex items-center justify-center gap-1">
                              <span className={cn("max-w-[74px] truncate font-bold text-[11px]", activeCol ? "text-primary" : "text-foreground")}>
                                {shortName(s.name)}
                              </span>
                              {chk.state === "conferida" && <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />}
                              {chk.state === "divergente" && <AlertTriangle className="w-3 h-3 text-destructive shrink-0" />}
                              {(chk.state === "rascunho" || chk.state === "conferindo") && (
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                              )}
                            </div>
                          </th>
                        );
                      })}
                      <th className="sticky right-[133px] z-30 px-2.5 py-2 border-l border-b border-border text-right text-[11px] font-bold tracking-wider uppercase bg-muted text-primary whitespace-nowrap w-[79px] min-w-[79px] overflow-hidden">
                        <span aria-hidden className="pointer-events-none absolute inset-0 bg-primary/10" />
                        <span className="relative z-10">TOTAL</span>
                      </th>
                      <th className="sticky right-0 z-40 px-3 py-2 border-l border-b border-border text-right text-[11px] font-semibold tracking-wider uppercase text-muted-foreground whitespace-nowrap w-[134px] min-w-[134px] bg-muted">
                        Saldo
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map(([cat, prods]) => (
                      <Fragment key={cat}>
                        <tr className={catRowWash(cat)}>
                          <td
                            colSpan={selSchools.length + 3}
                            className="px-3.5 py-1.5 border-b border-border/75"
                          >
                            <CatChip cat={cat} count={prods.length} />
                          </td>
                        </tr>
                        {prods.map((p) => {
                          const totalSel = selSchools.reduce((s, sc) => s + liveOf(sc.id, p.id), 0);
                          // v0.6.15 — o medidor mede a SEMANA inteira: o que está
                          // nesta grade (ao vivo, com o que foi digitado) + o que as
                          // outras pessoas lançaram nas escolas fora dela. Antes
                          // media só a grade: com cada pessoa olhando escolas
                          // diferentes, todos viam "dentro do saldo" ao mesmo tempo.
                          const foraInfo = foraDaGrade.get(p.id);
                          const fora = foraInfo?.qty ?? 0;
                          const totalSemana = totalSel + fora;
                          const gauge = computeFuelGauge(totalSemana, p.balance);
                          const overTotal = gauge.tier === "critical";
                          // fatia da barra que é desta grade (o resto é das outras escolas)
                          const fatiaGrade = totalSemana > 0 ? Math.min(1, totalSel / totalSemana) : 1;
                          const tituloSaldo = [
                            `Nesta grade: ${fmtQty(totalSel)} ${p.unit}`,
                            fora > 0
                              ? `Outras escolas da semana (${foraInfo!.escolas}): ${fmtQty(fora)} ${p.unit} — lançado por outras pessoas, atualiza sozinho`
                              : "Nenhuma outra escola lançou este item nesta semana",
                            `Semana inteira: ${fmtQty(totalSemana)} de ${fmtQty(p.balance)} ${p.unit} de saldo`,
                            "",
                            saldoTitle(p),
                          ].join("\n");
                          const activeRow = focusCell?.pid === p.id;

                          return (
                            <tr
                              key={p.id}
                              id={`row-${p.id}`}
                              className={cn(
                                "transition-colors",
                                activeRow ? "bg-primary/[0.06]" : "hover:bg-muted/25",
                              )}
                            >
                              {/* Coluna fixa do Produto ajustada ao maior nome da lista */}
                              <td
                                style={{ width: prodColW, minWidth: prodColW, maxWidth: prodColW }}
                                className={cn(
                                  "relative px-3.5 py-1.5 border-r border-b border-border/60 sticky left-0 z-10 transition-colors",
                                  activeRow ? "bg-emerald-50/95 dark:bg-[#13261c]" : "bg-card",
                                )}
                              >
                                {activeRow && (
                                  <span className="absolute inset-y-0 left-0 w-[3px] bg-primary" />
                                )}
                                <div
                                  className="text-[13px] font-semibold truncate text-foreground"
                                  title={p.licitName && p.licitName !== p.name ? `${p.name}\nLicitação: ${p.licitName}` : p.name}
                                >
                                  {p.name}
                                </div>
                                <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mt-0.5">
                                  <span className="font-mono font-semibold text-foreground/70">{p.unit}</span>
                                  {p.price > 0 && <span className="font-mono">· {priceLabel(p)}</span>}
                                  {p.approvedBrand && (
                                    <span className="px-1 py-px rounded bg-muted text-[9px] font-medium text-muted-foreground truncate max-w-[110px]">
                                      {p.approvedBrand}
                                    </span>
                                  )}
                                </div>
                              </td>

                              {/* Células de digitação por escola */}
                              {selSchools.map((sc) => {
                                const key = `${sc.id}:${p.id}`;
                                const v = liveOf(sc.id, p.id);
                                const above = v > p.balance;
                                const q2 = data.cells2[sc.id]?.[p.id];
                                const div = q2 !== undefined && Math.abs(q2 - (data.cells[sc.id]?.[p.id] ?? 0)) >= 0.001;
                                const ok = q2 !== undefined && !div;
                                const activeCol = focusCell?.sid === sc.id;
                                const isActive = activeCol && activeRow;

                                return (
                                  <td
                                    key={key}
                                  className={cn(
                                    "px-1.5 py-1.5 border-r border-b border-border/60 relative transition-colors",
                                    above && "bg-destructive/10",
                                    activeCol && !activeRow && "bg-primary/[0.045]",
                                    isActive && "bg-primary/[0.11]",
                                    div && !above && "bg-amber-500/10",
                                    // v0.6.15 — mudou agora há pouco por causa de outra pessoa
                                    remoteFlash[key] && !above && !div && "bg-sky-500/10",
                                  )}
                                  >
                                    {isAberta ? (
                                      <Input
                                        ref={(el) => { if (el) inputRefs.current.set(key, el); else inputRefs.current.delete(key); }}
                                        type="text"
                                        inputMode="decimal"
                                        autoComplete="off"
                                        className={cn(
                                          "qty-input h-8 text-sm font-mono font-bold text-right transition-all bg-background/85",
                                          above && "border-destructive bg-destructive text-destructive-foreground",
                                          savedFlash[key] && !above && "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40",
                                          remoteFlash[key] && !above && !savedFlash[key] && "border-sky-500",
                                          isActive && !above && "ring-2 ring-primary/50 border-primary bg-card shadow-xs",
                                        )}
                                        value={drafts[key] ?? (v === 0 ? "" : fmtQty(v))}
                                        placeholder="·"
                                        onFocus={(e) => { e.currentTarget.select(); onCellFocus(p.id, sc.id); }}
                                        onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                                        onBlur={() => {
                                          const raw = drafts[key];
                                          setDrafts((d) => { const n = { ...d }; delete n[key]; return n; });
                                          if (raw === undefined) return;
                                          const val = parseQty(raw);
                                          saveItem(sc.id, p.id, val);
                                          onCellBlur(sc.id, val);
                                        }}
                                        onKeyDown={(e) => handleKey(visibleProducts.indexOf(p), selSchools.indexOf(sc), e)}
                                      />
                                    ) : (
                                      <div className={cn("h-8 grid place-items-center text-sm font-mono font-semibold", v > 0 ? "" : "text-muted-foreground/35")}>
                                        {v > 0 ? fmtQty(v) : "·"}
                                      </div>
                                    )}

                                    <AnimatePresence>
                                      {savedFlash[key] && (
                                        <motion.span
                                          initial={{ opacity: 0, scale: 0.5 }}
                                          animate={{ opacity: 1, scale: 1 }}
                                          exit={{ opacity: 0, scale: 0.7 }}
                                          transition={{ type: "spring", stiffness: 500, damping: 28 }}
                                          className="pointer-events-none absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-emerald-600 text-white grid place-items-center text-[9px] font-bold shadow-xs"
                                        >
                                          ✓
                                        </motion.span>
                                      )}
                                    </AnimatePresence>

                                    {div && (
                                      <span
                                        className="absolute top-0.5 right-1 text-amber-600 dark:text-amber-400"
                                        title={`Divergência aberta — 1ª: ${fmtQty(data.cells[sc.id]?.[p.id] ?? 0)} · 2ª: ${fmtQty(q2 ?? 0)}. Clique na coluna para resolver.`}
                                      >
                                        <AlertTriangle className="w-3 h-3" />
                                      </span>
                                    )}
                                    {remoteFlash[key] && !savedFlash[key] && (
                                      <span
                                        className="pointer-events-none absolute bottom-1 left-1.5 w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400"
                                        title="Valor atualizado agora há pouco — lançamento de outra pessoa"
                                      />
                                    )}
                                    {ok && !savedFlash[key] && (
                                      <span
                                        className="pointer-events-none absolute bottom-1 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400"
                                        title="Conferido (2ª digitação igual)"
                                      />
                                    )}
                                  </td>
                                );
                              })}

                              {/* TOTAL da grade — fixo à direita, 1px sob Saldo para eliminar fresta */}
                              <td className={cn(
                                "sticky right-[133px] z-10 px-2.5 py-1.5 text-right border-l border-b border-border/60 font-mono font-bold bg-card w-[79px] min-w-[79px] overflow-hidden",
                                overTotal ? "text-destructive" : totalSel > 0 ? "text-foreground" : "text-muted-foreground/40",
                              )}>
                                <span aria-hidden className="pointer-events-none absolute inset-0 bg-primary/[0.045]" />
                                <span className="relative z-10">{totalSel > 0 ? fmtQty(totalSel) : "·"}</span>
                              </td>

                              {/* SALDO com barra medidora — fixo à direita */}
                              <td className={cn(
                                "sticky right-0 z-20 px-3 py-1.5 text-right border-l border-r border-b border-border/60 w-[134px] min-w-[134px]",
                                activeRow ? "bg-emerald-50/95 dark:bg-[#13261c]" : "bg-card",
                              )}>
                                <div className="flex flex-col items-end gap-1" title={tituloSaldo}>
                                  <div className="flex items-baseline gap-1.5 leading-none">
                                    {overTotal && (
                                      <span className="font-mono text-[10px] font-bold text-destructive">
                                        +{fmtQty(gauge.excess)}
                                      </span>
                                    )}
                                    <span className={cn(
                                      "font-mono text-[11px] whitespace-nowrap",
                                      overTotal
                                        ? "text-destructive font-bold"
                                        : gauge.tier === "warning"
                                          ? "text-amber-700 dark:text-amber-400 font-semibold"
                                          : "text-muted-foreground",
                                    )}>
                                      {fmtQty(p.balance)} {p.unit}
                                    </span>
                                  </div>

                                  {/* Barra medidora em tempo real — semana inteira:
                                      parte cheia = nesta grade, parte clara = escolas
                                      fora dela (lançamento das outras pessoas) */}
                                  <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden flex">
                                    {gauge.tier !== "idle" && (
                                      <>
                                        <div
                                          style={{ width: `${gauge.fillPct * fatiaGrade}%` }}
                                          className={cn(
                                            "h-full transition-all duration-200",
                                            gauge.tier === "healthy" && "bg-emerald-600 dark:bg-emerald-400",
                                            gauge.tier === "warning" && "bg-amber-500",
                                            gauge.tier === "critical" && "bg-destructive",
                                          )}
                                        />
                                        {fora > 0 && (
                                          <div
                                            style={{ width: `${gauge.fillPct * (1 - fatiaGrade)}%` }}
                                            className={cn(
                                              "h-full transition-all duration-200",
                                              gauge.tier === "healthy" && "bg-emerald-600/45 dark:bg-emerald-400/45",
                                              gauge.tier === "warning" && "bg-amber-500/45",
                                              gauge.tier === "critical" && "bg-destructive/50",
                                            )}
                                          />
                                        )}
                                      </>
                                    )}
                                  </div>

                                  {(fora > 0 || (p.saldos?.length ?? 0) > 1 || p.isStockable) && (
                                    <span
                                      className={cn(
                                        "max-w-full truncate text-[9px] leading-none whitespace-nowrap",
                                        fora > 0 ? "text-sky-700 dark:text-sky-300 font-semibold" : "text-muted-foreground/80",
                                      )}
                                      title={fora > 0 ? `Semana inteira: ${fmtQty(totalSemana)} ${p.unit} (${fmtQty(totalSel)} nesta grade + ${fmtQty(fora)} em outras escolas)` : undefined}
                                    >
                                      {fora > 0
                                        ? `Semana ${fmtQty(totalSemana)} · +${fmtQty(fora)} fora`
                                        : p.isStockable
                                          ? "Estoque CD"
                                          : `${p.saldos!.length} forn. · soma`}
                                    </span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    ))}
                    {visibleProducts.length === 0 && (
                      <tr>
                        <td colSpan={selSchools.length + 3} className="p-10 text-center text-sm text-muted-foreground">
                          {onlyFilled
                            ? "Nenhum item preenchido para as escolas selecionadas."
                            : "Nenhum produto encontrado com esses filtros."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Barra inferior de telemetria + alertas de saldo em 2 escopos */}
              <div
                id="above-bar"
                className={cn(
                  "shrink-0 px-4 py-2.5 border-t border-border text-xs transition-colors",
                  balanceWarn.grade.length > 0
                    ? "bg-destructive/[0.08]"
                    : balanceWarn.fora.length > 0
                      ? "bg-amber-500/[0.08]"
                      : "bg-muted/35",
                )}
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  {balanceWarn.grade.length > 0 && (() => {
                    const g = balanceWarn.grade;
                    return (
                      <button
                        type="button"
                        className="flex items-center gap-2 text-destructive font-semibold text-left"
                        title="Abrir lista completa — cada item leva à linha dele na grade"
                        onClick={() => {
                          const willOpen = warnOpen !== "grade";
                          setWarnOpen(willOpen ? "grade" : null);
                          if (willOpen) requestAnimationFrame(() => requestAnimationFrame(() => scrollRow(g[0].id)));
                        }}
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        {g.length} {g.length === 1 ? "item acima do saldo na grade" : "itens acima do saldo na grade"}:
                        <span className="font-normal truncate max-w-[26rem] underline decoration-dotted underline-offset-2">
                          {g.slice(0, 3).map((a) => a.name).join("; ")}
                          {g.length > 3 && ` +${g.length - 3}`}
                        </span>
                        {warnOpen === "grade" ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })()}

                  {balanceWarn.fora.length > 0 && (() => {
                    const f = balanceWarn.fora;
                    return (
                      <button
                        type="button"
                        className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-semibold text-left"
                        title="Excedente da semana causado por escolas fora desta grade"
                        onClick={() => setWarnOpen((o) => (o === "fora" ? null : "fora"))}
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        {f.length} {f.length === 1 ? "item acima do saldo" : "itens acima do saldo"} fora da grade
                        {warnOpen === "fora" ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })()}

                  {balanceWarn.grade.length === 0 && balanceWarn.fora.length === 0 && (
                    <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                      <Package className="w-3.5 h-3.5" /> Tudo dentro do saldo
                    </span>
                  )}

                  {/* Telemetria ao vivo da grade + atalhos de teclado */}
                  <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground font-mono tabular-nums">
                    {/* v0.6.15 — selo da grade ao vivo */}
                    <span
                      className={cn(
                        "flex items-center gap-1.5 font-sans text-[11px]",
                        aoVivo.erro ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400",
                      )}
                      title={aoVivo.erro
                        ? "O servidor não respondeu na última tentativa. A grade continua tentando sozinha; o que você digita continua sendo gravado."
                        : "A grade acompanha sozinha os lançamentos das outras pessoas nesta semana — não precisa atualizar a página."}
                    >
                      <span className={cn("w-1.5 h-1.5 rounded-full", aoVivo.erro ? "bg-amber-500" : "bg-emerald-600 dark:bg-emerald-400 animate-pulse")} />
                      {aoVivo.erro
                        ? "Sem conexão — tentando de novo"
                        : aoVivo.minuto === 0
                          ? "Ao vivo"
                          : `Ao vivo · ${new Date(aoVivo.minuto * 60000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      <strong className="text-foreground">{gradeSummary.filledCells}</strong> células
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Est. <strong className="text-foreground">{fmtMoney(gradeSummary.estimatedValue)}</strong>
                    </span>
                    <span className="hidden xl:inline-flex items-center gap-1 font-sans text-[11px] pl-2 border-l border-border">
                      <Keyboard className="w-3.5 h-3.5" /> Enter/↓ desce · Tab/→ escola
                    </span>
                  </div>
                </div>

                {/* Detalhe: itens acima do saldo na grade */}
                <AnimatePresence initial={false}>
                  {warnOpen === "grade" && balanceWarn.grade.length > 0 && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="overflow-hidden"
                    >
                      <div className="mt-2.5 pt-2 border-t border-destructive/20 flex flex-wrap gap-1.5">
                        {balanceWarn.grade.map((d) => (
                          <button
                            type="button"
                            key={d.id}
                            onClick={() => scrollRow(d.id)}
                            title={`Ver ${d.name} na grade`}
                            className="h-7 px-2.5 rounded-lg border border-destructive/30 bg-destructive/10 hover:bg-destructive/20 flex items-center gap-1.5 text-xs transition-colors"
                          >
                            <span className="font-medium">{d.name}</span>
                            <span className="font-mono tabular-nums text-destructive font-semibold">
                              {fmtQty(d.total)}/{fmtQty(d.balance)} {d.unit}
                            </span>
                          </button>
                        ))}
                      </div>
                    </motion.div>
                  )}

                  {warnOpen === "fora" && balanceWarn.fora.length > 0 && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="overflow-hidden"
                    >
                      <div className="mt-2.5 pt-2 border-t border-amber-500/25 max-h-36 overflow-y-auto thin-scroll pr-1 space-y-1.5">
                        <div className="text-[11px] text-muted-foreground">
                          Soma de todas as escolas da semana — clique numa escola para colocá-la na grade.
                        </div>
                        {balanceWarn.fora.map((d) => (
                          <div key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="text-xs font-semibold">{d.name}</span>
                            <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
                              semana {fmtQty(d.total)}/{fmtQty(d.balance)} {d.unit}
                            </span>
                            <span className="flex flex-wrap gap-1">
                              {d.schools.map((c) => {
                                const ph = phaseOf(c.phase);
                                return c.inGrade ? (
                                  <span
                                    key={c.id}
                                    className={cn("h-6 pl-2 pr-1.5 rounded-lg border flex items-center gap-1 text-[11px] opacity-60", ph.chip)}
                                  >
                                    <Check className="w-3 h-3" />
                                    {shortName(c.name)}
                                    <span className="font-mono tabular-nums font-semibold">{fmtQty(c.qty)}</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    key={c.id}
                                    onClick={() => toggleSchool(c.id)}
                                    className={cn(
                                      "h-6 pl-1.5 pr-1.5 rounded-lg border flex items-center gap-1 text-[11px] font-medium transition-all hover:brightness-95",
                                      ph.chip,
                                    )}
                                  >
                                    <Plus className="w-3 h-3" />
                                    {shortName(c.name)}
                                    <span className="font-mono tabular-nums opacity-80">{fmtQty(c.qty)}</span>
                                  </button>
                                );
                              })}
                            </span>
                          </div>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          )}
        </div>
      ) : (
        <ConferenceTab data={data} isAberta={isAberta} onRelaunch={openBlind} search={search} />
      )}

      {/* Fechamento da semana */}
      <CloseWeekDialog
        weekId={activeWeekId}
        label={data.week.label}
        open={closeOpen}
        onOpenChange={setCloseOpen}
        onGoConference={(schoolId) => {
          setCloseOpen(false);
          if (schoolId) {
            const sc = data.schools.find((s) => s.id === schoolId);
            if (sc) {
              openBlind(sc);
              return;
            }
          }
          setModeTab("conferencia");
        }}
        onClosed={() => {
          bumpWeeks();
          setData((d) => (d ? { ...d, week: { ...d.week, status: "FECHADA" } } : d));
          setReloadKey((k) => k + 1);
        }}
      />

      {/* Convite pós-lançamento */}
      <AlertDialog open={!!promptSchool} onOpenChange={(o) => { if (!o) { setPromptSchool(null); refocusGrid(); } }}>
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
            <AlertDialogCancel onClick={() => { setPromptSchool(null); refocusGrid(); }}>Mais tarde</AlertDialogCancel>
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

      {/* Relançamento (2ª digitação cega) */}
      <BlindCheckDialog
        weekId={activeWeekId}
        school={blindSchool}
        products={data.products.map((p) => ({ id: p.id, name: p.name, unit: p.unit, category: p.category, licitName: p.licitName }))}
        initial={blindSchool ? (data.cells2[blindSchool.id] ?? {}) : {}}
        open={blindOpen}
        onOpenChange={(o) => { setBlindOpen(o); if (!o) refocusGrid(); }}
        onDone={() => setReloadKey((k) => k + 1)}
      />

      {/* Pedidos extras (mesmos componentes compartilhados com Impressos) */}
      <ExtraOrderDialog
        open={extraSupplierOpen}
        onOpenChange={setExtraSupplierOpen}
        weekId={activeWeekId}
        mode="fornecedor"
      />
      <ExtraStockDialog
        open={extraStockOpen}
        onOpenChange={setExtraStockOpen}
        weekId={activeWeekId}
        schools={data.schools}
        stockProducts={data.products.filter((p) => p.isStockable)}
      />
    </div>
  );
}

// ─── CONFERÊNCIA (TODAS AS ESCOLAS) ─────────────────────────────────────────
function ConferenceTab({
  data, isAberta, onRelaunch, search,
}: {
  data: MatrixData; isAberta: boolean; onRelaunch: (s: SchoolCol) => void; search: string;
}) {
  const [hoverCol, setHoverCol] = useState<string | null>(null);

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

  const pendentes = useMemo(() => confSchools.filter((s) => {
    const chk = bySchool.get(s.id) ?? { itens: 0, conferidos: 0, divergentes: 0 };
    const st = checkStateOf(chk.itens, chk.conferidos, chk.divergentes);
    return st === "rascunho" || st === "conferindo" || st === "divergente";
  }), [confSchools, bySchool]);

  const term = normalizeSearch(search.trim());
  const productsShown = useMemo(() => (
    data.products.filter((p) =>
      Object.values(data.cells).some((row) => (row[p.id] ?? 0) > 0) &&
      (!term || normalizeSearch(p.name).includes(term)),
    )
  ), [data, term]);

  const priceOf = useMemo(() => new Map(data.products.map((p) => [p.id, p.price])), [data.products]);
  const schoolValue = (sid: string) =>
    Object.entries(data.cells[sid] ?? {}).reduce((sum, [pid, q]) => sum + q * (priceOf.get(pid) ?? 0), 0);
  const totalValue = confSchools.reduce((s, sc) => s + schoolValue(sc.id), 0);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Faixa de KPIs animados */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 shrink-0">
        <div className="surface-panel rounded-xl px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-muted-foreground">Escolas lançadas</div>
          <div className="font-mono font-bold text-lg tabular-nums mt-0.5">
            <AnimatedNumber value={stats.escolasCom} />
            <span className="text-xs font-normal text-muted-foreground"> / {stats.escolasTotal}</span>
          </div>
        </div>
        <div className="surface-panel rounded-xl px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-muted-foreground">Linhas digitadas</div>
          <div className="font-mono font-bold text-lg tabular-nums mt-0.5">
            <AnimatedNumber value={stats.itens} />
          </div>
        </div>
        <div className={cn(
          "surface-panel rounded-xl px-3.5 py-2.5",
          stats.escolasConferidas === stats.escolasCom && stats.escolasCom > 0 && "border-emerald-600/35 bg-emerald-600/[0.05]",
        )}>
          <div className="text-[11px] font-medium text-muted-foreground flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Conferidas
          </div>
          <div className={cn(
            "font-mono font-bold text-lg tabular-nums mt-0.5",
            stats.escolasConferidas === stats.escolasCom && stats.escolasCom > 0 && "text-emerald-700 dark:text-emerald-400",
          )}>
            <AnimatedNumber value={stats.escolasConferidas} />
            <span className="text-xs font-normal text-muted-foreground"> / {stats.escolasCom}</span>
          </div>
        </div>
        <div className={cn(
          "surface-panel rounded-xl px-3.5 py-2.5",
          stats.divergentes > 0 && "border-destructive/40 bg-destructive/[0.05]",
        )}>
          <div className="text-[11px] font-medium text-muted-foreground">Divergências</div>
          <div className={cn(
            "font-mono font-bold text-lg tabular-nums mt-0.5",
            stats.divergentes > 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400",
          )}>
            <AnimatedNumber value={stats.divergentes} />
          </div>
        </div>
        <div className="surface-panel rounded-xl px-3.5 py-2.5 col-span-2 sm:col-span-1">
          <div className="text-[11px] font-medium text-muted-foreground">R$ estimado</div>
          <div className="font-mono font-bold text-lg tabular-nums text-primary mt-0.5 truncate">
            {totalValue > 0 ? <AnimatedNumber value={totalValue} format={(n) => fmtMoney(Math.round(n * 100) / 100)} /> : "—"}
          </div>
        </div>
      </div>

      {/* Fila direta para conferência */}
      {pendentes.length > 0 && (
        <div className="surface-panel rounded-xl px-3.5 py-2.5 flex flex-wrap items-center gap-2 shrink-0 border-amber-500/30 bg-amber-500/[0.04]">
          <span className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5 mr-1">
            <Eye className="w-3.5 h-3.5" /> Aguardando conferência:
          </span>
          {pendentes.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => isAberta && onRelaunch(s)}
              disabled={!isAberta}
              className={cn(
                "group inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-xs font-semibold transition-all",
                "border-amber-500/40 bg-card text-amber-800 dark:text-amber-300 hover:border-amber-500 hover:-translate-y-0.5 shadow-xs",
                !isAberta && "opacity-60 cursor-not-allowed hover:translate-y-0",
              )}
              title={isAberta ? `${s.name} — abrir 2ª conferência` : "Semana fechada"}
            >
              <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", phaseOf(s.phase).dot)} />
              <span className="max-w-[11rem] truncate">{shortName(s.name)}</span>
              <RefreshCw className="w-3 h-3 opacity-60 group-hover:opacity-100 transition-opacity" />
            </button>
          ))}
        </div>
      )}

      {/* Matriz consolidada */}
      <div className="surface-panel rounded-2xl overflow-hidden flex-1 min-h-0 flex flex-col">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2 border-b border-border/80 text-[11px] text-muted-foreground shrink-0 bg-muted/25">
          {confGroups.map(([k, list]) => (
            <span key={k} className="flex items-center gap-1.5">
              <span className={cn("w-2 h-2 rounded-full", PHASES[k].dot)} />
              <span className={cn("font-semibold", PHASES[k].text)}>{PHASES[k].label}</span>
              <span className="font-mono">{list.length}</span>
            </span>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-auto thin-scroll">
          <table className="text-sm tabular-nums border-separate border-spacing-0 w-max">
            <thead className="sticky top-0 z-30">
              <tr className="bg-muted">
                <th rowSpan={2} className="text-left font-semibold px-3.5 py-2 border-r border-b border-border sticky left-0 bg-muted z-40 w-[220px] min-w-[180px] max-w-[260px] text-xs uppercase tracking-wider text-muted-foreground">
                  Produto
                </th>
                {confGroups.map(([k, list]) => (
                  <th key={k} colSpan={list.length} className={cn("px-1 py-1 border-r border-b border-border bg-muted", PHASES[k].soft)}>
                    <span className={cn("flex items-center justify-center gap-1 text-[10px] font-bold uppercase tracking-wide", PHASES[k].text)}>
                      <span className={cn("w-1.5 h-1.5 rounded-full", PHASES[k].dot)} />
                      {PHASES[k].label.replace(" (padaria)", "")}
                    </span>
                  </th>
                ))}
                <th rowSpan={2} className="relative px-3 py-2 text-right font-bold bg-muted border-b border-l border-border sticky right-[87px] z-30 w-[105px] min-w-[105px] whitespace-nowrap">
                  <span className="absolute inset-0 bg-primary/10" />
                  <span className="relative text-[11px] tracking-wider text-primary">TOTAL</span>
                </th>
                <th rowSpan={2} className="px-2 py-2 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground bg-muted border-b border-l border-border sticky right-0 z-40 w-[88px] min-w-[88px] whitespace-nowrap">
                  Saldo
                </th>
              </tr>
              <tr className="bg-muted">
                {confSchools.map((s) => {
                  const chk = bySchool.get(s.id) ?? { itens: 0, conferidos: 0, divergentes: 0 };
                  const state = checkStateOf(chk.itens, chk.conferidos, chk.divergentes);
                  const active = hoverCol === s.id;
                  const pendente = state === "rascunho" || state === "conferindo" || state === "divergente";
                  const label = state === "conferida" ? "conferida — 1ª e 2ª digitação batem"
                    : state === "divergente" ? "divergência aberta — relance para resolver"
                      : state === "vazia" ? "sem lançamento"
                        : "lançada, sem conferência";
                  return (
                    <th
                      key={s.id}
                      onMouseEnter={() => setHoverCol(s.id)}
                      onMouseLeave={() => setHoverCol((c) => (c === s.id ? null : c))}
                      className={cn(
                        "relative px-1.5 py-1.5 border-r border-b border-border bg-muted text-xs whitespace-nowrap transition-colors",
                        pendente && isAberta && "bg-amber-500/[0.08] hover:bg-amber-500/[0.16]",
                        active && "bg-primary/10",
                        isAberta ? "cursor-pointer" : "cursor-default",
                      )}
                      onClick={() => isAberta && onRelaunch(s)}
                      onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && isAberta) { e.preventDefault(); onRelaunch(s); } }}
                      tabIndex={isAberta ? 0 : undefined}
                      role={isAberta ? "button" : undefined}
                      title={`${s.name} — ${label}${isAberta ? " · clique para relançar (2ª digitação)" : ""}`}
                    >
                      <div className={cn("absolute top-0 inset-x-0 h-[3px]", phaseOf(s.phase).bar)} />
                      <div className="pt-0.5 flex flex-col items-center gap-0.5 min-w-[74px]">
                        <span className="inline-block max-w-[82px] truncate align-bottom font-semibold">{shortName(s.name)}</span>
                        <span className={cn("flex items-center h-3 gap-0.5", CHECK_META[state].text)}>
                          {state === "conferida" ? <Check className="w-3 h-3" />
                            : state === "divergente" ? <AlertTriangle className="w-3 h-3" />
                              : chk.itens === 0 ? null
                                : <span className={cn("w-2 h-2 rounded-full", CHECK_META[state].dot)} />}
                          {pendente && isAberta && <RefreshCw className="w-2.5 h-2.5 opacity-60" />}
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
                const rowSolidBg = i % 2 === 1 ? "bg-muted" : "bg-card";
                return (
                  <tr key={p.id} className={cn("hover:bg-muted/35 transition-colors", i % 2 === 1 && "bg-muted/[0.15]")}>
                    <td className={cn("px-3.5 py-1.5 border-b border-r border-border/75 sticky left-0 z-10 min-w-[170px]", rowSolidBg)}>
                      <div
                        className="text-xs font-semibold truncate"
                        title={p.licitName && p.licitName !== p.name ? `${p.name}\nLicitação: ${p.licitName}` : p.name}
                      >
                        {p.name}
                      </div>
                      <div className="text-[10px] text-muted-foreground">{p.unit} · {p.category}</div>
                    </td>
                    {confSchools.map((sc) => {
                      const v = data.cells[sc.id]?.[p.id] ?? 0;
                      const q2 = data.cells2[sc.id]?.[p.id];
                      const div = q2 !== undefined && Math.abs(q2 - v) >= 0.001;
                      const ok = q2 !== undefined && !div;
                      return (
                        <td
                          key={sc.id}
                          onMouseEnter={() => setHoverCol(sc.id)}
                          onMouseLeave={() => setHoverCol((c) => (c === sc.id ? null : c))}
                          className={cn(
                            "px-2 py-1.5 border-b border-r border-border/50 text-right font-mono text-xs transition-colors",
                            v > 0 ? "text-foreground font-medium" : "text-muted-foreground/35",
                            hoverCol === sc.id && "bg-primary/[0.07]",
                            div && "bg-amber-500/15 font-bold text-amber-800 dark:text-amber-300",
                          )}
                          title={div ? `1ª: ${fmtQty(v)} · 2ª: ${fmtQty(q2 ?? 0)} — relance a escola para resolver` : ok ? "Conferido ✓" : undefined}
                        >
                          {v > 0 ? fmtQty(v) : "·"}
                        </td>
                      );
                    })}
                    <td className={cn(
                      "relative px-3 py-1.5 text-right font-mono font-bold border-b border-l border-border sticky right-[87px] z-10 w-[105px] min-w-[105px]",
                      rowSolidBg,
                      over && "text-destructive",
                    )}>
                      <span className="pointer-events-none absolute inset-0 bg-primary/[0.06]" />
                      <span className="relative">{fmtQty(total)}</span>
                    </td>
                    <td className={cn(
                      "px-2 py-1.5 text-right font-mono text-xs border-b border-l border-border sticky right-0 z-20 w-[88px] min-w-[88px]",
                      rowSolidBg,
                      over ? "text-destructive font-bold" : "text-muted-foreground",
                    )}>
                      <div className="flex flex-col items-end leading-tight" title={saldoTitle(p)}>
                        <span className="whitespace-nowrap">{fmtQty(p.balance)}</span>
                        {(p.saldos?.length ?? 0) > 1 && (
                          <span className="text-[9px] font-sans font-semibold text-primary/80 whitespace-nowrap">
                            {p.saldos!.length} forn.
                          </span>
                        )}
                        {p.isStockable && <span className="text-[9px] font-sans text-muted-foreground/70">CD</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {productsShown.length === 0 && (
                <tr>
                  <td colSpan={confSchools.length + 3} className="p-10 text-center text-sm text-muted-foreground">
                    {term ? "Nenhum item encontrado com essa busca." : "Nenhum lançamento nesta semana ainda."}
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="sticky bottom-0 z-30 bg-muted">
              <tr className="bg-muted">
                <td className="px-3.5 py-2 font-bold text-xs sticky left-0 bg-muted z-40 border-t border-r border-border">R$ estimado</td>
                {confSchools.map((sc) => (
                  <td key={sc.id} className={cn("px-2 py-2 text-right font-mono text-[11px] text-muted-foreground bg-muted border-t border-r border-border/50", hoverCol === sc.id && "bg-accent")}>
                    {schoolValue(sc.id) > 0 ? fmtMoney(schoolValue(sc.id)) : "—"}
                  </td>
                ))}
                <td className="px-3 py-2 text-right font-mono text-xs font-bold text-primary border-t border-l border-border bg-muted sticky right-0 z-40 w-[193px] min-w-[193px]" colSpan={2}>
                  {totalValue > 0 ? fmtMoney(totalValue) : "—"}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="px-4 py-1.5 border-t border-border/80 text-[11px] text-muted-foreground shrink-0 bg-muted/20">
          ✓ Conferida · ⚠ Divergência · ● A conferir
        </div>
      </div>
    </div>
  );
}

function Empty({ hint }: { hint: string }) {
  return (
    <div className="p-8 max-w-6xl mx-auto">
      <div className="rounded-2xl border border-dashed border-border/80 p-10 text-center text-muted-foreground text-sm space-y-2.5">
        <EmptyIllustration variant="clipboard" className="w-16 h-16" />
        <div>{hint}</div>
      </div>
    </div>
  );
}
