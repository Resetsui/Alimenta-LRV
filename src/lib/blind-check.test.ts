import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyBulkChoice,
  buildDefaultFixes,
  formatQtyDelta,
  getBulkSelectionState,
  partitionCheckResult,
  resolveDifferentChoice,
  resolveOnlyFirstChoice,
  resolveOnlySecondChoice,
  summarizeFixes,
  type CheckResult,
} from "./blind-check";

const sampleResult: CheckResult = {
  ok: true,
  conferidos: 14,
  divergentes: [
    { productId: "p-arroz", name: "Arroz tipo 1", unit: "kg", q1: 10, q2: 8 },
    { productId: "p-feijao", name: "Feijão carioca", unit: "kg", q1: 4.5, q2: 6 },
    { productId: "p-cebola", name: "Cebola", unit: "kg", q1: 0, q2: 3 },
  ],
  faltaram: [
    { productId: "p-oleo", name: "Óleo de soja", unit: "un", q1: 5 },
  ],
};

describe("partitionCheckResult", () => {
  it("separates value conflicts, only-2nd entries, and only-1st entries cleanly", () => {
    const p = partitionCheckResult(sampleResult);
    assert.equal(p.different.length, 2);
    assert.deepEqual(p.different.map((d) => d.productId), ["p-arroz", "p-feijao"]);
    assert.equal(p.onlySecond.length, 1);
    assert.equal(p.onlySecond[0].productId, "p-cebola");
    assert.equal(p.onlyFirst.length, 1);
    assert.equal(p.onlyFirst[0].productId, "p-oleo");
    assert.equal(p.totalPending, 4);
  });
});

describe("buildDefaultFixes", () => {
  it("pre-selects 2nd value for conflicts & only-2nd, and keeps 1st value for only-1st", () => {
    const fixes = buildDefaultFixes(sampleResult);
    assert.deepEqual(fixes, {
      "p-arroz": 8,
      "p-feijao": 6,
      "p-cebola": 3,
      "p-oleo": 5,
    });
  });
});

describe("bulk choice helpers", () => {
  it("updates only conflicting items while preserving only-1st and only-2nd choices", () => {
    const base = buildDefaultFixes(sampleResult);
    const { different } = partitionCheckResult(sampleResult);

    assert.equal(getBulkSelectionState(base, different), "second");

    const allFirst = applyBulkChoice(base, different, "first");
    assert.equal(allFirst["p-arroz"], 10);
    assert.equal(allFirst["p-feijao"], 4.5);
    assert.equal(allFirst["p-cebola"], 3);
    assert.equal(allFirst["p-oleo"], 5);
    assert.equal(getBulkSelectionState(allFirst, different), "first");

    const mixed = { ...allFirst, "p-arroz": 8 };
    assert.equal(getBulkSelectionState(mixed, different), "mixed");
  });
});

describe("formatQtyDelta", () => {
  it("formats positive and negative deltas with pt-BR decimals", () => {
    assert.deepEqual(formatQtyDelta(10, 8), { delta: -2, label: "−2" });
    assert.deepEqual(formatQtyDelta(4.5, 6), { delta: 1.5, label: "+1,5" });
    assert.deepEqual(formatQtyDelta(2, 2.25), { delta: 0.25, label: "+0,25" });
  });
});

describe("summarizeFixes & choice resolvers", () => {
  it("counts kept, removed, and custom values accurately", () => {
    const fixes = {
      "p-arroz": 9, // custom
      "p-feijao": 6, // 2nd
      "p-cebola": 0, // discarded
      "p-oleo": 0, // removed
    };
    assert.deepEqual(summarizeFixes(sampleResult, fixes), {
      totalPending: 4,
      keptCount: 2,
      removedCount: 2,
      customCount: 1,
    });

    assert.equal(resolveDifferentChoice({ q1: 10, q2: 8 }, 10, false), "first");
    assert.equal(resolveDifferentChoice({ q1: 10, q2: 8 }, 8, false), "second");
    assert.equal(resolveDifferentChoice({ q1: 10, q2: 8 }, 9, false), "custom");
    assert.equal(resolveDifferentChoice({ q1: 10, q2: 8 }, 8, true), "custom");

    assert.equal(resolveOnlySecondChoice({ q2: 3 }, 3, false), "include");
    assert.equal(resolveOnlySecondChoice({ q2: 3 }, 0, false), "discard");
    assert.equal(resolveOnlySecondChoice({ q2: 3 }, 2, false), "custom");

    assert.equal(resolveOnlyFirstChoice({ q1: 5 }, 5, false), "keep");
    assert.equal(resolveOnlyFirstChoice({ q1: 5 }, 0, false), "remove");
    assert.equal(resolveOnlyFirstChoice({ q1: 5 }, 4, false), "custom");
  });
});
