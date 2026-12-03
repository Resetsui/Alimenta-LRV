// Lógica pura do painel "Iniciar" — classificação do pulso das escolas,
// métricas resumidas e filtragem sem acento. Mantida fora dos componentes
// para permitir testes determinísticos rápidos (node:test).

export type SchoolPulseStatus = "ok" | "pendente_conf" | "sem_lancamento";

export interface RawEntryCheck {
  schoolId: string;
  quantity: number;
  quantity2: number | null;
}

export interface SchoolPulseItem {
  id: string;
  name: string;
  phase: string;
  status: SchoolPulseStatus;
  itens: number;
  pendentesConf: number;
}

export interface PulseSummary {
  total: number;
  lancadas: number;
  conferidas: number;
  pendentesConf: number;
  semLancamento: number;
  pctLancadas: number;
  pctConferidas: number;
}

export function normalizeSearch(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function isEntryPendingCheck(r: Pick<RawEntryCheck, "quantity" | "quantity2">): boolean {
  if (r.quantity > 0 && (r.quantity2 === null || r.quantity2 === undefined)) return true;
  if (r.quantity2 !== null && r.quantity2 !== undefined && Math.abs(r.quantity2 - r.quantity) >= 0.001) return true;
  if (r.quantity <= 0 && r.quantity2 !== null && r.quantity2 !== undefined && r.quantity2 > 0) return true;
  return false;
}

export function classifySchoolStatus(
  entries: Pick<RawEntryCheck, "quantity" | "quantity2">[],
): { status: SchoolPulseStatus; itens: number; pendentesConf: number } {
  let itens = 0;
  let pendentesConf = 0;

  for (const e of entries) {
    if (e.quantity > 0) itens++;
    if (isEntryPendingCheck(e)) pendentesConf++;
  }

  if (itens === 0 && pendentesConf === 0) {
    return { status: "sem_lancamento", itens: 0, pendentesConf: 0 };
  }
  if (pendentesConf > 0) {
    return { status: "pendente_conf", itens, pendentesConf };
  }
  return { status: "ok", itens, pendentesConf: 0 };
}

export function summarizePulse(items: SchoolPulseItem[]): PulseSummary {
  const total = items.length;
  let conferidas = 0;
  let pendentesConf = 0;
  let semLancamento = 0;

  for (const it of items) {
    if (it.status === "ok") conferidas++;
    else if (it.status === "pendente_conf") pendentesConf++;
    else semLancamento++;
  }

  const lancadas = conferidas + pendentesConf;
  return {
    total,
    lancadas,
    conferidas,
    pendentesConf,
    semLancamento,
    pctLancadas: total > 0 ? Math.round((lancadas / total) * 100) : 0,
    pctConferidas: total > 0 ? Math.round((conferidas / total) * 100) : 0,
  };
}

export function filterPulseSchools(
  items: SchoolPulseItem[],
  statusFilter: "todas" | SchoolPulseStatus,
  query = "",
): SchoolPulseItem[] {
  const nq = normalizeSearch(query.trim());
  return items.filter((it) => {
    if (statusFilter !== "todas" && it.status !== statusFilter) return false;
    if (nq && !normalizeSearch(it.name).includes(nq)) return false;
    return true;
  });
}

export function computeCycleProgress(
  weekStatus: string,
  guiasPend: number | null,
): number {
  if (weekStatus === "ABERTA") return 25;
  if (weekStatus === "FECHADA") return 62;
  if (weekStatus === "ENVIADA") return guiasPend && guiasPend > 0 ? 85 : 100;
  return 0;
}
