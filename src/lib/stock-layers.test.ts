import test from "node:test";
import assert from "node:assert/strict";
import { computeStockBar, summarizeStockLayers } from "./stock-layers";

test("computeStockBar handles healthy stock with available, committed and toDispatch", () => {
  const res = computeStockBar({ physical: 100, committed: 20, toDispatch: 10, available: 70 });
  assert.equal(res.health, "healthy");
  assert.equal(res.availablePct, 70);
  assert.equal(res.committedPct, 20);
  assert.equal(res.toDispatchPct, 10);
  assert.equal(res.deficitPct, 0);
});

test("computeStockBar classifies tight stock when reserved >= 70%", () => {
  const res = computeStockBar({ physical: 100, committed: 60, toDispatch: 20, available: 20 });
  assert.equal(res.health, "tight");
  assert.equal(res.availablePct, 20);
  assert.equal(res.committedPct, 60);
  assert.equal(res.toDispatchPct, 20);
});

test("computeStockBar flags negative deficit cleanly", () => {
  const res = computeStockBar({ physical: 10, committed: 30, toDispatch: 0, available: -20 });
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
    { physical: 100, committed: 10, toDispatch: 5, available: 85 },
    { physical: 20, committed: 35, toDispatch: 0, available: -15 },
    { physical: 50, committed: 40, toDispatch: 5, available: 5 },
    { physical: 0, committed: 0, toDispatch: 0, available: 0 },
  ]);
  assert.equal(summary.totalItems, 4);
  assert.equal(summary.negativeCount, 1);
  assert.equal(summary.tightCount, 1);
  assert.equal(summary.emptyCount, 1);
  assert.equal(summary.withDispatchCount, 2);
});
