import test from "node:test";
import assert from "node:assert/strict";
import { conviteValido, problemaSenha, regrasSenha } from "./senha";

const pessoa = { email: "maria.souza@lrv.mt.gov.br", name: "Maria de Souza" };

test("aceita senha com letra, número e tamanho adequado", () => {
  assert.equal(problemaSenha("Prato#2026", pessoa), null);
  assert.equal(problemaSenha("abcd1234efgh", { email: "x@y.gov.br", name: "Zé" }), null);
});

test("recusa senha curta, sem número ou sem letra", () => {
  assert.match(problemaSenha("Ab1cdef", pessoa)!, /pelo menos 8/);
  assert.match(problemaSenha("abcdefgh", pessoa)!, /letra e um número/);
  assert.match(problemaSenha("123456789", pessoa)!, /letra e um número/);
});

test("recusa senha maior que o limite do bcrypt e valor que não é texto", () => {
  assert.match(problemaSenha("A1" + "x".repeat(80), pessoa)!, /no máximo 72/);
  assert.equal(problemaSenha(undefined as unknown as string, pessoa), "Senha inválida");
});

test("recusa senha igual ou parecida com o e-mail e com o nome", () => {
  // com dígito, para cair na regra "pessoal" e não na de letra e número
  assert.match(problemaSenha("maria.souza2026@lrv.mt.gov.br", pessoa)!, /e-mail ou o seu nome/);
  assert.match(problemaSenha("MariaSouza2026", pessoa)!, /e-mail ou o seu nome/);
  assert.match(problemaSenha("maria.souza2026", pessoa)!, /e-mail ou o seu nome/);
  assert.match(problemaSenha("mariadesouza2026", pessoa)!, /e-mail ou o seu nome/);
  assert.match(problemaSenha("Maria.Souza2026", pessoa)!, /e-mail ou o seu nome/);
});

test("aceita senha que só divide um prenome curto com o usuário", () => {
  // "maria" tem 5 letras: não é a parte completa do e-mail nem o nome inteiro
  assert.equal(problemaSenha("Maria2026xl", pessoa), null);
});

test("recusa senhas óbvias mesmo passando nas outras regras", () => {
  // sem letra: cai antes na regra de letra e número
  assert.match(problemaSenha("12345678", pessoa)!, /letra e um número/);
  assert.match(problemaSenha("Senha123", pessoa)!, /óbvia/);
  assert.match(problemaSenha("alimentacao1", pessoa)!, /óbvia/);
  assert.match(problemaSenha("qwerty123", pessoa)!, /óbvia/);
});

test("regrasSenha devolve as quatro regras na ordem da tela", () => {
  const regras = regrasSenha("Prato#2026", pessoa);
  assert.deepEqual(regras.map((r) => (r.ok ? "ok" : "falha")), ["ok", "ok", "ok", "ok"]);
  const vazias = regrasSenha("", pessoa);
  assert.deepEqual(vazias.map((r) => r.id), ["tamanho", "letraNumero", "pessoal", "comum"]);
  assert.deepEqual(vazias.map((r) => (r.ok ? "ok" : "falha")), ["falha", "falha", "ok", "ok"]);
});

test("conviteValido respeita o prazo", () => {
  const agora = Date.now();
  assert.equal(conviteValido(new Date(agora + 1000), agora), true);
  assert.equal(conviteValido(new Date(agora - 1000), agora), false);
  assert.equal(conviteValido(null, agora), false);
  assert.equal(conviteValido(undefined, agora), false);
});
