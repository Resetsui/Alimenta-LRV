import test from "node:test";
import assert from "node:assert/strict";
import { decisao401, RECARGA_401_MS, vereditoSessao } from "./sessao";

const viva = {
  contaExiste: true,
  ativa: true,
  pendenteNaConta: false,
  pendenteNaSessao: false,
  senhaEmConta: 1000,
  senhaEmSessao: 1000,
};

test("sessão com a senha que vale no banco continua viva", () => {
  assert.equal(vereditoSessao(viva), "viva");
});

test("conta desativada ou excluída derruba a sessão", () => {
  assert.equal(vereditoSessao({ ...viva, ativa: false }), "morta");
  assert.equal(vereditoSessao({ ...viva, contaExiste: false, ativa: false }), "morta");
});

test("acesso redefinido pelo Adm (conta voltou a aguardar senha) derruba a sessão normal", () => {
  assert.equal(vereditoSessao({ ...viva, pendenteNaConta: true }), "morta");
});

test("senha trocada depois do login derruba a sessão; conta antiga sem marca também é viva", () => {
  assert.equal(vereditoSessao({ ...viva, senhaEmConta: 2000 }), "morta");
  assert.equal(vereditoSessao({ ...viva, senhaEmConta: 0, senhaEmSessao: 0 }), "viva");
});

test("sessão de primeiro acesso segue pendente enquanto a conta aguarda a senha", () => {
  assert.equal(vereditoSessao({ ...viva, pendenteNaConta: true, pendenteNaSessao: true }), "pendente");
});

test("sessão pendente cuja senha já foi cadastrada em outra janela não vira sessão normal", () => {
  // continua "pendente": só o cadastro da senha atende, e é ele quem responde 409
  assert.equal(vereditoSessao({ ...viva, pendenteNaSessao: true }), "pendente");
});

test("sessão pendente de conta desativada não vale", () => {
  assert.equal(vereditoSessao({ ...viva, pendenteNaConta: true, pendenteNaSessao: true, ativa: false }), "morta");
});

test("primeiro 401 da página manda recarregar para a tela de entrada", () => {
  assert.equal(decisao401({ jaRecarregouNestaPagina: false, ultimaRecargaEm: 0, agora: 500000 }), "recarregar");
  assert.equal(
    decisao401({ jaRecarregouNestaPagina: false, ultimaRecargaEm: 500000 - RECARGA_401_MS, agora: 500000 }),
    "recarregar",
  );
});

test("401 que chegou junto com outro não repete a recarga", () => {
  assert.equal(decisao401({ jaRecarregouNestaPagina: true, ultimaRecargaEm: 0, agora: 500000 }), "nada");
});

test("401 logo depois da recarga (loop) encerra a sessão em vez de recarregar de novo", () => {
  assert.equal(decisao401({ jaRecarregouNestaPagina: false, ultimaRecargaEm: 500000 - 500, agora: 500000 }), "encerrar");
  assert.equal(
    decisao401({ jaRecarregouNestaPagina: false, ultimaRecargaEm: 500000 - RECARGA_401_MS + 1, agora: 500000 }),
    "encerrar",
  );
});
