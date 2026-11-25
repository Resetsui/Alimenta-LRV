import { db } from "./db";

// LRV Alimenta — v0.17
//
// Padronização de autoria: createdBy / checkedBy / confirmedBy / updatedBy
// guardam o ID do usuário (o mesmo que o seed e os motores de estoque já
// gravavam). Linhas antigas do app guardavam o NOME — a resolução abaixo é
// tolerante: o que for ID vira nome na saída; o que não bater com nenhum
// usuário (nome antigo, texto livre) volta exatamente como veio.
//
// Uma única consulta por requisição — substitui o findUnique por item (N+1)
// que a rota de lançamento fazia (e que exibia "?" para quem digitou pelo app).
export async function resolveUserNames(values: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(values.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  const byId = new Map(users.map((u) => [u.id, u.name]));
  return new Map(ids.map((v) => [v, byId.get(v) ?? v]));
}
