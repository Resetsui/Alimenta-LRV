// LRV Alimenta — contagem física do CD (v0.56)
//
// Regras que valem para TODA contagem (a rota /api/stock/contagem só valida a
// entrada e chama o que está aqui):
//
//   · a contagem NÃO mexe no saldo. Ela guarda, por item, o valor contado e a
//     foto do saldo do sistema NO MOMENTO em que o valor foi digitado
//     (físico e comprometido). Diferença = contado − físico da foto;
//   · comparar é sempre com o FÍSICO: o que está na prateleira inclui o que já
//     está reservado para as escolas (comprometido). Por isso a linha mostra o
//     comprometido ao lado — contado abaixo dele é o caso delicado;
//   · corrigir é um passo à parte (só com a contagem CONCLUIDA): aplica a
//     DIFERENÇA achada como AJUSTE_POS/AJUSTE_NEG. Se houve entrada ou despacho
//     depois da contagem, o saldo atual continua valendo e só a diferença é
//     aplicada (contado 4, sistema na contagem 10, sistema agora 15 → 9);
//   · a correção nunca toca no comprometido. Se depois dela o disponível fica
//     negativo (contado menor que o comprometido), nada é aplicado sem a
//     confirmação explícita de quem pediu (confirmNegativo);
//   · item corrigido não é corrigido de novo pela mesma contagem; contagem que
//     já gerou ajuste não volta a ficar em andamento.
//
// Nada aqui importa o client do banco: as funções recebem o `tx` do chamador e
// rodam dentro da transação dele. Os tipos de tela (ContagemView) são
// importados como `import type` pelos componentes — sem levar o banco para o
// navegador.

import { Prisma } from "@prisma/client";
import type { StockCount } from "@prisma/client";
import { stockLayers, applyPhysicalDelta, lockStock, DIFF_EPS, round2, type StockLayer } from "./estoque";

export const CONTAGEM_STATUS_TXT: Record<string, string> = {
  EM_ANDAMENTO: "em andamento",
  CONCLUIDA: "concluída",
  CANCELADA: "cancelada",
};

export interface ContagemItemView {
  productId: string;
  produto: string;
  unit: string;
  category: string;
  contado: number;       // o que foi contado na prateleira
  sistema: number;       // físico do sistema quando o valor foi digitado
  comprometido: number;  // comprometido quando o valor foi digitado
  diferenca: number;     // contado − sistema
  ajustadoPara: number | null; // físico depois da correção (nulo = não corrigido)
  ajustadoEm: string | null;
  ajustadoPor: string | null;
  fisicoAgora: number;        // saldo ATUAL (só no detalhe)
  comprometidoAgora: number;
}

export interface ContagemView {
  id: string;
  number: number;
  status: string;
  note: string | null;
  startedAt: string;
  startedBy: string;
  startedByName: string;
  finishedAt: string | null;
  finishedByName: string | null;
  contados: number;            // itens com valor contado
  divergentes: number;         // contado ≠ sistema
  corrigidos: number;          // divergências já corrigidas
  pendentes: number;           // divergências ainda sem correção
  abaixoDoComprometido: number; // contado menor que o comprometido (caso delicado)
  items?: ContagemItemView[];  // só no detalhe
}

export interface ContagemLista {
  atual: ContagemView | null;   // a que está em andamento (só pode haver uma)
  historico: ContagemView[];    // concluídas e canceladas, da mais recente para a mais antiga
}

export interface AvisoNegativo {
  productId: string;
  produto: string;
  unit: string;
  contado: number;        // valor que o físico vai assumir
  fisicoAntes: number;    // físico agora
  fisicoDepois: number;
  comprometido: number;
  disponivelDepois: number;
}

export interface AjustePlanejado extends AvisoNegativo {
  sistema: number;   // físico do sistema na hora da contagem
  delta: number;     // diferença aplicada (contado − sistema da foto)
  mudou: boolean;    // houve movimento no item depois que ele foi contado
}

interface Totais {
  contados: number; divergentes: number; corrigidos: number; pendentes: number; abaixo: number;
}

const zeros = { physical: 0, committed: 0, available: 0 };

// trava da contagem em si: salva/conclui/cancela/corrige na MESMA contagem não
// intercalam (o número, a situação e os itens são lidos dentro dela)
export const lockContagem = (tx: Prisma.TransactionClient, countId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"contagem:" + countId})::bigint)`;

// totais de cada contagem numa única consulta agregada (o histórico não carrega
// os itens: só o detalhe carrega)
export async function totaisPorContagem(
  client: Prisma.TransactionClient,
  countIds: string[],
): Promise<Map<string, Totais>> {
  if (countIds.length === 0) return new Map();
  const rows = await client.$queryRaw<{ countId: string; contados: number; divergentes: number; corrigidos: number; pendentes: number; abaixo: number }[]>`
    SELECT "countId",
      COUNT(*)::int AS contados,
      COUNT(*) FILTER (WHERE abs("counted" - "systemPhysical") >= ${DIFF_EPS})::int AS divergentes,
      COUNT(*) FILTER (WHERE "adjustedQty" IS NOT NULL)::int AS corrigidos,
      COUNT(*) FILTER (WHERE abs("counted" - "systemPhysical") >= ${DIFF_EPS} AND "adjustedQty" IS NULL)::int AS pendentes,
      COUNT(*) FILTER (WHERE "counted" < "systemCommitted" - ${DIFF_EPS})::int AS abaixo
    FROM "StockCountItem"
    WHERE "countId" IN (${Prisma.join(countIds)})
    GROUP BY "countId"
  `;
  return new Map(rows.map((r) => [r.countId, {
    contados: r.contados, divergentes: r.divergentes, corrigidos: r.corrigidos, pendentes: r.pendentes, abaixo: r.abaixo,
  }]));
}

export function contagemBase(
  count: StockCount,
  nomes: Map<string, string>,
  t?: Totais,
): ContagemView {
  return {
    id: count.id,
    number: count.number,
    status: count.status,
    note: count.note,
    startedAt: count.startedAt.toISOString(),
    startedBy: count.startedBy,
    startedByName: nomes.get(count.startedBy) ?? count.startedBy,
    finishedAt: count.finishedAt?.toISOString() ?? null,
    finishedByName: count.finishedBy ? nomes.get(count.finishedBy) ?? count.finishedBy : null,
    contados: t?.contados ?? 0,
    divergentes: t?.divergentes ?? 0,
    corrigidos: t?.corrigidos ?? 0,
    pendentes: t?.pendentes ?? 0,
    abaixoDoComprometido: t?.abaixo ?? 0,
  };
}

// cabeçalho + itens com o saldo ATUAL de cada produto (é o que a correção vai
// encontrar; "mudou" avisa que houve movimento depois da contagem)
export async function contagemDetalhe(
  client: Prisma.TransactionClient,
  count: StockCount,
  nomes: Map<string, string>,
): Promise<ContagemView> {
  const rows = await client.stockCountItem.findMany({
    where: { countId: count.id },
    orderBy: [{ product: { name: "asc" } }],
    include: { product: { select: { name: true, unit: true, category: true } } },
  });
  const camadas = rows.length
    ? await stockLayers(rows.map((r) => r.productId), client)
    : new Map<string, StockLayer>();
  const totais = await totaisPorContagem(client, [count.id]);
  return {
    ...contagemBase(count, nomes, totais.get(count.id)),
    items: rows.map((r) => {
      const l = camadas.get(r.productId) ?? zeros;
      const fisicoAgora = round2(l.physical);
      return {
        productId: r.productId,
        produto: r.product.name,
        unit: r.product.unit,
        category: r.product.category,
        contado: r.counted,
        sistema: round2(r.systemPhysical),
        comprometido: round2(r.systemCommitted),
        diferenca: round2(r.counted - r.systemPhysical),
        ajustadoPara: r.adjustedQty,
        ajustadoEm: r.adjustedAt?.toISOString() ?? null,
        ajustadoPor: r.adjustedBy,
        fisicoAgora,
        comprometidoAgora: round2(l.committed),
      };
    }),
  };
}

// ─── Correção: levar o físico ao valor contado ──────────────────────────────
// Roda dentro da transação do chamador. Devolve o que aplicar e o que deixaria
// o disponível negativo — neste caso NADA é gravado enquanto o chamador não
// confirmar (confirmNegativo), e a rota devolve 409 para a tela perguntar.
export async function ajustarContagem(
  tx: Prisma.TransactionClient,
  p: {
    count: { id: string; number: number };
    productIds: string[]; // vazio = todas as diferenças ainda sem correção
    userId: string;
    confirmNegativo: boolean;
  },
): Promise<{ aplicados: AjustePlanejado[]; bloqueados: AjustePlanejado[]; semDiferenca: number }> {
  const rows = await tx.stockCountItem.findMany({
    where: {
      countId: p.count.id,
      adjustedQty: null,
      ...(p.productIds.length ? { productId: { in: p.productIds } } : {}),
    },
    include: { product: { select: { name: true, unit: true } } },
  });
  const alvo = rows.filter((r) => Math.abs(r.counted - r.systemPhysical) >= DIFF_EPS);

  // trava por produto, sempre na MESMA ordem (id crescente): duas correções em
  // itens em comum não se travam mutuamente
  for (const pid of [...new Set(alvo.map((r) => r.productId))].sort()) await lockStock(tx, pid);
  const camadas = alvo.length
    ? await stockLayers(alvo.map((r) => r.productId), tx)
    : new Map<string, StockLayer>();

  const plan: AjustePlanejado[] = alvo.map((r) => {
    const l = camadas.get(r.productId) ?? zeros;
    // a diferença é a da CONTAGEM (contado − foto); o físico de agora só diz
    // onde ela cai — movimento posterior à contagem fica de pé
    const delta = round2(r.counted - r.systemPhysical);
    const fisicoAntes = round2(l.physical);
    const fisicoDepois = round2(fisicoAntes + delta);
    return {
      productId: r.productId,
      produto: r.product.name,
      unit: r.product.unit,
      contado: r.counted,
      sistema: round2(r.systemPhysical),
      fisicoAntes,
      fisicoDepois,
      delta,
      comprometido: round2(l.committed),
      disponivelDepois: round2(fisicoDepois - l.committed),
      mudou: Math.abs(l.physical - r.systemPhysical) >= DIFF_EPS,
    };
  });

  const bloqueados = plan.filter((x) => x.disponivelDepois < -DIFF_EPS);
  if (bloqueados.length > 0 && !p.confirmNegativo) {
    return { aplicados: [], bloqueados, semDiferenca: rows.length - alvo.length };
  }

  const agora = new Date();
  for (const [i, x] of plan.entries()) {
    await applyPhysicalDelta(tx, {
      productId: x.productId, delta: x.delta, userId: p.userId, countId: p.count.id,
      note: `Contagem nº ${p.count.number}`,
    });
    await tx.stockCountItem.update({
      where: { id: alvo[i].id },
      data: { adjustedQty: x.fisicoDepois, adjustedAt: agora, adjustedBy: p.userId },
    });
  }
  return { aplicados: plan, bloqueados: [], semDiferenca: rows.length - alvo.length };
}
