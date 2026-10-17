import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { stockLayers } from "@/lib/estoque";

// /api/entries — o lançamento (digitação contínua) e a grade de conferência
// GET ?weekId[&schoolId][&matrix=1]
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const schoolId = url.searchParams.get("schoolId");
  const matrix = url.searchParams.get("matrix") === "1";
  if (!weekId) return NextResponse.json({ error: "weekId obrigatório" }, { status: 400 });

  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const products = await db.product.findMany({ where: { active: true } });
  products.sort((a, b) => a.category.localeCompare(b.category) || a.adminOrder - b.adminOrder || a.name.localeCompare(b.name));

  const licits = await db.licitation.findMany({ where: { active: true } });
  const licitByProduct = new Map<string, { balance: number; price: number; licitName: string | null; supplier: string }[]>();
  for (const l of licits) {
    const sup = await db.supplier.findUnique({ where: { id: l.supplierId } });
    const arr = licitByProduct.get(l.productId) ?? [];
    arr.push({ balance: l.balance, price: l.price, licitName: l.licitName, supplier: sup?.name ?? "—" });
    licitByProduct.set(l.productId, arr);
  }
  const licitTotal = (pid: string) => (licitByProduct.get(pid) ?? []).reduce((s, l) => s + l.balance, 0);
  const licitPrice = (pid: string) => {
    const ls = licitByProduct.get(pid) ?? [];
    return ls.length ? ls[0].price : 0;
  };

  const stockIds = products.filter((p) => p.isStockable).map((p) => p.id);
  const layers = await stockLayers(stockIds);

  const productInfo = products.map((p) => {
    const licitsP = licitByProduct.get(p.id) ?? [];
    const priceRef = licitsP.length ? licitsP[0].price : p.price;
    return {
      id: p.id, name: p.name, unit: p.unit, category: p.category, origin: p.origin,
      isStockable: p.isStockable, approvedBrand: p.approvedBrand,
      licitName: licitsP.length ? licitsP[0].licitName : null,
      suppliers: licitsP.map((l) => l.supplier),
      price: priceRef,
      balance: p.isStockable
        ? (layers.get(p.id)?.available ?? 0)
        : licitTotal(p.id),
    };
  });

  const weekEntries = await db.weekEntry.findMany({ where: { weekId } });

  if (matrix) {
    // grade de conferência: todas as escolas lado a lado
    const schools = await db.school.findMany({ where: { active: true }, orderBy: { name: "asc" } });
    const cells: Record<string, Record<string, number>> = {};
    for (const e of weekEntries) {
      (cells[e.schoolId] ??= {})[e.productId] = e.quantity;
    }
    return NextResponse.json({
      week: { id: week.id, label: `Semana ${week.startDate.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}`, status: week.status },
      products: productInfo, schools, cells,
    });
  }

  if (schoolId) {
    const mine = weekEntries.filter((e) => e.schoolId === schoolId);
    const entries: Record<string, { quantity: number; createdBy: string }> = {};
    for (const e of mine) {
      const u = await db.user.findUnique({ where: { id: e.createdBy } });
      entries[e.productId] = { quantity: e.quantity, createdBy: u?.name ?? "?" };
    }
    const school = await db.school.findUnique({ where: { id: schoolId } });
    return NextResponse.json({
      week: { id: week.id, label: `Semana ${week.startDate.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}`, status: week.status },
      school, products: productInfo, entries,
    });
  }

  return NextResponse.json({ products: productInfo, total: weekEntries.length });
}

// POST — upsert de UM item (auto-save ao sair do campo). quantity 0 = apagar.
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = await req.json() as { weekId: string; schoolId: string; productId: string; quantity: number };
  if (!body?.weekId || !body?.schoolId || !body?.productId) {
    return NextResponse.json({ error: "weekId, schoolId e productId obrigatórios" }, { status: 400 });
  }
  const week = await db.week.findUnique({ where: { id: body.weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
  if (week.status !== "ABERTA") {
    return NextResponse.json({ error: "Semana fechada — reabra para editar (ou use lançamento extra)" }, { status: 409 });
  }
  const q = Number(body.quantity);
  if (!Number.isFinite(q) || q < 0) return NextResponse.json({ error: "Quantidade inválida" }, { status: 422 });

  if (q === 0) {
    await db.weekEntry.deleteMany({ where: { weekId: body.weekId, schoolId: body.schoolId, productId: body.productId } });
    return NextResponse.json({ ok: true, deleted: true });
  }

  const existing = await db.weekEntry.findUnique({
    where: { weekId_schoolId_productId: { weekId: body.weekId, schoolId: body.schoolId, productId: body.productId } },
  });
  if (existing) {
    await db.weekEntry.update({
      where: { id: existing.id },
      data: { quantity: q, updatedBy: me.name },
    });
  } else {
    await db.weekEntry.create({
      data: { weekId: body.weekId, schoolId: body.schoolId, productId: body.productId, quantity: q, createdBy: me.name },
    });
  }
  return NextResponse.json({ ok: true, quantity: q });
}
