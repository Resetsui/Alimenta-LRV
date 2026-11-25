// LRV Alimenta — UMA receita de "custo estimado" (v0.44). Antes eram 3: a
// grade do lançamento usava a média das licitações do 1º semestre (ignorava
// o price2), o relatório usava a média por semestre e o pedido impresso /
// bandeja usavam o preço do próprio fornecedor — a MESMA semana dava totais
// diferentes em cada tela. A partir daqui, qualquer que seja a tela:
//
//   1. preço licitado DO PRÓPRIO fornecedor naquele semestre — quando o
//      contexto TEM fornecedor (pedido impresso, bandeja do contratos);
//   2. MÉDIA das licitações ativas do produto naquele semestre — quando o
//      contexto não tem fornecedor (grade do lançamento, relatórios);
//   3. preço de REFERÊNCIA do cadastro no semestre (price/price2) — quando
//      não há licitação ativa com preço.
//
// O semestre é sempre o da SEMANA (Week.semester — regra única do
// calendar.ts: fev–jul = 1º, ago–jan = 2º), nunca "o semestre da primeira
// semana do período". Documento por fornecedor pode diferir do agregado —
// isso é informação real (o preço DELE ≠ média), não bug de fórmula.
//
// v0.44 (M2): dinheiro saiu de Float para Decimal(12,2) no banco — o Prisma
// devolve objeto Decimal. Toda conta e todo JSON usam number; os helpers
// toNum/toNumOrNull fazem a conversão nas bordas (APIs que respondem ao
// navegador e cálculos).

export interface PriceLike {
  price: number;
  price2?: number | null;
}

export const toNum = (v: unknown): number => (v == null ? 0 : Number(v));
export const toNumOrNull = (v: unknown): number | null => (v == null ? null : Number(v));

// Decimal do Prisma (ou qualquer {price, price2}) → objeto de números
export function plainPrice(x: { price: unknown; price2?: unknown }): PriceLike {
  return { price: toNum(x.price), price2: toNumOrNull(x.price2) };
}

// preço licitado no semestre (2º sem sem price2 cai no 1º — cadastro antigo
// só tinha um preço; idem para o preço de referência do produto)
// v0.49 — price2 = 0 é "não tem" (`??` tratava 0 como válido: item licitado
// salvado com 0 no 2º sem SUMIA da média (o filtro >0 cortava depois) e o
// fallback do cadastro virava R$ 0). Idem price no 1º sem.
export function licitPrice(l: PriceLike, semester: number): number {
  return semester === 2 ? (l.price2 || l.price) : (l.price || l.price2 || 0);
}

// média das licitações ativas (>0) no semestre; sem licitação com preço →
// preço de referência do cadastro no semestre
export function estimateRef(licits: PriceLike[], ref: PriceLike, semester: number): number {
  const vals = licits.map((l) => licitPrice(l, semester)).filter((v) => v > 0);
  if (vals.length > 0) return vals.reduce((a, b) => a + b, 0) / vals.length;
  return licitPrice(ref, semester);
}
