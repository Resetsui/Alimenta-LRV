import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";

// /api/products — catálogo (produto × item de licitação separados — junção, não posição)
// A ordem que importa é a DENTRO da categoria (é ela que aparece na grade de
// lançamento e nos impressos): category → adminOrder → name. O Cadastros mostra
// exatamente essa ordem, e as setinhas ↑/↓ trocam o produto de lugar com o
// vizinho DA MESMA categoria — assim o clique sempre reflete na tela.
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const products = await db.product.findMany({ orderBy: [{ adminOrder: "asc" }, { name: "asc" }] });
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
  const name = String(b?.name ?? "").trim();
  const unit = String(b?.unit ?? "").trim();
  const category = String(b?.category ?? "").trim();
  if (!name || !unit || !category) return NextResponse.json({ error: "name, unit, category obrigatórios" }, { status: 422 });
  // nasce no FIM da própria categoria (a ordem dentro dela é a que vale)
  const last = await db.product.findFirst({
    where: { category }, orderBy: { adminOrder: "desc" }, select: { adminOrder: true },
  });
  const p = await db.product.create({
    data: {
      name, unit, category,
      origin: b?.origin === "AF" ? "AF" : "MERCADO",
      isStockable: Boolean(b?.isStockable ?? false),
      adminOrder: (last?.adminOrder ?? -1) + 1,
      approvedBrand: typeof b?.approvedBrand === "string" && b.approvedBrand.trim() ? b.approvedBrand.trim() : null,
      licitCode: typeof b?.licitCode === "string" && b.licitCode.trim() ? b.licitCode.trim() : null,
      price: Number(b?.price ?? 0) || 0,
      price2: b?.price2 === null || b?.price2 === undefined || b?.price2 === "" ? null : Number(b.price2) || null,
    },
  });
  await sign({ userId: me.id, userName: me.name, action: "CREATE", entity: "produto", entityId: p.id, detail: { nome: name } });
  return NextResponse.json({ ok: true, id: p.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as { id: string; [k: string]: unknown };
  if (!b?.id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const { id, ...rest } = b;

  // reordenar (setinha ↑/↓): troca com o vizinho DA MESMA categoria.
  // Normaliza a sequência da categoria antes (0..n-1) — cura empates de
  // adminOrder (produtos antigos criados com 0) e garante que o swap sempre
  // muda a ordem de verdade.
  if (b.move === "up" || b.move === "down") {
    const prod = await db.product.findUnique({ where: { id } });
    if (!prod) return NextResponse.json({ error: "Produto não encontrado" }, { status: 404 });
    const sibs = await db.product.findMany({
      where: { category: prod.category, active: true },
      orderBy: [{ adminOrder: "asc" }, { name: "asc" }],
    });
    const idx = sibs.findIndex((x) => x.id === id);
    const swapIdx = b.move === "up" ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sibs.length) return NextResponse.json({ error: "Fora do alcance" }, { status: 422 });
    const seq = sibs.map((x) => x.id);
    [seq[idx], seq[swapIdx]] = [seq[swapIdx], seq[idx]];
    await db.$transaction(seq.map((pid, i) => db.product.update({ where: { id: pid }, data: { adminOrder: i } })));
    await sign({ userId: me.id, userName: me.name, action: "REORDENAR", entity: "produto", entityId: id, detail: { produto: prod.name, direção: b.move } });
    return NextResponse.json({ ok: true });
  }

  // troca de categoria → produto vai para o fim da categoria nova
  if (typeof rest.category === "string" && rest.category) {
    const current = await db.product.findUnique({ where: { id }, select: { category: true } });
    if (current && current.category !== rest.category) {
      const last = await db.product.findFirst({
        where: { category: rest.category }, orderBy: { adminOrder: "desc" }, select: { adminOrder: true },
      });
      rest.adminOrder = (last?.adminOrder ?? -1) + 1;
    }
  }

  if (rest.price2 === "") rest.price2 = null;
  const p = await db.product.update({ where: { id }, data: rest as never });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "produto", entityId: id, detail: { ...rest } });
  return NextResponse.json({ ok: true, active: p.active });
}
