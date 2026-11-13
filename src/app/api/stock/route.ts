import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { stockLayers } from "@/lib/estoque";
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
      by: m.createdBy === "sync" ? "Contratos (auto)" : who.get(m.createdBy) ?? m.createdBy,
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
        active: p.active,
        physical: l.physical, committed: l.committed, available: l.available,
        toDispatch: l.committed, // a despachar = comprometido
      };
    });

  // ── v0.24 — recebimentos espelhados (o que foi conferido LÁ) ──────────────
  const [recs, allProducts, syncRow] = await Promise.all([
    db.recebimento.findMany({ orderBy: { updatedAt: "desc" }, take: 120 }),
    db.product.findMany({ select: { id: true, name: true, isStockable: true, active: true } }),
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

// POST — novo movimento (inventário, entrada, perda, baixa, devolução)
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me) && me.role !== "ESTOQUE") {
    return NextResponse.json({ error: "Somente Adm ou estoquista" }, { status: 403 });
  }

  const body = await req.json() as { productId: string; type: string; quantity: number; note?: string; nf?: string; force?: boolean };
  const TYPES = ["INVENTARIO", "ENTRADA", "PERDA", "BAIXA", "DEVOLUCAO"];
  if (!body?.productId || !TYPES.includes(body.type)) {
    return NextResponse.json({ error: "productId e type (INVENTARIO|ENTRADA|PERDA|BAIXA|DEVOLUCAO) obrigatórios" }, { status: 400 });
  }
  const q = Number(body.quantity);
  if (!Number.isFinite(q) || q <= 0) return NextResponse.json({ error: "Quantidade inválida" }, { status: 422 });
  const prod = await db.product.findUnique({ where: { id: body.productId } });
  if (!prod?.isStockable) return NextResponse.json({ error: "Produto não é estocável" }, { status: 422 });

  // v0.17 — inventário repetido em menos de 24h: o sistema DEVOLVE antes de
  // gravar (2ª contagem por engano dobrava o físico — o erro clássico). A UI
  // mostra a confirmação e reenvia com force: true se for contagem nova.
  // v0.53 — a checagem e o create agora são ATÔMICOS: duplo-clique disparava
  // 2 POSTs que passavam AMBOS no findFirst (nenhum inventário ainda) e
  // gravavam 2 inventários — físico dobrado exatamente como o v0.17 dizia
  // combater. Advisory lock por produto serializa os dois POSTs; o 2º já
  // encontra o inventário do 1º e devolve o 409.
  if (body.type === "INVENTARIO" && body.force !== true) {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const lastInv = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"inv:" + body.productId})::bigint)`;
      const existing = await tx.stockMovement.findFirst({
        where: { productId: body.productId, type: "INVENTARIO", createdAt: { gte: since } },
        orderBy: { createdAt: "desc" },
      });
      if (existing) return existing;
      await tx.stockMovement.create({
        data: { productId: body.productId, type: body.type, quantity: q, note: body.note, nf: body.nf, createdBy: me.id },
      });
      return null;
    }, { timeout: 15000, maxWait: 10000 });
    if (lastInv) {
      const quando = lastInv.createdAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })
        + " " + lastInv.createdAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      return NextResponse.json({
        error: `Já existe inventário deste produto nas últimas 24h (${quando} — ${lastInv.quantity} ${prod.unit}). Inventário SOMA ao estoque físico.`,
        code: "INVENTARIO_DUP",
        last: { at: lastInv.createdAt.toISOString(), quantity: lastInv.quantity, unit: prod.unit },
      }, { status: 409 });
    }
  } else {
    await db.stockMovement.create({
      data: { productId: body.productId, type: body.type, quantity: q, note: body.note, nf: body.nf, createdBy: me.id },
    });
  }
  await sign({
    userId: me.id, userName: me.name, action: "ESTOQUE", entity: "produto", entityId: body.productId,
    detail: { tipo: body.type, quantidade: q, nf: body.nf, nota: body.note, produto: prod.name },
  });
  return NextResponse.json({ ok: true });
}
