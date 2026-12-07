import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { leCorpo, corpoRuim } from "@/lib/body";
import { requireSession, canMoveStock } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { lockStock, stockLayers } from "@/lib/estoque";
import { orderedCategories, catRankFn } from "@/lib/cat-order";
import { resolveUserNames } from "@/lib/usernames";

// /api/stock — estoque do CD (4 camadas) + movimentos + lançamentos do estocista
// v0.16 — produto estocável INATIVO continua aparecendo ENQUANTO tiver saldo
// (físico ou comprometido): o gestor desativa produtos entre licitações para
// limpar a grade de lançamento, mas o CD não pode perder de vista o que ainda
// está na prateleira. Sem saldo nenhum → some da lista (é só ruído).
// v0.24 — mais duas seções, a ponte do contratos (a sincronização puxa):
//   · recebimentos: itens conferidos LÁ (order_items.quantidade_recebida) —
//     de produto estocável viram ENTRADA sozinhos; perecível é "entrega
//     direta" às escolas (sem movimento). Lê do espelho local (Recebimento).
//   · emTransito: pedidos PENDENTE/ENTREGUE com item ainda por receber —
//     "o que o CD espera chegar" (do relatório da última sincronização).
//   · syncAt: quando o espelho foi atualizado pela última vez (selo da tela).
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const products = await db.product.findMany({ where: { isStockable: true } });
  // mesma ordem de categorias do Cadastros e da grade (Setting catOrder)
  const rank = catRankFn(await orderedCategories());
  products.sort((a, b) => rank(a.category) - rank(b.category) || a.name.localeCompare(b.name, "pt-BR"));
  const layers = await stockLayers(products.map((p) => p.id));

  const movements = await db.stockMovement.findMany({
    orderBy: { createdAt: "desc" },
    take: 120,
  });
  // v0.17 — createdBy guarda o ID do usuário (padrão do seed e dos motores);
  // nome resolvido em 1 consulta — antes as RESERVAS mostravam o ID cru na
  // coluna "por" (o motor gravava id, o lançamento manual gravava nome)
  const who = await resolveUserNames(movements.map((m) => m.createdBy));
  const prodsById = new Map(products.map((p) => [p.id, p]));
  // v0.51 — o histórico não perde mais movimento de produto RECLASSIFICADO:
  // a consulta só trazia isStockable e o `if (!p) continue` descartava o
  // movimento de item que deixou de ser estocável (o dado ficava no banco,
  // sumia da lista). Movimento de produto apagado de verdade (cadastro
  // excluído) segue fora — não há nome para mostrar.
  const missingIds = [...new Set(movements.map((m) => m.productId).filter((id) => !prodsById.has(id)))];
  const reclassified = new Map(
    (missingIds.length ? await db.product.findMany({ where: { id: { in: missingIds } } }) : [])
      .map((p) => [p.id, p]),
  );
  const movs = [] as { id: string; type: string; quantity: number; note: string | null; nf: string | null; createdAt: string; product: string; unit: string; by: string }[];
  for (const m of movements) {
    const p = prodsById.get(m.productId) ?? reclassified.get(m.productId);
    if (!p) continue;
    movs.push({
      id: m.id, type: m.type, quantity: m.quantity, note: m.note, nf: m.nf,
      createdAt: m.createdAt.toISOString(), product: p.name, unit: p.unit,
      // v0.24 — movimentos automáticos (createdBy "sync") exibem a origem
      // v0.6.11 — a ponte antiga gravava o usuário logado (tudo virava o nome
      // de quem rodou a sync): nota "Contratos · …" também exibe a origem,
      // mesmo antes de rodar o db-v0611.sql que reatribui de vez
      by: m.createdBy === "sync" || (m.note ?? "").startsWith("Contratos ·")
        ? "Contratos (auto)"
        : who.get(m.createdBy) ?? m.createdBy,
    });
  }

  const temSaldo = (id: string) =>
    Math.abs(layers.get(id)?.physical ?? 0) > 0.0001 || Math.abs(layers.get(id)?.committed ?? 0) > 0.0001;
  const rows = products
    .filter((p) => p.active || temSaldo(p.id))
    .map((p) => {
      const l = layers.get(p.id) ?? { physical: 0, committed: 0, available: 0 };
      return {
        id: p.id, name: p.name, unit: p.unit, category: p.category, licitCode: p.licitCode,
        // v0.64 — marca aprovada aparece na linha da categoria do estoque
        approvedBrand: p.approvedBrand,
        active: p.active,
        physical: l.physical, committed: l.committed, available: l.available,
        // v0.6.12 — "a despachar" é o MESMO valor do comprometido (a reserva só sai
        // quando a guia é confirmada). A coluna duplicada saiu da tabela do saldo;
        // o campo segue no payload para o card "A despachar" (itens com guia pendente).
        toDispatch: l.committed,
      };
    });

  // ── v0.24 — recebimentos espelhados (o que foi conferido LÁ) ──────────────
  // v0.6.11 — só estocável na lista do CD: perecível conferido lá é entrega
  // direta às escolas (não passa pelo CD). O filtro vai NA CONSULTA — depois
  // do take:120 ele esconderia estocáveis antigos atrás do volume de
  // perecíveis (47 × 1720 no banco real).
  const allProducts = await db.product.findMany({ select: { id: true, name: true, isStockable: true, active: true } });
  const stockIds = allProducts.filter((p) => p.isStockable).map((p) => p.id);
  const [recs, syncRow] = await Promise.all([
    stockIds.length
      ? db.recebimento.findMany({ where: { productId: { in: stockIds } }, orderBy: { updatedAt: "desc" }, take: 120 })
      : [],
    db.setting.findUnique({ where: { key: "saldoSync" } }),
  ]);
  const prodAllById = new Map(allProducts.map((p) => [p.id, p]));
  const recebimentos = recs.map((r) => {
    const prod = r.productId ? prodAllById.get(r.productId) : undefined;
    return {
      id: r.id,
      produto: prod?.name ?? r.productName, // nome local quando casou, senão o cru
      casado: !!prod,
      stockable: prod?.isStockable ?? false,
      ativo: prod?.active ?? false,
      fornecedor: r.supplierName,
      quantity: r.quantity,
      enteredQty: r.enteredQty,
      nf: r.nf,
      semana: r.semanaRef,
      entrega: r.deliveryDate ? r.deliveryDate.toISOString() : null,
      status: r.orderStatus,
      at: r.updatedAt.toISOString(),
    };
  });

  // ── v0.24 — em trânsito (do relatório da última sincronização) ────────────
  let emTransito: unknown[] = [];
  let syncAt: string | null = null;
  if (syncRow) {
    try {
      const parsed = JSON.parse(syncRow.value) as { at?: string; emTransito?: unknown[] };
      syncAt = parsed.at ?? null;
      emTransito = Array.isArray(parsed.emTransito) ? parsed.emTransito : [];
    } catch { /* selo antigo/inválido — segue sem as listas */ }
  }

  return NextResponse.json({ products: rows, movements: movs, recebimentos, emTransito, syncAt });
}

// POST — novo movimento avulso (entrada, perda, baixa, devolução)
// v0.56 — o tipo INVENTARIO (que SOMAVA a quantidade ao físico) saiu daqui: a
// contagem de prateleira virou um registro próprio em /api/stock/contagem
// (contado × sistema, histórico e correção explícita). "Inventário" continua
// contando no físico — são os lançamentos antigos e a carga inicial —, só não
// é mais criado por esta rota. Quem tentar recebe a lista de tipos válidos.
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  // v0.56 — Adm, Nutricionista e Estoquista movimentam o CD (a nutricionista
  // passou a ter o dia a dia completo do Adm; usuários seguem só com ele)
  if (!canMoveStock(me)) {
    return NextResponse.json({ error: "Somente Adm, Nutricionista ou estoquista" }, { status: 403 });
  }

  // v0.6.9 — corpo validado (JSON inválido/não-objeto responde 400, não 500)
  const body = (await leCorpo(req)) as { productId: string; type: string; quantity: number; note?: string; nf?: string; force?: boolean } | null;
  if (!body) return corpoRuim();
  const TYPES = ["ENTRADA", "PERDA", "BAIXA", "DEVOLUCAO"];
  if (!body?.productId || !TYPES.includes(body.type)) {
    return NextResponse.json({
      error: "productId e type (ENTRADA|PERDA|BAIXA|DEVOLUCAO) obrigatórios — contagem de prateleira é pelo botão “Contagem física”",
    }, { status: 400 });
  }
  // v0.6.9 — quantidade só como número (ou texto numérico): true virava 1 e "" virava 0
  const rawQ = body.quantity as unknown;
  const q = typeof rawQ === "number" ? rawQ : typeof rawQ === "string" && rawQ.trim() !== "" ? Number(rawQ) : NaN;
  if (!Number.isFinite(q) || q <= 0) return NextResponse.json({ error: "Quantidade inválida" }, { status: 422 });
  const prod = await db.product.findUnique({ where: { id: body.productId } });
  if (!prod?.isStockable) return NextResponse.json({ error: "Produto não é estocável" }, { status: 422 });
  // v0.6.15 — perda/baixa conferem o físico DENTRO da transação, com a trava
  // do produto (lockStock — a mesma da contagem e do ajuste manual). Antes a
  // conferência e a gravação eram duas chamadas soltas: duas pessoas baixando
  // o mesmo item ao mesmo tempo liam as duas o MESMO físico, as duas passavam
  // na conferência e o estoque ficava negativo. Agora a segunda espera a
  // primeira terminar e relê o saldo já atualizado.
  const fisicoRecusado = body.type === "PERDA" || body.type === "BAIXA"
    ? await db.$transaction(async (tx) => {
        await lockStock(tx, prod.id);
        const fisico = (await stockLayers([prod.id], tx)).get(prod.id)?.physical ?? 0;
        if (q > fisico + 0.001) return fisico;
        await tx.stockMovement.create({
          data: { productId: body.productId, type: body.type, quantity: q, note: body.note, nf: body.nf, createdBy: me.id },
        });
        return null;
      })
    : (await db.stockMovement.create({
        data: { productId: body.productId, type: body.type, quantity: q, note: body.note, nf: body.nf, createdBy: me.id },
      }), null);
  if (fisicoRecusado !== null) {
    return NextResponse.json(
      { error: `Saída maior que o estoque físico (${fisicoRecusado} ${prod.unit}) — confira a quantidade; para corrigir o saldo use “Contagem física”`, fisico: fisicoRecusado },
      { status: 422 },
    );
  }
  await sign({
    userId: me.id, userName: me.name, action: "ESTOQUE", entity: "produto", entityId: body.productId,
    detail: { tipo: body.type, quantidade: q, nf: body.nf, nota: body.note, produto: prod.name },
  });
  return NextResponse.json({ ok: true });
}
