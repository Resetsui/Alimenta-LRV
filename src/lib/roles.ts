// LRV Alimenta — papéis e o que cada um pode fazer (v0.56)
//
//   ADMIN    — tudo, INCLUSIVE gestão de usuários (contas e atribuição de
//              escolas por usuário) e o backup completo (leva as senhas
//              criptografadas — é o plano B do sistema)
//   NUTRI    — o mesmo dia a dia do Adm: abrir/fechar/reabrir semana,
//              distribuição, pedidos, guias, bandeja do contratos, cadastros
//              (escolas, produtos, fornecedores, calendário) e estoque do CD.
//              A única diferença: NÃO mexe em usuários.
//   ESTOQUE  — lançamento/conferência das escolas + os movimentos do CD
//              (entrada, perda, devolução, contagem, ajuste) e o despacho
//
// Módulo SEM import de banco: pode ser importado por componentes de cliente
// ("use client") e pelas rotas de API (através do re-export em lib/auth).

export type Role = "ADMIN" | "NUTRI" | "ESTOQUE";

export const ROLE_LABEL: Record<string, string> = {
  ADMIN: "Administrador",
  NUTRI: "Nutricionista",
  ESTOQUE: "Estoquista",
};

type RoleHolder = { role?: string | null } | null | undefined;

// SOMENTE Adm: gestão de usuários e backup. Não troque por isGestor.
export function isAdmin(u: RoleHolder): boolean {
  return u?.role === "ADMIN";
}

// "gestor" = Adm + Nutricionista — todo o dia a dia do sistema, menos usuários.
// Fechar/reabrir semana, distribuir, pedidos, guias, bandeja, cadastros e
// as correções de estoque passam por aqui.
export function isGestor(u: RoleHolder): boolean {
  return u?.role === "ADMIN" || u?.role === "NUTRI";
}

// quem grava movimento de estoque e confirma despacho físico: gestor + estoquista
export function canMoveStock(u: RoleHolder): boolean {
  return isGestor(u) || u?.role === "ESTOQUE";
}
