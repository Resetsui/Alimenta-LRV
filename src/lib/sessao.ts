// v0.6.15 — sessão: decisões puras (sem React, sem banco) compartilhadas pelo
// servidor (lib/auth.ts) e pela tela (store/app-store.ts).

// Veredito de uma sessão (o que está no cookie) contra a conta no banco. É a
// MESMA regra para as rotas (requireSession) e para a sessão que a tela
// consulta (/api/auth/session): as duas precisam concordar. Antes só as rotas
// conferiam a conta — com o acesso redefinido ou a conta desativada, a tela
// continuava "logada", a primeira chamada recebia 401 e a aba ficava
// recarregando em loop sem nunca chegar à tela de entrada.
//   "viva"     — sessão normal: é a senha com que a pessoa entrou que vigora
//   "pendente" — entrou sem senha (só o cadastro da senha atende; se a senha
//                já foi cadastrada em outra janela, é essa rota quem dá 409)
//   "morta"    — a sessão não vale mais (conta desativada/excluída, acesso
//                redefinido ou senha trocada depois deste login)
export type VereditoSessao = "viva" | "pendente" | "morta";
export function vereditoSessao(c: {
  contaExiste: boolean;
  ativa: boolean;
  pendenteNaConta: boolean;
  pendenteNaSessao: boolean;
  senhaEmConta: number;
  senhaEmSessao: number;
}): VereditoSessao {
  if (!c.contaExiste || !c.ativa) return "morta";
  if (c.pendenteNaSessao) return "pendente";
  // a conta voltou a aguardar a senha (Adm redefiniu o acesso) ou a senha
  // vigente não é a que valia neste login (Adm trocou, ou a própria pessoa
  // cadastrou em outra sessão): a sessão não vale mais
  if (c.pendenteNaConta) return "morta";
  return c.senhaEmConta === c.senhaEmSessao ? "viva" : "morta";
}

// O que a tela faz quando uma chamada recebe 401 (sessão inválida):
//   "recarregar" — primeira vez nesta página: vai para /?sessao=expirada; a
//                  página recarrega, a sessão volta vazia e a entrada aparece
//   "nada"        — já mandou recarregar nesta mesma página (outras chamadas
//                  que falharam juntas não precisam repetir)
//   "encerrar"    — a página acabou de ser recarregada por um 401 e o 401
//                  voltou: é loop. Encerra a sessão (signOut) para a aba
//                  parar na tela de entrada em vez de recarregar sem pará-la
export type Decisao401 = "recarregar" | "nada" | "encerrar";
export const RECARGA_401_MS = 15000;
export function decisao401(c: { jaRecarregouNestaPagina: boolean; ultimaRecargaEm: number; agora: number }): Decisao401 {
  if (c.jaRecarregouNestaPagina) return "nada";
  if (c.agora - c.ultimaRecargaEm < RECARGA_401_MS) return "encerrar";
  return "recarregar";
}
