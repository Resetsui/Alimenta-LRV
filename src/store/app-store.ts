"use client";

import { create } from "zustand";
import { signOut } from "next-auth/react";
import { decisao401 } from "@/lib/sessao";

export type ViewKey =
  | "painel"
  | "lancamento"
  | "distribuicao"
  | "impressos"
  | "estoque"
  | "relatorios"
  | "cadastros"
  | "auditoria";

export interface Me {
  id: string;
  name: string;
  role: "ADMIN" | "NUTRI" | "ESTOQUE";
}

// v0.45 — digitação de quantidade bruta: o input vive como STRING enquanto o
// usuário digita e só vira número no blur (parseQty), num único ponto por
// campo. Antes cada campo fazia Number(x)||0 com value re-derivado do estado —
// digitar "0,5" podia virar "5" (o "0" inicial zerava o estado, o render
// limpava o campo e o separador se perdia no meio da digitação).
export const parseQty = (raw: string): number => {
  const n = Number(raw.trim().replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100) / 100; // 2 casas — mesma régua do fmtQty
};

// ─── Semana ativa que sobrevive ao recarregar e sincroniza entre abas ────────
// v0.45 — a semana escolhida morava só na memória da aba: recarregar voltava
// ao "default" e duas abas podiam lançar em semanas diferentes sem aviso.
// Agora persiste em localStorage e o evento "storage" propaga para as outras
// abas (a que escreve não recebe o evento — o setState local já cobre).
// Declarado ANTES do store: o initializer do useApp já lê o valor persistido.
interface StoredWeek { id: string | null; label: string; year: number | null }
const WEEK_KEY = "lrv-alimenta:semana";
export const readStoredWeek = (): StoredWeek => {
  if (typeof window === "undefined") return { id: null, label: "", year: null };
  try {
    const w = JSON.parse(localStorage.getItem(WEEK_KEY) ?? "") as StoredWeek;
    if (typeof w?.id === "string" || w?.id === null) return { id: w.id ?? null, label: w.label ?? "", year: w.year ?? null };
    return { id: null, label: "", year: null };
  } catch { return { id: null, label: "", year: null }; }
};
export const writeStoredWeek = (w: StoredWeek): void => {
  try { localStorage.setItem(WEEK_KEY, JSON.stringify(w)); } catch { /* private mode — segue sem persistir */ }
};

interface AppState {
  me: Me | null;
  view: ViewKey;
  activeWeekId: string | null;
  activeSchoolId: string | null;
  weekLabel: string;
  weeksRev: number; // incrementa quando o estado de uma semana muda — o shell recarrega
  // v0.33 — modo foco do dashboard recolhe o menu lateral a ícones para dar
  // tela ao preview da semana; ao sair do foco, volta ao normal
  sidebarMini: boolean;
  setMe: (me: Me | null) => void;
  setView: (v: ViewKey) => void;
  setWeek: (id: string | null, label?: string, year?: number | null) => void;
  setSchool: (id: string | null) => void;
  bumpWeeks: () => void;
  setSidebarMini: (v: boolean) => void;
}

export const useApp = create<AppState>((set) => ({
  me: null,
  view: "painel",
  // v0.45 — nasce da última semana usada (localStorage); se a semana não
  // existir mais, o shell (main-app) faz o fallback para a default
  ...((() => {
    const w = readStoredWeek();
    return { activeWeekId: w.id, weekLabel: w.label };
  })()),
  activeSchoolId: null,
  weeksRev: 0,
  sidebarMini: false,
  setMe: (me) => set({ me }),
  setView: (view) => set({ view }),
  // v0.54 — o ano acompanha a troca: setWeek preservava o year VELHO do
  // localStorage, então trocar de semana ativa em janeiro (ou num seletor de
  // outro ano) gravava o ano errado — recarregar reabria o seletor no ano
  // antigo. Quem chama passa o year quando o tem (main-app/dashboard); sem
  // ele, deriva do próprio label ("Semana dd/mm" nunca traz ano, então a
  // data referência vem por parâmetro — manter o anterior é o fallback).
  setWeek: (activeWeekId, weekLabel = "", year) => {
    set({ activeWeekId, weekLabel });
    const prev = readStoredWeek();
    writeStoredWeek({ id: activeWeekId, label: weekLabel, year: year ?? prev.year });
  },
  setSchool: (activeSchoolId) => set({ activeSchoolId }),
  bumpWeeks: () => set((s) => ({ weeksRev: s.weeksRev + 1 })),
  setSidebarMini: (sidebarMini) => set({ sidebarMini }),
}));

// v0.45 — trocou a semana numa aba → as outras acompanham (sem aviso, o
// rascunho local de cada aba não é tocado: só a semana ativa muda)
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== WEEK_KEY || e.newValue == null) return;
    try {
      const w = JSON.parse(e.newValue) as StoredWeek;
      useApp.setState({ activeWeekId: w.id ?? null, weekLabel: w.label ?? "" });
    } catch { /* valor corrompido — ignora */ }
  });
}

// ─── 401 na tela: uma recarga por página, no máximo ──────────────────────────
// "quando foi a última recarga por 401" sobrevive à recarga (sessionStorage é
// por aba); "já recarregou nesta página" morre junto com a página.
const CHAVE_RECARGA_401 = "lrv-alimenta:recarga-401";
let recarregouPor401 = false;
let encerrandoSessao = false;
const lerRecarga401 = (): number => {
  try {
    return Number(sessionStorage.getItem(CHAVE_RECARGA_401) ?? 0) || 0;
  } catch {
    return 0;
  }
};
const gravarRecarga401 = (em: number): void => {
  try {
    sessionStorage.setItem(CHAVE_RECARGA_401, String(em));
  } catch { /* sem armazenamento — a trava não valerá nesta aba */ }
};

// fetch com erro padronizado — cache:"no-store" garante que atualizações de
// estado (ex.: fechar semana) sempre reflictam na hora, mesmo atrás do proxy
// do Codespace
export async function api<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  // v0.16 — sessão inválida (expirou ou a conta foi desativada): volta para o
  // login em vez de ficar mostrando erro em cada tela
  if (res.status === 401 && typeof window !== "undefined") {
    // v0.6.15 — trava contra loop de recarga. A sessão que a tela enxerga e a
    // que as rotas conferem agora são a mesma (lib/auth.ts), então uma
    // recarga basta. Se voltarem a discordar, a aba recarregaria sem parar
    // (uma recarga a cada ~0,5 s): na segunda volta seguida a sessão é
    // encerrada e a aba para na tela de entrada.
    const acao = decisao401({
      jaRecarregouNestaPagina: recarregouPor401,
      ultimaRecargaEm: lerRecarga401(),
      agora: Date.now(),
    });
    if (acao === "encerrar") {
      if (!encerrandoSessao) {
        encerrandoSessao = true;
        void signOut({ callbackUrl: "/" }).catch(() => {
          // sem rede para encerrar: a última tentativa é a recarga direta
          window.location.assign("/");
        });
      }
    } else if (acao === "recarregar") {
      recarregouPor401 = true;
      gravarRecarga401(Date.now());
      window.location.assign("/?sessao=expirada");
    }
    throw new Error("Não autenticado");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    // v0.17 — status e corpo vêm grudados no erro: telas que precisam reagir
    // a um caso específico (ex.: INVENTARIO_DUP → abrir a confirmação "lançar
    // mesmo assim?") leem err.status / err.data sem enxugar mensagem
    // v0.61 (D15) — sem mensagem no corpo, "Erro 500" não diz nada ao usuário:
    // o aviso padrão explica que nada foi gravado e o que fazer; o código HTTP
    // fica no console (e no err.status) para o suporte.
    const err = new Error(
      data?.error ?? "Não foi possível concluir — nada foi alterado. Tente de novo; se persistir, avise o Adm.",
    ) as Error & { status?: number; data?: unknown };
    err.status = res.status;
    err.data = data;
    if (typeof console !== "undefined") console.warn(`[${res.status}] ${res.url}`, data);
    throw err;
  }
  return data as T;
}

// Datas do banco chegaram como ISO UTC ("2026-10-26T00:00:00.000Z"). Campos
// "data de calendário" (startDate, endDate, deliveryDate…) são armazenados à
// meia-noite UTC e devem ser lidos como data pura — nunca converter para o fuso
// do navegador, senão no Brasil a semana 26/10 vira 25/10 e não casa com a linha
// do calendário (bug v0.3: "nenhuma semana registrada nesta data").
export const dateOnly = (v: string | Date): Date => {
  if (v instanceof Date) return new Date(v.getFullYear(), v.getMonth(), v.getDate());
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(v);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

export const fmtBR = (dt: Date | string): string => {
  // string "data pura" (meia-noite UTC) → calendário; timestamp → data local
  const d = typeof dt === "string" ? (/T00:00:00/.test(dt) ? dateOnly(dt) : new Date(dt)) : dt;
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};

// v0.44 — 2 casas decimais: quantidades da merenda andam em múltiplos de
// 0,25 e o toFixed(1) ARREDONDAVA o 2,25 para "2,3" no documento oficial —
// pior, a soma das células EXIBIDAS não batia com o TOTAL (cada célula perdia
// até 0,05 no arredondamento). Agora: inteiro sem casas, o resto com até 2
// casas (zero à direita não aparece: 2,3 continua "2,3"; 2,25 vira "2,25").
export const fmtQty = (n: number): string => {
  const r = Math.round(n * 100) / 100;
  if (Number.isInteger(r)) return String(r);
  return r.toFixed(2).replace(/0+$/, "").replace(".", ",");
};

export const fmtMoney = (n: number): string =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
