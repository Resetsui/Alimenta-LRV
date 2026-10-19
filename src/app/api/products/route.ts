import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";

// /api/products — catálogo (produto × item de licitação separados — junção, não posição)
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const products = await db.product.findMany({ orderBy: { name: "asc" } });
  const licits = await db.licitation.findMany({ where: { active: true }, include: { supplier: true } });
  const licitsByProduct = new Map<string, typeof licits>();
  for (const l of licits) {
    const arr = licitsByProduct.get(l.productId) ?? [];
    arr.push(l);
    licitsByProduct.set(l.productId, arr);
  }
  return NextResponse.json({
    products: products.map((p) => ({
      ...p,
      licitations: (licitsByProduct.get(p.id) ?? []).map((l) => ({
        id: l.id, supplier: l.supplier.name, supplierId: l.supplierId, isAF: l.supplier.isAF,
        licitName: l.licitName, price: l.price, price2: l.price2, balance: l.balance, capacity: l.capacity,
      })),
    })),
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as Record<string, unknown>;
  if (!b?.name || !b?.unit || !b?.category) return NextResponse.json({ error: "name, unit, category obrigatórios" }, { status: 422 });
  const p = await db.product.create({ data: b as never });
  await sign({ userId: me.id, userName: me.name, action: "CREATE", entity: "produto", entityId: p.id, detail: { nome: b.name } });
  return NextResponse.json({ ok: true, id: p.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as Record<string, unknown>;
  if (!b?.id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const { id, ...rest } = b as { id: string };

  // reordenar (setinha ↑/↓): troca adminOrder com o vizinho
  if (b.move === "up" || b.move === "down") {
    const all = await db.product.findMany({ where: { active: true }, orderBy: { adminOrder: "asc" } });
    const idx = all.findIndex((x) => x.id === id);
    const swapIdx = b.move === "up" ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= all.length) return NextResponse.json({ error: "Fora do alcance" }, { status: 422 });
    const a = all[idx], c = all[swapIdx];
    await db.product.update({ where: { id: a.id }, data: { adminOrder: c.adminOrder } });
    await db.product.update({ where: { id: c.id }, data: { adminOrder: a.adminOrder } });
    await sign({ userId: me.id, userName: me.name, action: "REORDENAR", entity: "produto", entityId: id, detail: { produto: a.name, direção: b.move } });
    return NextResponse.json({ ok: true });
  }

  const p = await db.product.update({ where: { id }, data: rest as never });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "produto", entityId: id, detail: { ...rest } });
  return NextResponse.json({ ok: true, active: p.active });
}
