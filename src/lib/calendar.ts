// LRV Alimenta — calendário e ciclo da semana
//
// Ciclo (defaults calculados; TODOS editáveis pelo admin — feriado/recesso):
//   lançamento  qui/sex de W-2   (a semana abre na segunda de W-2)
//   fechamento  sexta de W-2 15h de Cuiabá (closeDue = startDate − 10d)
//   envio       junto com o fechamento (sexta à tarde)
//   despacho CD qui/sex de W-1 (dispatchFrom/To = startDate − 4d/−3d)
//   entrega     início de W (deliveryDate — deslocável p/ terça pós-recesso)
//   consumo     semana W (startDate .. endDate)

// v0.19 — hora única de fechamento: 15:00 NO HORÁRIO DE CUIABÁ (UTC−4 — MT
// não tem horário de verão) = 19:00 UTC. Toda comparação de atraso e toda
// gravação de closeDue usa este instante. Antes era setHours(17) na hora
// LOCAL do servidor (UTC na Vercel) = 13:00 em Cuiabá — o prazo “estourava”
// 2h antes do que o rótulo “17h” prometia. setUTCHours deixa o instante
// certo em QUALQUER fuso em que o servidor rode.
export const CLOSE_HOUR_UTC = 19;

export const WEEK_LABEL = (start: Date): string =>
  `Semana ${fmtBR(start)}`;

export function fmtBR(dt: Date): string {
  // datas "puras" (startDate, deliveryDate…) são gravadas à meia-noite UTC —
  // ler pela data UTC evita o erro de dia-anterior quando o servidor roda em
  // outro fuso; timestamps (19h do closeDue, generatedAt…) usam a data local
  const pureDate = dt.getTime() % 86400000 === 0;
  const d = pureDate ? dt.getUTCDate() : dt.getDate();
  const m = pureDate ? dt.getUTCMonth() + 1 : dt.getMonth() + 1;
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
}

export function fmtBRFull(dt: Date): string {
  return `${fmtBR(dt)}/${dt.getFullYear()}`;
}

export function addDays(dt: Date, n: number): Date {
  return new Date(dt.getTime() + n * 86400000);
}

// Defaults de pipeline a partir da data de início
export function pipelineDefaults(startDate: Date) {
  const closeDue = addDays(startDate, -10);
  closeDue.setUTCHours(CLOSE_HOUR_UTC, 0, 0, 0); // 15:00 Cuiabá = 19:00 UTC
  return {
    closeDue,
    dispatchFrom: addDays(startDate, -4),
    dispatchTo: addDays(startDate, -3),
    deliveryDate: startDate,
    endDate: addDays(startDate, 4),
  };
}

export const STATUS_FLOW = ["ABERTA", "FECHADA", "ENVIADA"] as const;
export type WeekStatus = (typeof STATUS_FLOW)[number];

export const STATUS_META: Record<string, { label: string; hint: string }> = {
  ABERTA: { label: "Em lançamento", hint: "Nutris lançam pedidos; admin fecha na sexta" },
  FECHADA: { label: "Fechada", hint: "Estoque reservado; aguardando distribuição e envio" },
  ENVIADA: { label: "Enviada", hint: "Pedidos enviados aos fornecedores; guias geradas" },
};

// Estado visual do pipeline da semana (para painéis)
export interface PipelineStage {
  key: string;
  label: string;
  when: string;
  done: boolean;
  late?: boolean;
}

export function pipelineOf(w: {
  status: string; startDate: Date; closeDue: Date; dispatchFrom: Date | null;
  dispatchTo: Date | null; deliveryDate: Date | null; closedAt: Date | null; sentAt: Date | null;
}): PipelineStage[] {
  const now = Date.now();
  return [
    {
      key: "lancamento", label: "Lançamento (qui/sex W-2)", when: "—",
      done: w.status !== "ABERTA" || now > w.closeDue.getTime(),
    },
    {
      key: "fechamento", label: "Fechamento + envio (sex W-2)", when: fmtBR(w.closeDue),
      done: w.status !== "ABERTA",
      late: w.status === "ABERTA" && now > w.closeDue.getTime(),
    },
    {
      key: "despacho", label: "Despacho CD (qui/sex W-1)",
      when: w.dispatchFrom ? `${fmtBR(w.dispatchFrom)} e ${fmtBR(w.dispatchTo ?? w.dispatchFrom)}` : "—",
      done: w.status === "ENVIADA" && false, // despacho é confirmado por guia
    },
    {
      key: "entrega", label: "Entrega fornecedores + consumo",
      when: w.deliveryDate ? fmtBR(w.deliveryDate) : fmtBR(w.startDate),
      done: false,
    },
  ];
}

// A regra de semestre do sistema inteiro (v0.44 — fonte única): 1º semestre
// = fevereiro a julho, 2º = agosto a janeiro. Antes existiam 3 cópias
// divergentes (weeks usava mês 2–7, o cliente usava mês ≤7 e o padrão do
// filtro de Relatórios usava mês ≥8 — em JANEIRO cada uma dizia uma coisa).
// Cliente e servidor importam DAQUI; qualquer ajuste futuro é um lugar só.
export function semesterOf(month: number): 1 | 2 {
  return month >= 2 && month <= 7 ? 1 : 2;
}

// Gera todas as segundas de um intervalo (calendário do ano). v0.44 — opera
// em UTC: datas "puras" do sistema vivem à meia-noite UTC (ver fmtBR) e o
// getDay/setDate LOCAIS deslocavam o dia em servidor fora do fuso UTC — a
// semana podia nascer na domingo/meia-noite-e-um-minuto de outro dia.
export function mondaysOf(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  // alinhar para segunda
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const dow = (d.getUTCDay() + 6) % 7; // 0=segunda
  if (dow !== 0) d.setUTCDate(d.getUTCDate() - dow);
  const end = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  while (d.getTime() <= end) {
    out.push(new Date(d));
    d.setUTCDate(d.getUTCDate() + 7);
  }
  return out;
}
