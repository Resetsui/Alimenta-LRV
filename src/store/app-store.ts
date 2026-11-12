"use client";

import { create } from "zustand";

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
  setWeek: (id: string | null, label?: string) => void;
  setSchool: (id: string | null) => void;
  bumpWeeks: () => void;
  setSidebarMini: (v: boolean) => void;
}

export const useApp = create<AppState>((set) => ({
  me: null,
  view: "painel",
  activeWeekId: null,
  activeSchoolId: null,
  weekLabel: "",
  weeksRev: 0,
  sidebarMini: false,
  setMe: (me) => set({ me }),
  setView: (view) => set({ view }),
  setWeek: (activeWeekId, weekLabel = "") => set({ activeWeekId, weekLabel }),
  setSchool: (activeSchoolId) => set({ activeSchoolId }),
  bumpWeeks: () => set((s) => ({ weeksRev: s.weeksRev + 1 })),
  setSidebarMini: (sidebarMini) => set({ sidebarMini }),
}));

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
    window.location.assign("/?sessao=expirada");
    throw new Error("Não autenticado");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    // v0.17 — status e corpo vêm grudados no erro: telas que precisam reagir
    // a um caso específico (ex.: INVENTARIO_DUP → abrir a confirmação "lançar
    // mesmo assim?") leem err.status / err.data sem enxugar mensagem
    const err = new Error(data?.error ?? `Erro ${res.status}`) as Error & { status?: number; data?: unknown };
    err.status = res.status;
    err.data = data;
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
