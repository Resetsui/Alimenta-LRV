// v0.6.8 — itens do contratos que o gestor tirou de propósito do catálogo.
//
// "Quando eu excluo um produto que vem importado do contrato ele fica voltando"
// — por quê: a sincronização casa só com produto ATIVO e cria tudo o que
// existe LÁ e não casa aqui. O gestor inativa (ou exclui) o importado → na
// corrida seguinte o item não casa com ninguém → NASCE de novo com o nome cru
// (é o caso dos 5 "CARGA DE GAS ENGARRAFADO P45" do backup de 02/12).
//
// Regra gravada aqui: nome normalizado do item do contratos que NÃO pode
// nascer como produto de novo. A sync só consulta esta lista quando o item
// NÃO casou com nenhum produto ativo (casou → o vínculo é legítimo e a lista
// é ignorada; é o que deixa o gestor reativar/renomear sem "des-ignorar").
// Gravado por: exclusão e inativação de produto com item de fornecedor
// (/api/products), mescla (nome cru descartado) e reset de testes. Reverter é
// pela aba Vínculos (bloco "Ignorados do contratos").
// Valor: [{ n: <nome normalizado>, nome: <nome cru> }].
// Imports relativos: a lib é usada também por scripts fora do Next (bun).
import { db } from "./db";
import { norm } from "./slug";

export const IGNORADOS_KEY = "contratoIgnorados";
export interface Ignorado { n: string; nome: string }

export function parseIgnorados(value: string | null | undefined): Ignorado[] {
  if (!value) return [];
  try {
    const v: unknown = JSON.parse(value);
    if (!Array.isArray(v)) return [];
    return v.filter(
      (x): x is Ignorado =>
        !!x && typeof x === "object" && typeof (x as Ignorado).n === "string" && typeof (x as Ignorado).nome === "string",
    );
  } catch {
    return []; // valor corrompido = lista vazia; a próxima gravação regrava
  }
}

export async function lerIgnorados(): Promise<Ignorado[]> {
  const row = await db.setting.findUnique({ where: { key: IGNORADOS_KEY } });
  return parseIgnorados(row?.value);
}

export async function salvarIgnorados(lista: Ignorado[]): Promise<void> {
  await db.setting.upsert({
    where: { key: IGNORADOS_KEY },
    update: { value: JSON.stringify(lista) },
    create: { key: IGNORADOS_KEY, value: JSON.stringify(lista) },
  });
}

// acrescenta nomes crus (sem repetir pelo norm); devolve a lista final
export async function ignorarDoContrato(nomes: (string | null | undefined)[]): Promise<Ignorado[]> {
  const atuais = await lerIgnorados();
  const vistos = new Set(atuais.map((i) => i.n));
  const novos: Ignorado[] = [];
  for (const nome of nomes) {
    if (!nome) continue;
    const n = norm(nome);
    if (!n || vistos.has(n)) continue;
    vistos.add(n);
    novos.push({ n, nome });
  }
  if (novos.length === 0) return atuais;
  const lista = [...atuais, ...novos];
  await salvarIgnorados(lista);
  return lista;
}

export async function desIgnorarDoContrato(n: string): Promise<Ignorado[]> {
  const lista = (await lerIgnorados()).filter((i) => i.n !== n);
  await salvarIgnorados(lista);
  return lista;
}
