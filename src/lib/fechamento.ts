import { db } from "./db";
import { stockLayers } from "./estoque";

// ─────────────────────────────────────────────────────────────────────────────
// LRV Alimenta — Checagem de fechamento (v0.2)
//
// O bug v0.1: a semana fechava sem nenhum aviso mesmo com itens acima do saldo
// ou escolas sem lançar — o admin só descobria o erro na distribuição e tinha
// que reabrir para investigar. Agora o fechamento mostra TUDO antes de fechar:
//
//   ⚠ déficit de estocável     total pedido > disponível do CD
//   ⚠ déficit de fornecedor    total pedido > soma dos saldos empenhados
//   ⚠ sem licitação ativa      perecível pedido sem fornecedor com saldo
//   ℹ escolas sem lançamento   unidades sem nenhum item na semana
// ─────────────────────────────────────────────────────────────────────────────

export interface CloseDeficit {
  productId: string; name: string; unit: string; isStockable: boolean;
  total: number; balance: number; deficit: number;
}
export interface CloseSchoolGap { schoolId: string; name: string }
export interface CloseSchoolCheck {
  schoolId: string; name: string; itens: number; conferidos: number; divergentes: number; naoConferidos: number;
}
export interface CloseCheck {
  deficits: CloseDeficit[];
  semLicitacao: CloseDeficit[];
  escolasSemLancamento: CloseSchoolGap[];
  escolasNaoConferidas: CloseSchoolCheck[];
  escolasComLancamento: number;
  itens: number;
  warnings: number; // déficits + sem licitação (o que merece ⚠ vermelho)
}

export async function closeCheck(weekId: string): Promise<CloseCheck> {
  const entries = await db.weekEntry.findMany({
    where: { weekId },
    include: { product: { select: { id: true, name: true, unit: true, isStockable: true } } },
  });

  // total por produto
  const byProduct = new Map<string, { total: number; name: string; unit: string; isStockable: boolean }>();
  for (const e of entries) {
    const cur = byProduct.get(e.productId) ?? {
      total: 0, name: e.product.name, unit: e.product.unit, isStockable: e.product.isStockable,
    };
    cur.total += e.quantity;
    byProduct.set(e.productId, cur);
  }

  // estocáveis: saldo = disponível do CD (físico − comprometido)
  const stockableIds = [...byProduct.entries()].filter(([, p]) => p.isStockable).map(([id]) => id);
  const layers = await stockLayers(stockableIds);

  // fornecedor-direto: saldo = soma dos saldos empenhados das licitações ativas
  const directIds = [...byProduct.entries()].filter(([, p]) => !p.isStockable).map(([id]) => id);
  const licits = directIds.length
    ? await db.licitation.findMany({ where: { productId: { in: directIds }, active: true } })
    : [];
  const licitSum = new Map<string, number>();
  for (const l of licits) licitSum.set(l.productId, (licitSum.get(l.productId) ?? 0) + l.balance);

  const deficits: CloseDeficit[] = [];
  const semLicitacao: CloseDeficit[] = [];
  for (const [productId, p] of byProduct) {
    if (p.isStockable) {
      const available = layers.get(productId)?.available ?? 0;
      if (p.total > available + 0.001) {
        deficits.push({
          productId, name: p.name, unit: p.unit, isStockable: true,
          total: p.total, balance: available, deficit: p.total - available,
        });
      }
    } else {
      const balance = licitSum.get(productId) ?? 0;
      if (balance <= 0.001) {
        semLicitacao.push({
          productId, name: p.name, unit: p.unit, isStockable: false,
          total: p.total, balance: 0, deficit: p.total,
        });
      } else if (p.total > balance + 0.001) {
        deficits.push({
          productId, name: p.name, unit: p.unit, isStockable: false,
          total: p.total, balance, deficit: p.total - balance,
        });
      }
    }
  }
  deficits.sort((a, b) => b.deficit - a.deficit);
  semLicitacao.sort((a, b) => b.deficit - a.deficit);

  // escolas sem lançamento
  const schoolsWithEntries = new Set(entries.map((e) => e.schoolId));
  const allSchools = await db.school.findMany({ where: { active: true }, select: { id: true, name: true } });
  const escolasSemLancamento = allSchools
    .filter((s) => !schoolsWithEntries.has(s.id))
    .map((s) => ({ schoolId: s.id, name: s.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // conferência cega (v0.4): quem lançou mas ainda não fez a 2ª digitação — ou tem divergência aberta
  const schoolName = new Map(allSchools.map((s) => [s.id, s.name]));
  const bySchoolCheck = new Map<string, { itens: number; conferidos: number; divergentes: number; naoConferidos: number }>();
  for (const e of entries) {
    const cur = bySchoolCheck.get(e.schoolId) ?? { itens: 0, conferidos: 0, divergentes: 0, naoConferidos: 0 };
    if (e.quantity > 0) {
      cur.itens++;
      if (e.quantity2 === null || e.quantity2 === undefined) cur.naoConferidos++;
      else if (Math.abs(e.quantity2 - e.quantity) < 0.001) cur.conferidos++;
      else cur.divergentes++;
    }
    bySchoolCheck.set(e.schoolId, cur);
  }
  const escolasNaoConferidas: CloseSchoolCheck[] = [...bySchoolCheck.entries()]
    .filter(([, c]) => c.divergentes > 0 || c.naoConferidos > 0)
    .map(([id, c]) => ({ schoolId: id, name: schoolName.get(id) ?? "—", ...c }))
    .sort((a, b) => (b.divergentes - a.divergentes) || (b.naoConferidos - a.naoConferidos) || a.name.localeCompare(b.name));

  return {
    deficits,
    semLicitacao,
    escolasSemLancamento,
    escolasNaoConferidas,
    escolasComLancamento: schoolsWithEntries.size,
    itens: entries.length,
    warnings: deficits.length + semLicitacao.length,
  };
}
