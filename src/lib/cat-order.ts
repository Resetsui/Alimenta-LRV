import { db } from "@/lib/db";

// Ordem das categorias — guardada na tabela Setting (chave "catOrder") como
// array JSON de nomes. Vale em TODO o sistema: grade de lançamento, estoque
// CD, relatórios e a lista de Cadastros (a mesma ordem que o Adm vê, é a que
// sai no papel). Categorias novas (que ainda não estão na lista) aparecem no
// fim, em ordem alfabética — nunca quebram a lista salva.
export const CAT_ORDER_KEY = "catOrder";

// lê a ordem salva ([] = nenhuma salva ainda → tudo em A→Z)
export async function getCatOrder(): Promise<string[]> {
  const row = await db.setting.findUnique({ where: { key: CAT_ORDER_KEY } });
  if (!row) return [];
  try {
    const v = JSON.parse(row.value) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function saveCatOrder(list: string[]): Promise<void> {
  const value = JSON.stringify(list);
  await db.setting.upsert({
    where: { key: CAT_ORDER_KEY },
    update: { value },
    create: { key: CAT_ORDER_KEY, value },
  });
}

// categorias efetivas: as conhecidas na ordem salva + as desconhecidas no fim (A→Z)
export function applyCatOrder(all: string[], saved: string[]): string[] {
  const inAll = new Set(all);
  const known = saved.filter((c) => inAll.has(c));
  const knownSet = new Set(known);
  const unknown = all.filter((c) => !knownSet.has(c)).sort((a, b) => a.localeCompare(b, "pt-BR"));
  return [...known, ...unknown];
}

// lista completa de categorias do catálogo na ordem efetiva
export async function orderedCategories(): Promise<string[]> {
  const [saved, rows] = await Promise.all([
    getCatOrder(),
    db.product.findMany({ select: { category: true }, distinct: ["category"] }),
  ]);
  return applyCatOrder(rows.map((r) => r.category), saved);
}

// comparador de rank p/ ordenar produtos: categoria na ordem salva → 0..n;
// desconhecida → 100000 (fim). Empate resolve quem chamar (adminOrder, valor…).
export function catRankFn(order: string[]): (cat: string) => number {
  const rank = new Map(order.map((c, i) => [c, i]));
  return (cat: string) => rank.get(cat) ?? 100000;
}
