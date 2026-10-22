import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { stockLayers } from "@/lib/estoque";
import { orderedCategories, catRankFn } from "@/lib/cat-order";

// /api/stock — estoque do CD (4 camadas) + movimentos + lançamentos do estocista
// v0.16 — produto estocável INATIVO continua aparecendo ENQUANTO tiver saldo
// (físico ou comprometido): o gestor desativa produtos entre licitações para
// limpar a grade de lançamento, mas o CD não pode perder de vista o que ainda
// está na prateleira. Sem saldo nenhum → some da lista (é só ruído).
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
  const prodsById = new Map(products.map((p) => [p.id, p]));
  const movs = [] as { id: string; type: string; quantity: number; note: string | null; nf: string | null; createdAt: string; product: string; unit: string; by: string }[];
  for (const m of movements) {
    const p = prodsById.get(m.productId);
    if (!p) continue;
    movs.push({
      id: m.id, type: m.type, quantity: m.quantity, note: m.note, nf: m.nf,
      createdAt: m.createdAt.toISOString(), product: p.name, unit: p.unit, by: m.createdBy,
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
  return NextResponse.json({ products: rows, movements: movs });
}

// POST — novo movimento (inventário, entrada, perda, baixa, devolução)
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me) && me.role !== "ESTOQUE") {
    return NextResponse.json({ error: "Somente Adm ou estoquista" }, { status: 403 });
  }

  const body = await req.json() as { productId: string; type: string; quantity: number; note?: string; nf?: string };
  const TYPES = ["INVENTARIO", "ENTRADA", "PERDA", "BAIXA", "DEVOLUCAO"];
  if (!body?.productId || !TYPES.includes(body.type)) {
    return NextResponse.json({ error: "productId e type (INVENTARIO|ENTRADA|PERDA|BAIXA|DEVOLUCAO) obrigatórios" }, { status: 400 });
  }
  const q = Number(body.quantity);
  if (!Number.isFinite(q) || q <= 0) return NextResponse.json({ error: "Quantidade inválida" }, { status: 422 });
  const prod = await db.product.findUnique({ where: { id: body.productId } });
  if (!prod?.isStockable) return NextResponse.json({ error: "Produto não é estocável" }, { status: 422 });

  await db.stockMovement.create({
    data: { productId: body.productId, type: body.type, quantity: q, note: body.note, nf: body.nf, createdBy: me.name },
  });
  await sign({
    userId: me.id, userName: me.name, action: "ESTOQUE", entity: "produto", entityId: body.productId,
    detail: { tipo: body.type, quantidade: q, nf: body.nf, nota: body.note, produto: prod.name },
  });
  return NextResponse.json({ ok: true });
}
