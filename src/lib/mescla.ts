// v0.6.8 — mesclar gêmeos de produto (o "Azeite de dendê (200ml)" cadastrado
// à mão × o "AZEITE DE DENDÊ EXTRAVIRGEM" que veio do contratos).
//
// MANTER fica; REMOVER sai. O que o REMOVER tinha de vínculo vai para o
// MANTER: cada item de fornecedor muda de produto LEVANDO o nome cru no
// licitName — é ele que casa com o contratos, então a sync passa a atualizar
// o MANTER e o REMOVER não "volta" (antes: excluía o importado e ele nascia
// de novo na corrida seguinte, porque o contrato ainda tinha o item).
//
// Estoque físico (movimentos) e o espelho de recebimentos acompanham o
// produto que fica; CD, código e marca são herdados quando o MANTER não tem.
// O REMOVER é EXCLUÍDO quando não tem histórico operacional (lançamento,
// encaixe, contagem, pedido, guia); se tem, é INATIVADO — o histórico
// continua apontando para ele e a FK do banco agradece.
//
// Fuse (mesmo fornecedor nos dois lados): fica UM item de fornecedor — com o
// nome cru do MANTER. Quando os dois tinham nome cru DIFERENTE, o do REMOVER
// perde a casa (`nomesDescartados`) e a sync o recriaria como produto: o
// chamador o grava em contratoIgnorados (lib/contract-ignorados) DEPOIS da
// transação commitar.
//
// Usado pela aba Vínculos (POST /api/vinculos acao=mesclar) e pelo reset de
// testes (prisma/reset-testes.ts) — uma implementação só. `client` opcional:
// dentro da transação de quem chama (reset); sem ele, transação própria.
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { norm } from "./slug";

export interface MesclaResultado {
  manter: string;
  remover: string;
  itensMovidos: number; // itens de fornecedor que mudaram para o MANTER
  itensFundidos: number; // mesmo fornecedor nos dois → ficou o do MANTER com o nome cru
  movimentos: number; // movimentos de estoque que acompanharam o MANTER
  recebimentos: number; // espelho de recebimentos que acompanhou o MANTER
  excluido: boolean; // false = REMOVER inativado (tinha histórico)
  nomesDescartados: string[]; // nomes crus do contratos que ficaram sem casa (fuse)
}

export async function mesclarProdutos(
  manterId: string,
  removerId: string,
  client?: Prisma.TransactionClient,
): Promise<MesclaResultado> {
  if (client) return corpo(client, manterId, removerId);
  return db.$transaction((tx) => corpo(tx, manterId, removerId), { timeout: 30000, maxWait: 15000 });
}

async function corpo(tx: Prisma.TransactionClient, manterId: string, removerId: string): Promise<MesclaResultado> {
  const [manter, remover] = await Promise.all([
    tx.product.findUnique({ where: { id: manterId } }),
    tx.product.findUnique({ where: { id: removerId } }),
  ]);
  if (!manter || !remover) throw new Error("Produto não encontrado");
  if (manter.id === remover.id) throw new Error("Mesmo produto");

  const [entries, fits, counts, orderItems, guideItems] = await Promise.all([
    tx.weekEntry.count({ where: { productId: remover.id } }),
    tx.fit.count({ where: { productId: remover.id } }),
    tx.stockCountItem.count({ where: { productId: remover.id } }),
    tx.supplierOrderItem.count({ where: { productId: remover.id } }),
    tx.dispatchGuideItem.count({ where: { productId: remover.id } }),
  ]);
  const historico = entries + fits + counts + orderItems + guideItems;

  const lics = await tx.licitation.findMany({ where: { productId: remover.id } });
  let itensMovidos = 0;
  let itensFundidos = 0;
  const nomesDescartados: string[] = [];
  for (const l of lics) {
    const gemelo = await tx.licitation.findUnique({
      where: { productId_supplierId: { productId: manter.id, supplierId: l.supplierId } },
    });
    if (gemelo) {
      // mesmo fornecedor nos dois: fica o item do MANTER, herdando o nome
      // cru do REMOVER quando o dele estava vazio (unique produto+fornecedor)
      await tx.licitation.update({
        where: { id: gemelo.id },
        data: { licitName: gemelo.licitName ?? l.licitName, active: gemelo.active || l.active },
      });
      await tx.licitation.delete({ where: { id: l.id } });
      itensFundidos++;
      if (gemelo.licitName && l.licitName && norm(gemelo.licitName) !== norm(l.licitName)) nomesDescartados.push(l.licitName);
    } else {
      await tx.licitation.update({ where: { id: l.id }, data: { productId: manter.id } });
      itensMovidos++;
    }
  }
  const movs = await tx.stockMovement.updateMany({ where: { productId: remover.id }, data: { productId: manter.id } });
  const recs = await tx.recebimento.updateMany({ where: { productId: remover.id }, data: { productId: manter.id } });
  await tx.product.update({
    where: { id: manter.id },
    data: {
      isStockable: manter.isStockable || remover.isStockable,
      licitCode: manter.licitCode ?? remover.licitCode,
      approvedBrand: manter.approvedBrand ?? remover.approvedBrand,
    },
  });
  if (historico > 0) await tx.product.update({ where: { id: remover.id }, data: { active: false } });
  else await tx.product.delete({ where: { id: remover.id } });
  return {
    manter: manter.name, remover: remover.name,
    itensMovidos, itensFundidos,
    movimentos: movs.count, recebimentos: recs.count,
    excluido: historico === 0,
    nomesDescartados,
  };
}
