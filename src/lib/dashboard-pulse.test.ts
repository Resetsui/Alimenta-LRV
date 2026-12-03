import test from "node:test";
import assert from "node:assert/strict";
import {
  classifySchoolStatus,
  computeCycleProgress,
  filterPulseSchools,
  isEntryPendingCheck,
  summarizePulse,
  type SchoolPulseItem,
} from "./dashboard-pulse";

test("isEntryPendingCheck detects missing, divergent, and conference-only entries", () => {
  assert.equal(isEntryPendingCheck({ quantity: 5, quantity2: 5 }), false);
  assert.equal(isEntryPendingCheck({ quantity: 2.25, quantity2: 2.25 }), false);
  assert.equal(isEntryPendingCheck({ quantity: 5, quantity2: null }), true);
  assert.equal(isEntryPendingCheck({ quantity: 5, quantity2: 4 }), true);
  assert.equal(isEntryPendingCheck({ quantity: 0, quantity2: 2 }), true);
  assert.equal(isEntryPendingCheck({ quantity: 0, quantity2: null }), false);
});

test("classifySchoolStatus classifies empty, pending check, and fully checked schools", () => {
  assert.deepEqual(classifySchoolStatus([]), {
    status: "sem_lancamento",
    itens: 0,
    pendentesConf: 0,
  });

  assert.deepEqual(
    classifySchoolStatus([
      { quantity: 10, quantity2: 10 },
      { quantity: 4, quantity2: null },
    ]),
    { status: "pendente_conf", itens: 2, pendentesConf: 1 },
  );

  assert.deepEqual(
    classifySchoolStatus([
      { quantity: 10, quantity2: 10 },
      { quantity: 2.5, quantity2: 2.5 },
    ]),
    { status: "ok", itens: 2, pendentesConf: 0 },
  );
});

test("summarizePulse and filterPulseSchools compute accurate totals and accent-insensitive filters", () => {
  const schools: SchoolPulseItem[] = [
    { id: "1", name: "E.M. Érico Veríssimo", phase: "FUNDAMENTAL", status: "ok", itens: 12, pendentesConf: 0 },
    { id: "2", name: "C.M.E.I. Girassol", phase: "CRECHE", status: "pendente_conf", itens: 8, pendentesConf: 2 },
    { id: "3", name: "E.M. Olavo Bilac", phase: "FUNDAMENTAL", status: "sem_lancamento", itens: 0, pendentesConf: 0 },
    { id: "4", name: "E.M. São Cristóvão", phase: "FUNDAMENTAL", status: "ok", itens: 15, pendentesConf: 0 },
  ];

  const summary = summarizePulse(schools);
  assert.equal(summary.total, 4);
  assert.equal(summary.lancadas, 3);
  assert.equal(summary.conferidas, 2);
  assert.equal(summary.pendentesConf, 1);
  assert.equal(summary.semLancamento, 1);
  assert.equal(summary.pctLancadas, 75);
  assert.equal(summary.pctConferidas, 50);

  assert.equal(filterPulseSchools(schools, "ok").length, 2);
  assert.equal(filterPulseSchools(schools, "todas", "erico").length, 1);
  assert.equal(filterPulseSchools(schools, "todas", "sao cristovao")[0]?.id, "4");
  assert.equal(filterPulseSchools(schools, "pendente_conf", "girassol").length, 1);
});

test("computeCycleProgress maps weekly lifecycle states cleanly", () => {
  assert.equal(computeCycleProgress("ABERTA", null), 25);
  assert.equal(computeCycleProgress("FECHADA", null), 62);
  assert.equal(computeCycleProgress("ENVIADA", 3), 85);
  assert.equal(computeCycleProgress("ENVIADA", 0), 100);
});
