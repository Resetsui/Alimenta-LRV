"use client";

import { useCallback, useEffect, useMemo, useRef, useState, Fragment } from "react";
import { api, useApp, fmtQty, fmtMoney, parseQty } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { isGestor } from "@/lib/roles";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogCancel, AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { CloseWeekDialog } from "@/components/close-week-dialog";
import { ExtraOrderDialog, type ExtraOrderMode } from "@/components/extra-order-dialog";
import { PageHeader } from "@/components/page-header";
import { CatChip } from "@/lib/cat-tone";
import { BlindCheckDialog } from "@/components/blind-check-dialog";
import { PHASES, PHASE_ORDER, phaseOf, checkStateOf, CHECK_META } from "@/lib/phases";
import {
  LoaderCircle, Star, AlertTriangle, Search, Package, Lock, PencilLine,
  Check, ChevronDown, ChevronUp, School, Split, ShieldCheck, RefreshCw, X, Plus, FilePlus2,
} from "lucide-react";

interface ProductCol {
  id: string; name: string; unit: string; category: string; origin: string;
  isStockable: boolean; approvedBrand: string | null; licitName: string | null;
  suppliers: string[]; price: number; balance: number;
  // v0.20 — composição do saldo por fornecedor (o número da coluna é a SOMA);
  // price por fornecedor: mesmo produto pode ter 2 preços licitados diferentes
  saldos?: { supplier: string; balance: number; balanceMoney: number | null; price?: number }[];
}

// tooltip da coluna saldo: composição por fornecedor (v0.20) — a soma deixa
// de ser um número opaco: "COOPERLAF: 6.250 · M.A.E: 6.250 — soma 2 forn.: 12.500"
// (v0.20.1: preço de CADA fornecedor na linha — 2 fornecedores, 2 valores)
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

// v0.20 — rótulo de preço da linha: com 2 fornecedores e preços diferentes
// mostra a FAIXA (mín–máx) em vez de um número só que fingiria ser "o" preço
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
// v0.54 — SchoolCol afinado ao que a grade lê de fato (id/name/phase): a
// matriz não envia mais os campos de cadastro (totalStudents, mealsPerDay,
// isProduction) nem o checkMeta morto.
interface SchoolCol {
  id: string; name: string; phase: string;
}
interface MatrixData {
  week: { id: string; label: string; status: string };
  products: ProductCol[];
  schools: SchoolCol[];
  cells: Record<string, Record<string, number>>;
  cells2: Record<string, Record<string, number>>;
}

const MAX_SCHOOLS = 7;
const selKey = (userId?: string) => `lrv-alimenta:schools:${userId ?? "anon"}`;

// nome curto p/ colunas estreitas: "Fund. Regular EÇA DE QUEIRÓS" → "EÇA DE QUEIRÓS"
const shortName = (n: string) =>
  n.replace(/^(fund\.?\s*regular|fund\.?\s*integral|pré[\s-]?escola|creche|cei|interior|apae)\s+/i, "").trim() || n;

interface SchoolCheckInfo {
  itens: number; conferidos: number; divergentes: number; state: ReturnType<typeof checkStateOf>;
}

// aviso de saldo da barra inferior — dois escopos (v0.5.1):
// • grade: soma das escolas selecionadas (o número da coluna TOTAL) — vermelho, leva à linha
// • fora:  semana inteira, excedente causado por escolas FORA da grade — âmbar, mostra quem
interface BalanceOver { id: string; name: string; unit: string; total: number; balance: number }
interface BalanceOverFora extends BalanceOver {
  schools: { id: string; name: string; phase: string; qty: number; inGrade: boolean }[];
}

// células do banco → estado de digitação (chave "schoolId:productId") — pura,
// no escopo do módulo: identidade estável p/ callbacks/effects que a usam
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
  const setView = useApp((s) => s.setView);
  const bumpWeeks = useApp((s) => s.bumpWeeks);

  const [data, setData] = useState<MatrixData | null>(null);
  const [mySchoolIds, setMySchoolIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [schoolSearch, setSchoolSearch] = useState("");
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [sel, setSel] = useState<string[]>([]); // escolas selecionadas (grade de lançamento)
  const [qty, setQty] = useState<Record<string, number>>({}); // "schoolId:productId" → valor
  // v0.45 — digitação bruta por célula: enquanto o campo está focado, o valor
  // é STRING (draft); parseQty só no blur. Number(x)||0 comia o separador no
  // meio ("0,5" → "5") e blur com campo vazio podia gravar 0 sem querer.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // valor "vivo" da célula: enquanto há rascunho, ELE vence — o TOTAL da linha
  // e o realce acima-do-saldo reagem à digitação como reagiam antes do draft
  const liveOf = (schoolId: string, productId: string): number => {
    const raw = drafts[`${schoolId}:${productId}`];
    return raw !== undefined ? parseQty(raw) : qty[`${schoolId}:${productId}`] ?? 0;
  };
  const [savedFlash, setSavedFlash] = useState<Record<string, boolean>>({});
  // v0.49 — auto-save falhado não é mais silencioso: guarda cada célula que
  // não gravou (chave "schoolId:productId" → valor digitado) num badge
  // persistente com retry — o rascunho local continuava na tela parecendo
  // salvo, e só um toast fugaz avisava da perda.
  const [failedSaves, setFailedSaves] = useState<Record<string, { value: number }>>({});
  const [closeOpen, setCloseOpen] = useState(false);
  // v0.42 — pedido extra direto do Lançamento (fornecedor = perecível com
  // destino CD/unidades · estocável = reposição do CD): o MESMO diálogo do
  // Impressos, componente compartilhado — o pedido sai no Impressos
  const [extraMode, setExtraMode] = useState<ExtraOrderMode | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // aviso de saldo (barra inferior): qual detalhe está aberto — "grade" | "fora" | null
  const [warnOpen, setWarnOpen] = useState<null | "grade" | "fora">(null);

  // v0.4 — crosshair, relançamento (2ª digitação) e prompt pós-lançamento
  const [focusCell, setFocusCell] = useState<{ pid: string; sid: string } | null>(null);
  const [blindSchool, setBlindSchool] = useState<SchoolCol | null>(null);
  const [blindOpen, setBlindOpen] = useState(false);
  const [promptSchool, setPromptSchool] = useState<SchoolCol | null>(null);
  // v0.43 — o convite é POR SEMANA: trocou de semana no topo, a memória zera
  // (antes o Set vivia para sempre — escola convidada numa semana nunca era
  // convidada de novo nas seguintes, sem conferência nenhuma)
  // v0.52 — e agora sobrevive a SAIR da tela: o Set vivia só no mount do
  // componente, então sair de Lançamento e voltar zerava a memória e o
  // popup voltava a listar TODAS as pendentes — inclusive escolas que o
  // usuário já tinha dispensado e nunca tocou. A memória agora é
  // sessionStorage (por semana): dura a sessão da aba, morre ao fechar —
  // no dia seguinte o lembrete volta, que é o combinado.
  const promptedRef = useRef<Set<string>>(new Set());
  const promptedKey = (w: string) => `lrv-prompted:${w}`;
  const promptedLoad = (w: string): Set<string> => {
    try {
      const raw = sessionStorage.getItem(promptedKey(w));
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch { return new Set(); }
  };
  const promptedSave = (w: string) => {
    try { sessionStorage.setItem(promptedKey(w), JSON.stringify([...promptedRef.current])); } catch { /* modo privado cheio — segue só em memória */ }
  };
  useEffect(() => {
    promptedRef.current = activeWeekId ? promptedLoad(activeWeekId) : new Set<string>();
  }, [activeWeekId]);
  const promptTimer = useRef<number | null>(null);
  const blindOpenRef = useRef(false);
  const dataRef = useRef<MatrixData | null>(null);
  const selRef = useRef<string[]>([]);
  const initedWeekRef = useRef<string | null>(null);
  // v0.45 — seq-guard da carga da matriz (mesmo padrão do Impressos v0.43):
  // trocar de semana com a resposta antiga em voo não sobrepõe mais a matriz
  // da semana errada (dava para digitar sobre números da semana A com a B aberta)
  const loadSeqRef = useRef(0);
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  // v0.40 — fluxo contínuo de digitação: o convite de relançamento e o diálogo
  // cego roubavam o foco da grade; ao fechar ("Mais tarde", Esc, concluir), o
  // cursor caía no body e o usuário tinha que clicar na célula de novo para
  // continuar. Guardamos a última célula digitada e devolvemos o foco a ela —
  // setas/Enter voltam a navegar na hora.
  const lastCellRef = useRef<string | null>(null);
  const refocusGrid = useCallback(() => {
    const k = lastCellRef.current;
    if (k) window.setTimeout(() => { inputRefs.current.get(k)?.focus(); }, 80);
  }, []);

  // espelhos "valor mais recente" para uso em timers/efeitos assíncronos
  useEffect(() => { selRef.current = sel; }, [sel]);
  useEffect(() => { blindOpenRef.current = blindOpen; }, [blindOpen]);
  useEffect(() => { dataRef.current = data; }, [data]);

  // v0.6.3 — MULTIUSUÁRIO: o que uma pessoa lança aparece para a outra sem
  // sair e entrar da página. Refresh silencioso da matriz a cada 15s (+ na
  // hora em que a janela/aba volta ao foco), com guardas para NUNCA
  // atrapalhar quem está lançando:
  // • não roda com a aba oculta, campo de quantidade focado ou diálogo aberto
  // • rascunhos locais (qty ≠ célula salva) vencem o servidor no merge —
  //   nada digitado é sobrescrito
  // • não toca seleção de escolas, busca, scroll nem foco — só os dados
  //   (balões, badges de conferência, TOTAL/saldo e aba Conferência)
  const promptSchoolRef = useRef(false);
  const closeOpenRef = useRef(false);
  const activeWeekIdRef = useRef(activeWeekId);
  const fetchingRef = useRef(false);
  const savingRef = useRef(0);
  useEffect(() => { promptSchoolRef.current = promptSchool !== null; }, [promptSchool]);
  useEffect(() => { closeOpenRef.current = closeOpen; }, [closeOpen]);
  useEffect(() => { activeWeekIdRef.current = activeWeekId; }, [activeWeekId]);

  // v0.53 — M7: a célula em DIGITAÇÃO era perdida ao trocar de view — o
  // auto-save acontece no onBlur, e remover um input focado (desmonte da
  // view) não dispara o blur do React de forma confiável. No unmount, todo
  // draft restante com valor > 0 e DIFERENTE do já salvo é reenviado com
  // keepalive (o fetch sobrevive à navegação interna; sem await — a view
  // já foi). O merge de 15s/abertura traz o resultado quando voltar.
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
      }).catch(() => { /* best-effort: o badge de failedSaves cobre erros visíveis */ });
    }
  }, []);

  const silentRefresh = useCallback(async () => {
    const weekId = activeWeekIdRef.current;
    if (!weekId || !dataRef.current) return;
    if (fetchingRef.current || savingRef.current > 0) return;
    // não atrapalhar: aba oculta, alguém digitando quantidade ou diálogo aberto
    if (document.visibilityState !== "visible") return;
    const ae = document.activeElement as HTMLElement | null;
    if (ae?.classList.contains("qty-input")) return;
    if (blindOpenRef.current || promptSchoolRef.current || closeOpenRef.current) return;
    fetchingRef.current = true;
    try {
      const r = await api<MatrixData>(`/api/entries?weekId=${weekId}&matrix=1`);
      // trocou de semana, começou a digitar/salvar durante o fetch → descarta
      if (activeWeekIdRef.current !== weekId || savingRef.current > 0) return;
      const old = dataRef.current;
      if (!old) return;
      setData(r);
      // grade: células já salvas acompanham o servidor; rascunho não-salvo vence
      setQty((q) => {
        const dirty = new Set<string>();
        for (const [k, v] of Object.entries(q)) {
          const [sid, pid] = k.split(":");
          if (v !== (old.cells[sid]?.[pid] ?? 0)) dirty.add(k);
        }
        const next = buildQty(r, selRef.current);
        for (const k of dirty) next[k] = q[k];
        return next;
      });
    } catch { /* silencioso: rede oscilou, o próximo tick tenta de novo */ }
    finally { fetchingRef.current = false; }
  }, []);

  // tick a cada 15s + imediato ao trazer a janela/aba de volta
  useEffect(() => {
    if (!activeWeekId) return;
    const t = window.setInterval(() => { void silentRefresh(); }, 15000);
    const onWake = () => { if (document.visibilityState === "visible") void silentRefresh(); };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
    };
  }, [activeWeekId, silentRefresh]);

  // dados + atribuição + preferência salva de escolas
  useEffect(() => {
    const seq = ++loadSeqRef.current;
    (async () => {
      if (!activeWeekId) return;
      try {
        const r = await api<MatrixData>(`/api/entries?weekId=${activeWeekId}&matrix=1`);
        const a = await api<{ assignments: { userId: string; schoolId: string }[] }>("/api/assignments");
        // v0.45 — resposta velha não sobrepõe a semana nova (seq-guard)
        if (seq !== loadSeqRef.current) return;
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
        setDrafts({}); // rascunhos eram da semana anterior — nenhum sobrevive
        setFailedSaves({}); // v0.49 — idem: falhas de auto-save não atravessam semana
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
    const key = `${schoolId}:${productId}`;
    const prev = cellOf(schoolId, productId);
    if (value === prev) { setFailedSaves((f) => { if (!(key in f)) return f; const rest = { ...f }; delete rest[key]; return rest; }); return; }
    savingRef.current++;
    try {
      await api("/api/entries", {
        method: "POST",
        body: JSON.stringify({ weekId: activeWeekId, schoolId, productId, quantity: value }),
      });
      // v0.45 — o POST grava na semana capturada aqui: se o usuário trocou de
      // semana enquanto ele voava, o merge NÃO pode tocar a matriz da semana
      // nova (criava célula fantasma e mudava o estado de conferência dela)
      if (activeWeekIdRef.current === activeWeekId) {
        // v0.45 — o qty também acompanha: com o draft vivendo como string até o
        // blur, sem este update a célula mostraria o valor VELHO até o refresh
        // de 15s (o setQty per-keystroke que existia antes morou no onChange)
        setQty((q) => ({ ...q, [`${schoolId}:${productId}`]: value }));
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
        setSavedFlash((f) => ({ ...f, [key]: true }));
        setFailedSaves((f) => { if (!(key in f)) return f; const rest = { ...f }; delete rest[key]; return rest; });
        setTimeout(() => setSavedFlash((f) => ({ ...f, [key]: false })), 900);
      }
    } catch (e) {
      // v0.49 — além do toast, a falha fica VISÍVEL no badge até resolver
      setFailedSaves((f) => ({ ...f, [key]: { value } }));
      toast.error((e as Error).message);
    } finally {
      savingRef.current--;
    }
  }, [activeWeekId, data]);

  // v0.49 — reenvia todas as células que falharam (botão do badge). O valor
  // reenviado é o que o usuário DIGITOU (não o do servidor).
  const retryFailedSaves = async () => {
    const pending = Object.entries(failedSaves);
    for (const [key, { value }] of pending) {
      const [schoolId, productId] = key.split(":");
      await saveItem(schoolId, productId, value);
    }
  };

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
  // v0.52 — o convite passa a mirar SÓ a escola que o usuário acabou de
  // editar (a que estava em foco antes de trocar): a versão anterior varria
  // TODAS as colunas da grade e convidava a 1ª pendente que encontrasse —
  // escola que ninguém tocou nesse turno recebia popup "relançar?" do nada.
  // O estado pendente de todas continua VISÍVEL na coluna (badge), como sempre.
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

  // ...e ao sair da grade (blur), a última escola editada também pode ser relançada
  // v0.45 — recebe o valor que ACABOU de ser salvo: com o rascunho virando
  // string até o blur, o qty ainda não o tem quando o POST está em voo
  const onCellBlur = (schoolId: string, justSaved = 0) => {
    if (!data || !isAberta || blindOpenRef.current) return;
    const st = checkInfo(schoolId);
    const temDigitadoLocal = justSaved > 0
      || Object.entries(qty).some(([k, v]) => k.startsWith(`${schoolId}:`) && v > 0);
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

  // levar a linha do produto para o centro do sheet
  const scrollRow = (pid: string) =>
    document.getElementById(`row-${pid}`)?.scrollIntoView({ behavior: "smooth", block: "center" });

  // aviso de saldo da barra inferior, em DOIS escopos (v0.5.1) — antes somava a
  // semana inteira e o aviso acendia (e direcionava p/ uma linha não-vermelha)
  // mesmo quando o excedente vinha de escola fora da grade:
  // • grade — só as escolas selecionadas, ao vivo (qty), = coluna TOTAL: clicável
  // • fora  — semana inteira (todas as escolas) MENOS o que já está na grade:
  //   mostra as escolas que contribuíram; chip traz a escola para a grade
  const balanceWarn = useMemo(() => {
    if (!data) return { grade: [] as BalanceOver[], fora: [] as BalanceOverFora[] };
    const inGrade = new Set(selSchools.map((s) => s.id));
    const grade = data.products
      .map((p) => ({
        id: p.id, name: p.name, unit: p.unit,
        total: selSchools.reduce((s, sc) => s + (qty[`${sc.id}:${p.id}`] ?? 0), 0),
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
          // escolas na grade: valor ao vivo (qty); fora da grade: o que está salvo
          const v = inGrade.has(sc.id) ? (qty[`${sc.id}:${p.id}`] ?? 0) : (data.cells[sc.id]?.[p.id] ?? 0);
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
  }, [data, qty, selSchools]);

  if (!activeWeekId) {
    return <Empty hint="Escolha uma semana no topo para lançar pedidos." />;
  }
  if (!data) {
    // v0.30 — skeleton em forma de página no lugar do spinner
    return (
      <div className="p-4 sm:p-6 space-y-4">
        <div className="h-8 w-56 rounded-md bg-accent animate-pulse" />
        <div className="grid gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-20 rounded-xl bg-accent animate-pulse" />)}
        </div>
        <div className="h-80 rounded-xl bg-accent animate-pulse" />
      </div>
    );
  }

  // v0.56 — Adm E Nutrição fecham a semana, vão à distribuição e lançam extras
  // (a nutricionista passou a ter o dia a dia completo do Adm; só usuários
  // continuam restritos a ele — o nome da variável ficou pelo histórico)
  const isAdmin = isGestor(me);

  return (
    <div className="h-full flex flex-col p-4 sm:p-6 max-w-[1600px] mx-auto gap-3 sm:gap-4">
      <div className="flex flex-wrap items-end gap-3 shrink-0">
        <PageHeader icon={PencilLine} title="Lançamento" desc={
          <>
            {data.week.label} · {isAberta ? "aberta" : data.week.status === "FECHADA" ? "fechada" : "enviada"}
            {!isAberta && " — grade em modo leitura"}
            {!isAberta && (isAdmin
              ? " · para corrigir, reabra em Cadastros › Calendário"
              : " · peça ao Adm ou à Nutrição para reabrir")}
          </>
        } className="flex-1 min-w-[220px]" />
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
        {/* v0.52 — pedido extra só com a semana FECHADA (ou já ENVIADA):
            com a semana aberta o pedido entra pela PRÓPRIA grade — o extra
            existe para o que a grade não alcança depois do fechamento.
            A API re-confere o status (esconder botão não é controle). */}
        {!isAberta && isAdmin && (
          <>
            <Button variant="outline" onClick={() => setExtraMode("fornecedor")}>
              <FilePlus2 className="w-4 h-4" /> Extra fornecedor
            </Button>
            <Button variant="outline" onClick={() => setExtraMode("estocavel")}>
              <Package className="w-4 h-4" /> Extra estocável
            </Button>
          </>
        )}
      </div>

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
          {/* seletor de escolas — UMA linha quando recolhido (chips da grade inline);
              expandido vira uma lista com scroll próprio (tipo dropdown) */}
          <Card className="shrink-0">
            <CardContent className="px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <School className="w-4 h-4 text-muted-foreground shrink-0" />
                <span className="text-sm font-semibold whitespace-nowrap">Escolas na grade</span>
                <Badge variant="secondary" className={cn(sel.length > 0 && "bg-primary/15 text-primary")}>
                  {sel.length}/{MAX_SCHOOLS}
                </Badge>
                {/* recolhido: escolas atuais da grade na MESMA linha (clique remove) */}
                {!selectorOpen && selSchools.map((s) => {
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
                <div className="relative ml-auto">
                  <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={schoolSearch} onChange={(e) => setSchoolSearch(e.target.value)}
                    placeholder="Buscar escola…" className="pl-8 h-8 w-36 sm:w-52"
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

              {selectorOpen && (
                <div className="mt-2 space-y-2 max-h-56 overflow-y-auto thin-scroll pr-0.5">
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
            </CardContent>
          </Card>

          {selSchools.length === 0 ? (
            <Card className="shrink-0"><CardContent className="p-8 text-center text-sm text-muted-foreground">
              Selecione ao menos uma escola acima para começar a lançar.
            </CardContent></Card>
          ) : (
            <Card className="flex-1 min-h-0 flex flex-col">
              <CardContent className="p-0 flex-1 min-h-0 flex flex-col">
                {/* v0.49 — falha de auto-save visível até resolver */}
                {Object.keys(failedSaves).length > 0 && (
                  <div className="flex items-center gap-2 px-3 py-2 border-b bg-amber-500/10 text-sm">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="flex-1 text-amber-700 dark:text-amber-400">
                      {Object.keys(failedSaves).length} célula{Object.keys(failedSaves).length > 1 ? "s" : ""} NÃO salva{Object.keys(failedSaves).length > 1 ? "s" : ""} — o que você digitou pode se perder ao recarregar.
                    </span>
                    <Button size="sm" variant="outline" onClick={() => void retryFailedSaves()}>Tentar de novo</Button>
                  </div>
                )}
                <div className="flex-1 min-h-0 overflow-auto thin-scroll">
                  <table
                    className="text-sm tabular-nums"
                    style={{ minWidth: 250 + selSchools.length * 110 + 210 }}
                  >
                    <thead className="sticky top-0 z-20">
                      <tr className="bg-muted">
                        <th className="text-left font-semibold px-3 py-1 border-r border-b sticky left-0 bg-muted z-30 min-w-[230px]">
                          <div className="h-5 flex items-center">Produto</div>
                        </th>
                        {selSchools.map((s) => {
                          const ph = phaseOf(s.phase);
                          const chk = checkInfo(s.id);
                          const activeCol = focusCell?.sid === s.id;
                          // binário, sem contagem: ✓ conferida (1ª = 2ª) · ⚠ divergência ·
                          // ● lançada sem conferência · nada = sem lançamento.
                          // Clique na coluna = relançar (2ª digitação cega).
                          const label = chk.state === "conferida"
                            ? "conferida — 1ª e 2ª digitação batem"
                            : chk.state === "divergente"
                              ? "divergência aberta — relance para resolver"
                              : chk.state === "vazia"
                                ? "sem lançamento"
                                : isAberta ? "lançada — relançar (2ª digitação cega)" : "lançada, sem conferência";
                          return (
                            <th
                              key={s.id}
                              onClick={() => isAberta && chk.state !== "vazia" && openBlind(s)}
                              onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && isAberta && chk.state !== "vazia") { e.preventDefault(); openBlind(s); } }}
                              tabIndex={isAberta && chk.state !== "vazia" ? 0 : undefined}
                              role={isAberta && chk.state !== "vazia" ? "button" : undefined}
                              title={`${s.name} — ${label}`}
                              className={cn(
                                "relative px-1.5 py-1 border-r border-b text-xs whitespace-nowrap select-none",
                                isAberta && chk.state !== "vazia" && "cursor-pointer",
                                activeCol && "bg-primary/10"
                              )}
                            >
                              <div className={cn("absolute top-0 inset-x-0 h-[3px] rounded-t", ph.bar)} />
                              <div className="flex items-center justify-center gap-1 h-5 min-w-[86px]">
                                <span className="max-w-[110px] truncate font-semibold">{shortName(s.name)}</span>
                                {chk.state === "conferida" && <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />}
                                {chk.state === "divergente" && <AlertTriangle className="w-3 h-3 text-destructive shrink-0" />}
                                {(chk.state === "rascunho" || chk.state === "conferindo") && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                )}
                              </div>
                            </th>
                          );
                        })}
                        <th className="px-2 py-1 border-r border-b text-right text-xs bg-primary/10 whitespace-nowrap">TOTAL</th>
                        <th className="px-2 py-1 border-b text-right text-xs whitespace-nowrap">saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groups.map(([cat, prods]) => (
                        <Fragment key={cat}>
                          <tr>
                            <td
                              colSpan={selSchools.length + 3}
                              // v0.41 — a faixa voltou a ROLAR com a tabela: antes
                              // ela congelava colada sob o thead com fundo
                              // translúcido (bg-muted/90 + blur) e a primeira
                              // linha do scroll aparecia através dela — o efeito
                              // de barra cinza tampando o item.
                              // v0.39 — chip com cor estável (a MESMA cor do
                              // preview no painel): reconhecer a faixa atravessando
                              // o sistema orienta a digitação
                              className="bg-muted/60 px-3 py-1 border-b"
                            >
                              <CatChip cat={cat} count={prods.length} />
                            </td>
                          </tr>
                          {prods.map((p) => {
                            const totalSel = selSchools.reduce((s, sc) => s + liveOf(sc.id, p.id), 0);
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
                                    {p.price > 0 && <span>· {priceLabel(p)}</span>}
                                    {p.approvedBrand && <Badge variant="outline" className="h-3.5 px-1 text-[9px]">{p.approvedBrand}</Badge>}
                                  </div>
                                </td>
                                {selSchools.map((sc) => {
                                  const key = `${sc.id}:${p.id}`;
                                  const v = liveOf(sc.id, p.id); // v0.45 — valor vivo (rascunho vence)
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
                                          // v0.45 — type="text" + inputMode="decimal": o valor
                                          // vive como STRING no drafts e só vira número no
                                          // blur (parseQty). type="number" com value re-derivado
                                          // comia o separador no meio ("0,5" virava "5") e
                                          // limpava o campo ao digitar "0" inicial
                                          type="text" inputMode="decimal" autoComplete="off"
                                          className={cn(
                                            "qty-input h-8 text-sm font-semibold text-right",
                                            above && "border-destructive bg-destructive text-destructive-foreground",
                                            savedFlash[key] && "border-primary",
                                            isActive && "ring-2 ring-primary/50"
                                          )}
                                          value={drafts[key] ?? (v === 0 ? "" : fmtQty(v))}
                                          placeholder="·"
                                          onFocus={(e) => { e.currentTarget.select(); onCellFocus(p.id, sc.id); }}
                                          onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                                          onBlur={() => {
                                            // v0.55 — célula só PERCORRIDA (seta ↑↓←→, Tab ou
                                            // clique passou pelo campo e ninguém digitou): sem
                                            // rascunho não há o que salvar. O "?? """ fabricava
                                            // um rascunho vazio para célula com valor já salvo e
                                            // parseQty("")=0 gravava quantity 0 — navegar pela
                                            // grade APAGAVA cada célula salva que atravessava
                                            // (e re-navegar apagava o que tinha acabado de
                                            // digitar). Rascunho VAZIO ("", usuário limpou o
                                            // campo) continua apagando de propósito.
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
                                  <div className="flex flex-col items-end leading-tight" title={saldoTitle(p)}>
                                    <span className="whitespace-nowrap">{fmtQty(p.balance)} {p.unit}</span>
                                    {(p.saldos?.length ?? 0) > 1 && (
                                      <span className="text-[9px] font-semibold text-primary/80 whitespace-nowrap">
                                        {p.saldos!.length} forn. · soma
                                      </span>
                                    )}
                                    {p.isStockable && <span className="text-[9px] text-muted-foreground/70">CD</span>}
                                  </div>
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
                  </table>
                </div>

                {/* barra inferior — aviso de saldo em DOIS escopos (v0.5.1):
                    na grade (vermelho, cada item leva à linha dele) e fora da
                    grade (âmbar, mostra as escolas que causaram o excedente) */}
                <div id="above-bar" className={cn(
                  "shrink-0 px-4 py-2 border-t text-sm",
                  balanceWarn.grade.length > 0
                    ? "bg-destructive/10"
                    : balanceWarn.fora.length > 0
                      ? "bg-amber-500/10"
                      : "bg-muted/40"
                )}>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    {balanceWarn.grade.length > 0 && (() => {
                      const g = balanceWarn.grade;
                      return (
                        <button
                          className="flex items-center gap-2 text-destructive font-medium text-left"
                          title="Abrir a lista completa — cada item leva à linha dele na grade"
                          onClick={() => {
                            const willOpen = warnOpen !== "grade";
                            setWarnOpen(willOpen ? "grade" : null);
                            // espera o painel abrir/ocupar espaço antes de rolar
                            if (willOpen) requestAnimationFrame(() => requestAnimationFrame(() => scrollRow(g[0].id)));
                          }}
                        >
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          {g.length} {g.length === 1 ? "item acima do saldo na grade" : "itens acima do saldo na grade"}:
                          <span className="font-normal truncate max-w-[30rem] underline decoration-dotted underline-offset-2">
                            {g.slice(0, 3).map((a) => a.name).join("; ")}
                            {g.length > 3 && ` +${g.length - 3}`}
                          </span>
                          {warnOpen === "grade"
                            ? <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                            : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })()}

                    {balanceWarn.fora.length > 0 && (() => {
                      const f = balanceWarn.fora;
                      return (
                        <button
                          className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-medium text-left"
                          title="Excedente da semana causado por escolas fora desta grade — clique para ver quais"
                          onClick={() => setWarnOpen((o) => (o === "fora" ? null : "fora"))}
                        >
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          {f.length} {f.length === 1 ? "item acima do saldo" : "itens acima do saldo"} fora da grade
                          {warnOpen === "fora"
                            ? <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                            : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })()}

                    {balanceWarn.grade.length === 0 && balanceWarn.fora.length === 0 && (
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <Package className="w-4 h-4" /> tudo dentro do saldo
                      </span>
                    )}
                  </div>

                  {/* detalhe (na grade): TODOS os itens excedidos — clique leva à linha */}
                  {warnOpen === "grade" && balanceWarn.grade.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {balanceWarn.grade.map((d) => (
                        <button
                          key={d.id}
                          onClick={() => scrollRow(d.id)}
                          title={`Ver ${d.name} na grade`}
                          className="h-7 px-2 rounded-md border border-destructive/30 bg-destructive/10 hover:bg-destructive/20 dark:hover:bg-destructive/30 flex items-center gap-1.5 text-xs"
                        >
                          <span className="font-medium">{d.name}</span>
                          <span className="tabular-nums text-destructive">{fmtQty(d.total)}/{fmtQty(d.balance)} {d.unit}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* detalhe (fora da grade): soma da semana inteira + escolas que
                      contribuíram — chip (+) traz a escola para a grade */}
                  {warnOpen === "fora" && balanceWarn.fora.length > 0 && (
                    <div className="mt-2 max-h-36 overflow-y-auto thin-scroll pr-1 space-y-1.5">
                      <div className="text-[11px] text-muted-foreground">
                        Soma de todas as escolas da semana — clique numa escola para colocá-la na grade e ver o item.
                      </div>
                      {balanceWarn.fora.map((d) => (
                        <div key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-xs font-medium">{d.name}</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            semana {fmtQty(d.total)}/{fmtQty(d.balance)} {d.unit}
                          </span>
                          <span className="flex flex-wrap gap-1">
                            {d.schools.map((c) => {
                              const ph = phaseOf(c.phase);
                              return c.inGrade ? (
                                <span
                                  key={c.id}
                                  title={`${c.name} — já está na grade (${fmtQty(c.qty)} ${d.unit} deste item)`}
                                  className={cn("h-6 pl-2 pr-1.5 rounded-full border flex items-center gap-1 text-[11px] opacity-60", ph.chip)}
                                >
                                  <Check className="w-3 h-3" />
                                  {shortName(c.name)}
                                  <span className="tabular-nums font-semibold">{fmtQty(c.qty)}</span>
                                </span>
                              ) : (
                                <button
                                  key={c.id}
                                  onClick={() => toggleSchool(c.id)}
                                  title={`${c.name} — colocar na grade (${fmtQty(c.qty)} ${d.unit} deste item)`}
                                  className={cn(
                                    "h-6 pl-1.5 pr-1.5 rounded-full border flex items-center gap-1 text-[11px] font-medium transition-colors hover:brightness-95 dark:hover:brightness-125",
                                    ph.chip,
                                  )}
                                >
                                  <Plus className="w-3 h-3" />
                                  {shortName(c.name)}
                                  <span className="tabular-nums opacity-80">{fmtQty(c.qty)}</span>
                                </button>
                              );
                            })}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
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

      {/* convite pós-lançamento: "relançar agora?" */}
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

      {/* relançamento (2ª digitação cega) */}
      <BlindCheckDialog
        weekId={activeWeekId}
        school={blindSchool}
        products={data.products.map((p) => ({ id: p.id, name: p.name, unit: p.unit, category: p.category, licitName: p.licitName }))}
        // v0.6.1 — a 2ª digitação submetida fica salva (quantity2); reabrir o
        // diálogo retoma esses valores em vez de zerar o formulário
        initial={blindSchool ? (data.cells2[blindSchool.id] ?? {}) : {}}
        open={blindOpen}
        onOpenChange={(o) => { setBlindOpen(o); if (!o) refocusGrid(); }}
        onDone={() => setReloadKey((k) => k + 1)}
      />

      {/* v0.42 — pedido extra (fornecedor / estocável), o mesmo diálogo do Impressos */}
      <ExtraOrderDialog
        open={extraMode !== null}
        onOpenChange={(o) => { if (!o) setExtraMode(null); }}
        weekId={activeWeekId}
        mode={extraMode ?? "fornecedor"}
      />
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

  // v0.40 — fila de pendências: lançada e (sem conferência | com divergência)
  const pendientes = useMemo(() => confSchools.filter((s) => {
    const chk = bySchool.get(s.id) ?? { itens: 0, conferidos: 0, divergentes: 0 };
    const st = checkStateOf(chk.itens, chk.conferidos, chk.divergentes);
    return st === "rascunho" || st === "conferindo" || st === "divergente";
  }), [confSchools, bySchool]);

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
    <TabsContent value="conferencia" className="mt-3 flex-1 min-h-0 flex flex-col gap-2.5">
      {/* v0.40 — resumo numa LINHA compacta: antes eram 4 cards que comiam ~
          110px da tela; os números importam, os subtítulos não. A tabela é a
          estrela daqui — ela herdou a altura (e as pendências de conferência
          vieram junto, ver rodapé). */}
      <div className="flex flex-wrap items-stretch gap-2 shrink-0 text-xs">
        <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5">
          <span className="text-muted-foreground">lançaram</span>
          <span className="font-bold tabular-nums text-sm">{stats.escolasCom}/{stats.escolasTotal}</span>
        </div>
        <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5">
          <span className="text-muted-foreground">itens</span>
          <span className="font-bold tabular-nums text-sm">{stats.itens}</span>
        </div>
        <div className={cn(
          "flex items-center gap-2 rounded-lg border px-3 py-1.5",
          stats.escolasConferidas === stats.escolasCom && stats.escolasCom > 0 ? "border-emerald-600/40 bg-emerald-600/[0.06]" : "bg-card",
        )}>
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span className="text-muted-foreground">conferidas</span>
          <span className={cn("font-bold tabular-nums text-sm", stats.escolasConferidas === stats.escolasCom && stats.escolasCom > 0 ? "text-emerald-600 dark:text-emerald-400" : "")}>
            {stats.escolasConferidas}/{stats.escolasCom}
          </span>
        </div>
        <div className={cn(
          "flex items-center gap-2 rounded-lg border px-3 py-1.5",
          stats.divergentes > 0 ? "border-destructive/40 bg-destructive/[0.06]" : "bg-card",
        )}>
          <span className="text-muted-foreground">divergências</span>
          <span className={cn("font-bold tabular-nums text-sm", stats.divergentes > 0 ? "text-destructive" : "text-emerald-600 dark:text-emerald-400")}>{stats.divergentes}</span>
        </div>
        <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5 ml-auto">
          <span className="text-muted-foreground">R$ estimado</span>
          <span className="font-bold tabular-nums text-sm text-primary">{totalValue > 0 ? fmtMoney(totalValue) : "—"}</span>
        </div>
      </div>

      {/* v0.40 — fila de pendências: escolas lançadas que ainda NÃO foram
          relançadas (2ª digitação) ou com divergência aberta — chips clicáveis
          que abrem o relançamento direto. Antes só a bolinha miúda no nome da
          coluna sinalizava; agora o "onde clicar" está explícito e a próprio
          coluna ganha um fundo âmbar suave na pendência. */}
      {pendientes.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400 flex items-center gap-1">
            <RefreshCw className="w-3 h-3" /> falta relançar
          </span>
          {pendientes.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => isAberta && onRelaunch(s)}
              disabled={!isAberta}
              className={cn(
                "group inline-flex items-center gap-1.5 h-7 pl-2 pr-1.5 rounded-full border text-xs font-medium transition-colors",
                "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20",
                !isAberta && "opacity-60 cursor-not-allowed",
              )}
              title={isAberta ? `${s.name} — abrir 2ª digitação (cega)` : "semana fechada"}
            >
              <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", phaseOf(s.phase).dot)} />
              <span className="max-w-[11rem] truncate">{shortName(s.name)}</span>
              <RefreshCw className="w-3 h-3 opacity-50 group-hover:opacity-100 transition-opacity" />
            </button>
          ))}
        </div>
      )}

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
              {isAberta ? "clique na escola para relançar" : "conferência em modo leitura"}
            </span>
          </div>

          <div className="flex-1 min-h-0 overflow-auto thin-scroll">
            {/* v0.6.2 — minWidth conta as 2 colunas congeladas (104+88): antes o
                layout espremia o saldo p/ baixo de 88px e abria uma fresta entre
                ele e o TOTAL, com a tabela rolando por trás */}
            <table className="text-sm tabular-nums" style={{ minWidth: Math.max(680, 342 + confSchools.length * 92) }}>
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
                  {/* v0.6.1 — TOTAL e saldo congeladas à direita: com 26 escolas a
                      tabela rola ~2500px e o total da semana sumia da vista.
                      v0.6.3 — separador opaco no saldo (border-l): a border-r do
                      TOTAL era translúcida (/60) e o arredondamento subpixel da
                      tabela abria uma fresta por onde o rolamento aparecia.
                      v0.40 — SALDO em caps (era "saldo" minúsculo, único header
                      assim) e faixa contínua bg-primary/10 colada no TOTAL,
                      sem fresta entre as duas colunas fixas */}
                  <th rowSpan={2} className="relative px-3 py-2 text-right font-bold bg-muted border-b border-l sticky right-[88px] z-30 w-[104px] min-w-[104px] whitespace-nowrap">
                    <span className="absolute inset-0 bg-primary/10" />
                    <span className="relative text-[11px] tracking-wide">TOTAL</span>
                  </th>
                  <th rowSpan={2} className="px-2 py-2 text-right text-[11px] font-semibold uppercase tracking-wide bg-muted border-b border-l sticky right-0 z-30 w-[88px] min-w-[88px] whitespace-nowrap">saldo</th>
                </tr>
                <tr className="bg-muted">
                  {confSchools.map((s) => {
                    const chk = bySchool.get(s.id) ?? { itens: 0, conferidos: 0, divergentes: 0 };
                    const state = checkStateOf(chk.itens, chk.conferidos, chk.divergentes);
                    const active = hoverCol === s.id;
                    // v0.40 — pendência ganha cor: sem 2ª digitação ou com
                    // divergência = âmbar; a coluna "acende" e o título diz o
                    // que fazer (antes só uma bolinha de 8px no nome)
                    const pendente = state === "rascunho" || state === "conferindo" || state === "divergente";
                    // binário, sem contagem (regra: conferida só se 1ª = 2ª)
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
                          "relative px-1.5 py-1 border-r border-b text-xs whitespace-nowrap",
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
                        <div className={cn("absolute top-0 inset-x-0 h-[3px] rounded-t", phaseOf(s.phase).bar)} />
                        <div className="pt-0.5 flex flex-col items-center gap-0.5 min-w-[74px]">
                          <span className="inline-block max-w-[82px] truncate align-bottom font-semibold">{shortName(s.name)}</span>
                          {/* binário: ✓ conferida · ⚠ divergência · ● lançada sem conferir · nada = sem lançamento */}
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
                  return (
                    <tr key={p.id} className={cn("border-b hover:bg-muted/30 transition-colors", i % 2 === 1 && "bg-muted/[0.12]")}>
                      <td className={cn("px-3 py-1.5 border-r sticky left-0 z-10 min-w-[150px]", i % 2 === 1 ? "bg-muted" : "bg-card")}>
                        <div className="text-xs font-medium truncate" title={p.name}>{p.name}</div>
                        <div className="text-[10px] text-muted-foreground">{p.unit} · {p.category}</div>
                      </td>
                      {confSchools.map((sc) => {
                        const v = data.cells[sc.id]?.[p.id] ?? 0;
                        const q2 = data.cells2[sc.id]?.[p.id];
                        // v0.43 — MESMA regra do ⚠ da coluna (bySchool lá em
                        // cima): item digitado só na 2ª (1ª zerada) também é
                        // divergência. Antes a célula só acendia com 1ª > 0 —
                        // a coluna acusava ⚠ sem NENHUMA célula destacada.
                        const div = q2 !== undefined && Math.abs(q2 - v) >= 0.001;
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
                      <td className={cn(
                        "relative px-3 py-1.5 text-right font-bold border-l sticky right-[88px] z-10 w-[104px] min-w-[104px]",
                        i % 2 === 1 ? "bg-muted" : "bg-card",
                        over && "text-destructive",
                      )}>
                        <span className="absolute inset-0 bg-primary/5" />
                        <span className="relative">{fmtQty(total)}</span>
                      </td>
                      <td className={cn(
                        "px-2 py-1.5 text-right text-xs border-l sticky right-0 z-10 w-[88px] min-w-[88px]",
                        i % 2 === 1 ? "bg-muted" : "bg-card",
                        over ? "text-destructive font-semibold" : "text-muted-foreground",
                      )}>
                        <div className="flex flex-col items-end leading-tight" title={saldoTitle(p)}>
                          <span className="whitespace-nowrap">{fmtQty(p.balance)}</span>
                          {(p.saldos?.length ?? 0) > 1 && (
                            <span className="text-[9px] font-semibold text-primary/80 whitespace-nowrap">
                              {p.saldos!.length} forn. · soma
                            </span>
                          )}
                          {p.isStockable && <span className="text-[9px] text-muted-foreground/70">CD</span>}
                        </div>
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
                <tr>
                  <td className="px-3 py-1.5 font-semibold text-xs sticky left-0 bg-muted z-10">R$ estimado</td>
                  {confSchools.map((sc) => (
                    <td key={sc.id} className={cn("px-2 py-1.5 text-right text-[11px] text-muted-foreground border-r", hoverCol === sc.id && "bg-primary/10")}>
                      {schoolValue(sc.id) > 0 ? fmtMoney(schoolValue(sc.id)) : "—"}
                    </td>
                  ))}
                  <td className="px-3 py-1.5 text-right text-xs font-bold text-primary border-r bg-muted sticky right-0 z-20 w-[192px] min-w-[192px]" colSpan={2}>
                    {totalValue > 0 ? fmtMoney(totalValue) : "—"}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="px-4 py-2 border-t text-[11px] text-muted-foreground leading-relaxed shrink-0">
            ✓ conferida (1ª = 2ª digitação) · ⚠ divergência — relance a escola · ● lançada, sem conferência · R$ estimado usa a média dos preços licitados quando o produto tem mais de um fornecedor.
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
