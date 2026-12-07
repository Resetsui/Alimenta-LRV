import test from "node:test";
import assert from "node:assert/strict";
import { celulasAlteradas, rebaseQty, somasForaDaGrade } from "./grade-live";

const grade = ["escA", "escB"];

test("rebaseQty troca o que o servidor confirmou e preserva gravação em voo", () => {
  const anterior = { escA: { p1: 10, p2: 5 }, escB: { p1: 3 } };
  const proximo = { escA: { p1: 12, p2: 5 }, escB: { p1: 3, p3: 8 }, escC: { p9: 40 } };
  // a pessoa gravou 99 em escA:p2 e a resposta ainda não voltou
  const q = { "escA:p1": 10, "escA:p2": 99, "escB:p1": 3 };

  const out = rebaseQty(q, anterior, proximo, grade);

  assert.equal(out["escA:p1"], 12, "valor confirmado acompanha o servidor");
  assert.equal(out["escA:p2"], 99, "gravação em voo não é sobrescrita");
  assert.equal(out["escB:p1"], 3);
  assert.equal(out["escB:p3"], 8, "item novo lançado por outra pessoa entra na grade");
  assert.equal("escC:p9" in out, false, "escola fora da grade não entra");
});

test("rebaseQty apaga da grade o item que outra pessoa zerou", () => {
  const anterior = { escA: { p1: 10 } };
  const proximo: { [k: string]: { [k: string]: number } } = { escA: {} };
  const out = rebaseQty({ "escA:p1": 10 }, anterior, proximo, grade);
  assert.equal("escA:p1" in out, false);
});

test("rebaseQty devolve uma gravação em voo mesmo quando o servidor ainda tem o valor antigo", () => {
  const anterior = { escA: { p1: 10 } };
  const proximo = { escA: { p1: 10 } };
  const out = rebaseQty({ "escA:p1": 10 }, anterior, proximo, grade);
  assert.deepEqual(out, { "escA:p1": 10 });
});

test("celulasAlteradas lista só o que mudou nas escolas da grade", () => {
  const anterior = { escA: { p1: 10, p2: 5 }, escB: { p1: 3 }, escC: { p1: 1 } };
  const proximo = { escA: { p1: 12, p2: 5 }, escB: { p1: 0 }, escC: { p1: 50 } };
  const mudou = celulasAlteradas(anterior, proximo, [...grade, "escC"], (k) => k === "escC:p1");
  assert.deepEqual(mudou, ["escA:p1", "escB:p1"]);
});

test("celulasAlteradas devolve lista vazia quando nada mudou", () => {
  const c = { escA: { p1: 10 } };
  assert.deepEqual(celulasAlteradas(c, { escA: { p1: 10 } }, grade), []);
});

test("somasForaDaGrade soma as escolas que não estão na grade", () => {
  const cells = { escA: { p1: 10 }, escB: { p1: 4, p2: 2 }, escC: { p1: 30, p2: 1 }, escD: { p1: 5 } };
  const fora = somasForaDaGrade(cells, grade);
  assert.deepEqual(fora.get("p1"), { qty: 35, escolas: 2 });
  assert.deepEqual(fora.get("p2"), { qty: 1, escolas: 1 });
  assert.equal(fora.has("p3"), false);
});

test("somasForaDaGrade ignora quantidade zero e negativa", () => {
  const fora = somasForaDaGrade({ escC: { p1: 0, p2: -3, p3: 7 } }, grade);
  assert.equal(fora.has("p1"), false);
  assert.equal(fora.has("p2"), false);
  assert.deepEqual(fora.get("p3"), { qty: 7, escolas: 1 });
});
