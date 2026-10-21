import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { confirmGuideStock, supplementStock } from "@/lib/estoque";
import { fmtBR } from "@/lib/calendar";

// /api/guides — guias de despacho do CD (2 vias) + confirmação + suplemento
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const guides = await db.dispatchGuide.findMany({ where: { weekId } });
  const items = await db.dispatchGuideItem.findMany({ where: { guideId: { in: guides.map((g) => g.id) } } });
  const schools = await db.school.findMany();
  const products = await db.product.findMany();
  const prodById = new Map(products.map((p) => [p.id, p]));
  const schoolById = new Map(schools.map((s) => [s.id, s]));

  const out = guides
    .sort((a, b) => a.number - b.number)
    .map((g) => ({
      id: g.id, number: g.number, school: schoolById.get(g.schoolId)?.name ?? "?",
      schoolId: g.schoolId, route: g.route, isSupplement: g.isSupplement, reason: g.reason,
      generatedAt: g.generatedAt.toISOString(), confirmedAt: g.confirmedAt?.toISOString() ?? null,
      confirmedBy: g.confirmedBy,
      contactName: schoolById.get(g.schoolId)?.contactName ?? null,
      items: items.filter((i) => i.guideId === g.id).map((i) => ({
        productId: i.productId, product: prodById.get(i.productId)?.name ?? "?",
        licitCode: prodById.get(i.productId)?.licitCode ?? null,
        approvedBrand: prodById.get(i.productId)?.approvedBrand ?? null,
        quantity: i.quantity, unit: i.unit,
      })),
    }));

  return NextResponse.json({
    week: { id: week.id, label: `Semana ${fmtBR(week.startDate)}`, status: week.status, dispatchFrom: week.dispatchFrom, dispatchTo: week.dispatchTo },
    guides: out,
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = await req.json() as {
    action: string; guideId?: string; guideIds?: string[];
    weekId?: string; schoolId?: string; items?: { productId: string; quantity: number }[]; reason?: string;
  };

  // Confirmar despacho físico (estocista/admin) — baixa o estoque
  if (body.action === "confirm" && body.guideId) {
    if (!isAdmin(me) && me.role !== "ESTOQUE") {
      return NextResponse.json({ error: "Somente admin ou estocista confirma despacho" }, { status: 403 });
    }
    const guide = await db.dispatchGuide.findUnique({ where: { id: body.guideId }, include: { items: true, week: true } });
    if (!guide) return NextResponse.json({ error: "Guia inexistente" }, { status: 404 });
    if (guide.confirmedAt) return NextResponse.json({ error: "Guia já confirmada" }, { status: 409 });
    await confirmGuideStock(guide.id, me.name);
    await db.dispatchGuide.update({
      where: { id: guide.id },
      data: { confirmedAt: new Date(), confirmedBy: me.name },
    });
    await sign({
      userId: me.id, userName: me.name, action: "DESPACHAR", entity: "guia", entityId: guide.id,
      detail: { numero: guide.number, escola: guide.schoolId, itens: guide.items.length, semana: fmtBR(guide.week.startDate) },
    });
    return NextResponse.json({ ok: true });
  }

  // Despachar em LOTE (rota inteira em 1 clique) — mesma baixa da confirmação
  // individual, guia por guia. Pula silenciosamente as já despachadas e as
  // suplementares (estas baixam o estoque na própria criação — confirmar
  // de novo seria baixa dupla).
  if (body.action === "confirm-batch" && Array.isArray(body.guideIds)) {
    if (!isAdmin(me) && me.role !== "ESTOQUE") {
      return NextResponse.json({ error: "Somente admin ou estocista confirma despacho" }, { status: 403 });
    }
    let count = 0;
    for (const id of body.guideIds) {
      const guide = await db.dispatchGuide.findUnique({ where: { id }, include: { items: true, week: true } });
      if (!guide || guide.confirmedAt || guide.isSupplement) continue;
      await confirmGuideStock(guide.id, me.name);
      await db.dispatchGuide.update({
        where: { id: guide.id },
        data: { confirmedAt: new Date(), confirmedBy: me.name },
      });
      await sign({
        userId: me.id, userName: me.name, action: "DESPACHAR", entity: "guia", entityId: guide.id,
        detail: { numero: guide.number, escola: guide.schoolId, itens: guide.items.length, semana: fmtBR(guide.week.startDate), lote: true },
      });
      count++;
    }
    return NextResponse.json({ ok: true, count });
  }

  // Lançamento extra pós-despacho (guia suplementar) — só acréscimo, com motivo
  if (body.action === "supplement" && body.weekId && body.schoolId && Array.isArray(body.items)) {
    if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin lança extra" }, { status: 403 });
    if (!body.reason || body.reason.trim().length < 3) {
      return NextResponse.json({ error: "Motivo obrigatório" }, { status: 422 });
    }
    const week = await db.week.findUnique({ where: { id: body.weekId } });
    if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    if (week.status !== "ENVIADA") {
      return NextResponse.json({ error: "Lançamento extra só existe em semana enviada — reabra e edite normalmente" }, { status: 409 });
    }
    if (body.items.length === 0) return NextResponse.json({ error: "Itens vazios" }, { status: 422 });

    const products = await db.product.findMany({ where: { id: { in: body.items.map((i) => i.productId) } } });
    const school = await db.school.findUnique({ where: { id: body.schoolId } });
    if (!school) return NextResponse.json({ error: "Escola inexistente" }, { status: 404 });

    const maxNum = await db.dispatchGuide.findFirst({ where: { weekId: body.weekId }, orderBy: { number: "desc" } });
    // Nasce CONFIRMADA: a baixa do estoque acontece agora, na própria criação
    // (supplementStock abaixo) — não há um 2º momento de despacho físico, e o
    // botão "confirmar" nem deve aparecer para ela (seria baixa dupla).
    const guide = await db.dispatchGuide.create({
      data: {
        weekId: body.weekId, schoolId: body.schoolId, number: (maxNum?.number ?? 0) + 1,
        isSupplement: true, reason: body.reason, route: school.route ?? null,
        confirmedAt: new Date(), confirmedBy: me.name,
      },
    });
    for (const it of body.items) {
      const p = products.find((x) => x.id === it.productId);
      if (!p || !p.isStockable) continue;
      if (!(it.quantity > 0)) continue;
      await db.dispatchGuideItem.create({
        data: { guideId: guide.id, productId: it.productId, quantity: it.quantity, unit: p.unit },
      });
    }
    await supplementStock(body.weekId, body.schoolId, body.items, me.name, body.reason);
    await sign({
      userId: me.id, userName: me.name, action: "SUPLEMENTO", entity: "guia", entityId: guide.id,
      reason: body.reason,
      detail: { escola: school.name, itens: body.items.length, semana: fmtBR(week.startDate) },
    });
    return NextResponse.json({ ok: true, guideId: guide.id });
  }

  return NextResponse.json({ error: "Ação desconhecida" }, { status: 400 });
}
