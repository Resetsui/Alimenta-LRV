import test from "node:test";
import assert from "node:assert/strict";
import { computeStockBar, summarizeStockLayers } from "./stock-layers";

// v0.6.12 — a barra é a composição do FÍSICO (livre + comprometido = físico
// quando não há déficit) e "A despachar" saiu do cálculo: a API manda o mesmo
// valor de committed, que antes entrava DUAS vezes (e o "Reserva alta" ≥70%
// disparava antes da hora). O campo toDispatch continua no payload para o
// card "A despachar" (itens com guia pendente) — e os testes provam que a
// barra o IGNORA.

test("computeStockBar ignores toDispatch and bars compose the physical stock", () => {
  const res = computeStockBar({ physical: 100, committed: 20, toDispatch: 20, available: 80 });
  assert.equal(res.health, "healthy");
  assert.equal(res.availablePct, 80);
  assert.equal(res.committedPct, 20);
  assert.equal(res.deficitPct, 0);
  assert.equal(res.availablePct + res.committedPct, 100);
});

test("computeStockBar classifies tight stock when committed >= 70% of the pool", () => {
  const res = computeStockBar({ physical: 100, committed: 60, toDispatch: 60, available: 20 });
  assert.equal(res.health, "tight"); // 60/(20+60) = 75% ≥ 70%
  assert.equal(res.availablePct, 25); // 20/80
  assert.equal(res.committedPct, 75); // 60/80
});

test("computeStockBar flags negative deficit cleanly", () => {
  const res = computeStockBar({ physical: 10, committed: 30, toDispatch: 30, available: -20 });
  assert.equal(res.health, "negative");
  assert.equal(res.availablePct, 0);
  assert.equal(res.committedPct, 60);
  assert.equal(res.deficitPct, 40);
});

test("computeStockBar handles zeroed empty item without NaN", () => {
  const res = computeStockBar({ physical: 0, committed: 0, toDispatch: 0, available: 0 });
  assert.equal(res.health, "empty");
  assert.equal(res.availablePct, 0);
  assert.equal(res.deficitPct, 0);
});

test("summarizeStockLayers aggregates counts across catalog", () => {
  const summary = summarizeStockLayers([
    { physical: 100, committed: 10, toDispatch: 10, available: 85 },
    { physical: 20, committed: 35, toDispatch: 35, available: -15 },
    { physical: 50, committed: 40, toDispatch: 40, available: 5 },
    { physical: 0, committed: 0, toDispatch: 0, available: 0 },
  ]);
  assert.equal(summary.totalItems, 4);
  assert.equal(summary.negativeCount, 1);
  assert.equal(summary.tightCount, 1);
  assert.equal(summary.emptyCount, 1);
  // o card "A despachar" conta itens com reserva pendente (toDispatch = committed
  // na produção): itens 1, 2 e 3 — inclusive o de disponível negativo, que ainda
  // tem guia a sair
  assert.equal(summary.withDispatchCount, 3);
});
