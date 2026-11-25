import { db } from "./db";
import { stockLayers } from "./estoque";
import type { Prisma } from "@prisma/client";

// ─────────────────────────────────────────────────────────────────────────────
// LRV Alimenta — Checagem de fechamento (v0.2 · v0.6.1)
//
// O bug v0.1: a semana fechava sem nenhum aviso mesmo com itens acima do saldo
// ou escolas sem lançar — o admin só descobria o erro na distribuição e tinha
// que reabrir para investigar. Agora o fechamento mostra TUDO antes de fechar:
//
//   ⚠ déficit de estocável     total pedido > disponível do CD
//   ⚠ déficit de fornecedor    total pedido > soma dos saldos empenhados — com
//                              saldo 0 (empenho ainda não saiu) é AVISO, não
//                              trava: o pedido sai na distribuição com aviso
//   ⚠ sem licitação ativa      perecível pedido sem NENHUM fornecedor licitado
//                              (esses sim não geram pedido na distribuição)
//   ⚠ escolas não conferidas   lançaram mas não fizeram a 2ª digitação (v0.6.1:
//                              passa a TRAVAR o fechamento — regra do gestor)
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

export async function closeCheck(
  weekId: string,
  // v0.49 — client opcional: o fechamento re-roda a checagem DENTRO da
  // transação (depois da trava advisory) — checar fora era TOCTOU: uma 2ª
  // digitação podia nascer entre o clique e o close.
  client: Prisma.TransactionClient = db,
): Promise<CloseCheck> {
  const entries = await client.weekEntry.findMany({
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
  const layers = await stockLayers(stockableIds, client);

  // fornecedor-direto: saldo = soma dos saldos empenhados das licitações ativas
  // v0.6.1 — licitHas distingue "sem fornecedor licitado" (não gera pedido) de
  // "tem fornecedor, saldo 0" (empenho pendente — só aviso, a distribuição gera
  // o pedido com os sliders livres)
  const directIds = [...byProduct.entries()].filter(([, p]) => !p.isStockable).map(([id]) => id);
  // v0.16 — item licitado de fornecedor INATIVO não conta (fornecedor
  // inativado sai da checagem e da distribuição, sem quebrar o histórico)
  // v0.51 — CRÍTICO: lê pelo MESMO client da transação. A v0.49 moveu esta
  // checagem para DENTRO do $transaction do fechamento mas esta consulta
  // ficou no cliente global (db): em produção (connection_limit=1 na Vercel)
  // a transação segura a única conexão e esta linha esperava uma segunda
  // → pool_timeout (10s) → P2024 → o fechamento da semana caía com 500.
  // No dev (limite 3) funcionava — por isso passou nos testes da v0.49/50.
  const licits = directIds.length
    ? await client.licitation.findMany({
        where: { productId: { in: directIds }, active: true, supplier: { active: true } },
      })
    : [];
  const licitSum = new Map<string, number>();
  const licitHas = new Set<string>();
  for (const l of licits) {
    licitSum.set(l.productId, (licitSum.get(l.productId) ?? 0) + l.balance);
    licitHas.add(l.productId);
  }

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
    } else if (!licitHas.has(productId)) {
      // sem NENHUM fornecedor licitado ativo — de verdade não gera pedido
      semLicitacao.push({
        productId, name: p.name, unit: p.unit, isStockable: false,
        total: p.total, balance: 0, deficit: p.total,
      });
    } else {
      // tem fornecedor licitado (saldo pode ser 0 — empenho pendente):
      // só aviso, nunca trava — a distribuição gera o pedido com aviso
      const balance = licitSum.get(productId) ?? 0;
      if (p.total > balance + 0.001) {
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
  // v0.46 — lançamento REAL (quantity > 0): linhas que só existem como
  // artefato da 2ª digitação (quantity 0, "digitado só na conferência") não
  // contam como lançamento — antes a escola aparecia como "lançou" no resumo
  // do fechamento e o painel dizia "0 escolas sem lançar" sem ninguém ter
  // digitado a 1ª (as pendências do painel e o fechamento discordavam).
  const schoolsWithEntries = new Set(entries.filter((e) => e.quantity > 0).map((e) => e.schoolId));
  const allSchools = await client.school.findMany({
    where: { active: true },
    select: { id: true, name: true, isProduction: true },
  });
  // v0.49 — padaria/produção (isProduction) não lança: saía TODA semana na
  // pendência "escolas sem lançamento" e dessensibilizava o aviso de verdade.
  // A base de "quem deve lançar" passa a ser a escola de alimentação mesmo.
  const launchable = allSchools.filter((s) => !s.isProduction);
  const escolasSemLancamento = launchable
    .filter((s) => !schoolsWithEntries.has(s.id))
    .map((s) => ({ schoolId: s.id, name: s.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // conferência cega (v0.4): quem lançou mas ainda não fez a 2ª digitação — ou tem divergência aberta
  // v0.6.1 — esse bloco passa a TRAVAR o fechamento (antes era só lembrete)
  const schoolName = new Map(allSchools.map((s) => [s.id, s.name]));
  const bySchoolCheck = new Map<string, { itens: number; conferidos: number; divergentes: number; naoConferidos: number }>();
  for (const e of entries) {
    const cur = bySchoolCheck.get(e.schoolId) ?? { itens: 0, conferidos: 0, divergentes: 0, naoConferidos: 0 };
    if (e.quantity > 0) {
      cur.itens++;
      if (e.quantity2 === null || e.quantity2 === undefined) cur.naoConferidos++;
      else if (Math.abs(e.quantity2 - e.quantity) < 0.001) cur.conferidos++;
      else cur.divergentes++;
    } else if (e.quantity2 != null && e.quantity2 > 0) {
      // "só na 2ª" (1ª = 0): divergência aberta — mesma regra que a tela usa
      cur.divergentes++;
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
    escolasComLancamento: launchable.filter((s) => schoolsWithEntries.has(s.id)).length,
    itens: entries.length,
    warnings: deficits.length + semLicitacao.length,
  };
}
