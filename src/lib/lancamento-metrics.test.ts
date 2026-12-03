import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFuelGauge,
  filterLancamentoProducts,
  summarizeGradeLive,
  type LancamentoProductLike,
} from "./lancamento-metrics";

test("computeFuelGauge classifies idle, healthy, warning, and critical tiers accurately", () => {
  const idle = computeFuelGauge(0, 100);
  assert.equal(idle.tier, "idle");
  assert.equal(idle.fillPct, 0);
  assert.equal(idle.remaining, 100);

  const healthy = computeFuelGauge(40, 100);
  assert.equal(healthy.tier, "healthy");
  assert.equal(healthy.fillPct, 40);
  assert.equal(healthy.remaining, 60);
  assert.equal(healthy.excess, 0);

  const warning = computeFuelGauge(80, 100);
  assert.equal(warning.tier, "warning");
  assert.equal(warning.fillPct, 80);
  assert.equal(warning.remaining, 20);

  const exactLimit = computeFuelGauge(100, 100);
  assert.equal(exactLimit.tier, "warning");
  assert.equal(exactLimit.fillPct, 100);
  assert.equal(exactLimit.excess, 0);

  const critical = computeFuelGauge(125, 100);
  assert.equal(critical.tier, "critical");
  assert.equal(critical.fillPct, 100);
  assert.equal(critical.excess, 25);

  const zeroBal = computeFuelGauge(5, 0);
  assert.equal(zeroBal.tier, "critical");
  assert.equal(zeroBal.excess, 5);
});

test("summarizeGradeLive aggregates filled cells, active items, estimated value, and overages", () => {
  const products: LancamentoProductLike[] = [
    { id: "p1", name: "Arroz Branco", category: "Estocáveis", licitName: null, price: 6.5, balance: 20 },
    { id: "p2", name: "Maçã Gala", category: "Frutas e Polpas", licitName: null, price: 10, balance: 8 },
    { id: "p3", name: "Cenoura", category: "Hortaliças", licitName: null, price: 5, balance: 50 },
  ];
  const map: Record<string, number> = {
    "s1:p1": 10,
    "s2:p1": 5,
    "s1:p2": 9, // exceeds balance 8
  };
  const summary = summarizeGradeLive(products, ["s1", "s2"], (sid, pid) => map[`${sid}:${pid}`] ?? 0);
  assert.equal(summary.filledCells, 3);
  assert.equal(summary.activeProducts, 2);
  assert.equal(summary.estimatedValue, 15 * 6.5 + 9 * 10);
  assert.equal(summary.overBalanceCount, 1);
});

test("filterLancamentoProducts supports accent-insensitive search, category filter, and onlyFilled toggle", () => {
  const products: LancamentoProductLike[] = [
    { id: "p1", name: "Açúcar Cristal", category: "Estocáveis", licitName: "Açúcar branco", price: 5, balance: 100 },
    { id: "p2", name: "Maçã Gala", category: "Frutas e Polpas", licitName: null, price: 10, balance: 50 },
    { id: "p3", name: "Feijão Carioca", category: "Estocáveis", licitName: null, price: 8, balance: 60 },
  ];
  const qty = (sid: string, pid: string) => (sid === "s1" && pid === "p2" ? 4 : 0);

  const byAccent = filterLancamentoProducts(products, {
    search: "acucar",
    category: "TODAS",
    onlyFilled: false,
    schoolIds: ["s1"],
    getLiveQty: qty,
  });
  assert.deepEqual(byAccent.map((p) => p.id), ["p1"]);

  const byCat = filterLancamentoProducts(products, {
    search: "",
    category: "Estocáveis",
    onlyFilled: false,
    schoolIds: ["s1"],
    getLiveQty: qty,
  });
  assert.deepEqual(byCat.map((p) => p.id), ["p1", "p3"]);

  const onlyFilled = filterLancamentoProducts(products, {
    search: "",
    category: "TODAS",
    onlyFilled: true,
    schoolIds: ["s1"],
    getLiveQty: qty,
  });
  assert.deepEqual(onlyFilled.map((p) => p.id), ["p2"]);
});
