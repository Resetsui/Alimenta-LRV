export type StockHealth = "healthy" | "tight" | "empty" | "negative";

export interface StockLayerInput {
  physical: number;
  committed: number;
  toDispatch: number;
  available: number;
}

export interface StockBarSegments {
  /** Percentual (0..100) da barra referente ao saldo livre para novos pedidos */
  availablePct: number;
  /** Percentual (0..100) da barra comprometido em semanas abertas/fechadas */
  committedPct: number;
  /** Percentual (0..100) da barra em guias pendentes de despacho */
  toDispatchPct: number;
  /** Percentual (0..100) de déficit (quando disponível < 0) */
  deficitPct: number;
  /** Classificação de saúde do estoque do item */
  health: StockHealth;
}

/**
 * Calcula a distribuição percentual das 4 camadas do Estoque CD para uma barra
 * empilhada compacta e determinística:
 * - available (livre)
 * - committed (reservado por semanas abertas/fechadas)
 * - toDispatch (guias enviadas aguardando confirmação de saída)
 * - deficit (falta quando available < 0)
 */
export function computeStockBar(input: StockLayerInput): StockBarSegments {
  const availablePos = Math.max(0, input.available);
  const committedPos = Math.max(0, input.committed);
  const toDispatchPos = Math.max(0, input.toDispatch);
  const deficitPos = input.available < 0 ? Math.abs(input.available) : 0;

  let health: StockHealth;
  if (input.available < 0) {
    health = "negative";
  } else if (input.physical <= 0 && input.available === 0) {
    health = "empty";
  } else {
    const reserved = committedPos + toDispatchPos;
    const totalPool = availablePos + reserved;
    health = totalPool > 0 && reserved / totalPool >= 0.7 ? "tight" : "healthy";
  }

  const total = availablePos + committedPos + toDispatchPos + deficitPos;
  if (total <= 0) {
    return {
      availablePct: 0,
      committedPct: 0,
      toDispatchPct: 0,
      deficitPct: 0,
      health,
    };
  }

  const availablePct = Math.round((availablePos / total) * 1000) / 10;
  const committedPct = Math.round((committedPos / total) * 1000) / 10;
  const toDispatchPct = Math.round((toDispatchPos / total) * 1000) / 10;
  const deficitPct = Math.round((deficitPos / total) * 1000) / 10;

  return { availablePct, committedPct, toDispatchPct, deficitPct, health };
}

export interface StockSummaryCounts {
  totalItems: number;
  negativeCount: number;
  tightCount: number;
  emptyCount: number;
  withDispatchCount: number;
}

export function summarizeStockLayers(items: StockLayerInput[]): StockSummaryCounts {
  let negativeCount = 0;
  let tightCount = 0;
  let emptyCount = 0;
  let withDispatchCount = 0;

  for (const item of items) {
    const { health } = computeStockBar(item);
    if (health === "negative") negativeCount++;
    else if (health === "tight") tightCount++;
    else if (health === "empty") emptyCount++;
    if (item.toDispatch > 0) withDispatchCount++;
  }

  return {
    totalItems: items.length,
    negativeCount,
    tightCount,
    emptyCount,
    withDispatchCount,
  };
}
