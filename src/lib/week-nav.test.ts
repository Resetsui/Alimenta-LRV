import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { adjacentWeeks, cycleStageState, groupWeeksByMonth, monthNamePt } from "./week-nav";

const SAMPLE = [
  { id: "w1", startDate: "2026-10-12T00:00:00.000Z", monthIndex: 10 },
  { id: "w2", startDate: "2026-10-19T00:00:00.000Z", monthIndex: 10 },
  { id: "w3", startDate: "2026-11-02T00:00:00.000Z", monthIndex: 11 },
  { id: "w4", startDate: "2026-12-07T00:00:00.000Z", monthIndex: 12 },
];

describe("week-nav helpers", () => {
  it("groups weeks chronologically by Portuguese month name", () => {
    const groups = groupWeeksByMonth(SAMPLE);
    assert.equal(groups.length, 3);
    assert.equal(groups[0].monthLabel, "Outubro");
    assert.deepEqual(groups[0].weeks.map((w) => w.id), ["w1", "w2"]);
    assert.equal(groups[1].monthLabel, "Novembro");
    assert.equal(groups[2].monthLabel, "Dezembro");
    assert.equal(monthNamePt(1), "Janeiro");
    assert.equal(monthNamePt(99), "Outros");
  });

  it("computes previous and next weeks cleanly including edge boundaries", () => {
    const first = adjacentWeeks(SAMPLE, "w1");
    assert.equal(first.prev, null);
    assert.equal(first.next?.id, "w2");
    assert.equal(first.index, 0);

    const mid = adjacentWeeks(SAMPLE, "w2");
    assert.equal(mid.prev?.id, "w1");
    assert.equal(mid.next?.id, "w3");

    const last = adjacentWeeks(SAMPLE, "w4");
    assert.equal(last.prev?.id, "w3");
    assert.equal(last.next, null);

    const missing = adjacentWeeks(SAMPLE, "unknown");
    assert.equal(missing.prev, null);
    assert.equal(missing.next, null);
    assert.equal(missing.index, -1);
  });

  it("maps week status to weekly cycle stage progress states", () => {
    assert.equal(cycleStageState("lancamento", "ABERTA"), "ready");
    assert.equal(cycleStageState("distribuicao", "ABERTA"), "pending");
    assert.equal(cycleStageState("impressos", "ABERTA"), "pending");

    assert.equal(cycleStageState("lancamento", "FECHADA"), "done");
    assert.equal(cycleStageState("distribuicao", "FECHADA"), "ready");
    assert.equal(cycleStageState("impressos", "FECHADA"), "pending");

    assert.equal(cycleStageState("lancamento", "ENVIADA"), "done");
    assert.equal(cycleStageState("distribuicao", "ENVIADA"), "done");
    assert.equal(cycleStageState("impressos", "ENVIADA"), "done");
  });
});
