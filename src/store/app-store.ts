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
  setMe: (me: Me | null) => void;
  setView: (v: ViewKey) => void;
  setWeek: (id: string | null, label?: string) => void;
  setSchool: (id: string | null) => void;
  bumpWeeks: () => void;
}

export const useApp = create<AppState>((set) => ({
  me: null,
  view: "painel",
  activeWeekId: null,
  activeSchoolId: null,
  weekLabel: "",
  weeksRev: 0,
  setMe: (me) => set({ me }),
  setView: (view) => set({ view }),
  setWeek: (activeWeekId, weekLabel = "") => set({ activeWeekId, weekLabel }),
  setSchool: (activeSchoolId) => set({ activeSchoolId }),
  bumpWeeks: () => set((s) => ({ weeksRev: s.weeksRev + 1 })),
}));

// fetch com erro padronizado
export async function api<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data?.error ?? `Erro ${res.status}`);
  return data as T;
}

export const fmtBR = (dt: Date | string): string => {
  const d = typeof dt === "string" ? new Date(dt) : dt;
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export const fmtQty = (n: number): string =>
  Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ",");

export const fmtMoney = (n: number): string =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
