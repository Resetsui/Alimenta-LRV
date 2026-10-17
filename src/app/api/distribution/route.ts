import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { suggestPlan, applyPlan, type ApplyFitPlan } from "@/lib/distribuicao";
import { stockLayers } from "@/lib/estoque";
import { fmtBR } from "@/lib/calendar";

// /api/distribution — GET sugestão (cotas + rodízio) | POST confirma (apply)
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const plan = await suggestPlan(weekId);

  // estocáveis da semana (informativo — vão na guia do CD, sem escolha de fornecedor)
  const stockEntries = await db.weekEntry.findMany({
    where: { weekId, product: { isStockable: true } },
    include: { product: true },
  });
  const stockIds = stockEntries.map((e) => e.productId);
  const uniqueIds = [...new Set(stockIds)];
  const layers = await stockLayers(uniqueIds);
  const stockTotal = new Map<string, number>();
  for (const e of stockEntries) stockTotal.set(e.productId, (stockTotal.get(e.productId) ?? 0) + e.quantity);
  const estocaveis = uniqueIds.map((pid) => {
    const e = stockEntries.find((x) => x.productId === pid)!;
    return {
      productId: pid, name: e.product.name, unit: e.product.unit,
      total: stockTotal.get(pid) ?? 0,
      available: layers.get(pid)?.available ?? 0,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const confirmedGuides = await db.dispatchGuide.count({ where: { weekId, confirmedAt: { not: null } } });
  const existingFits = await db.fit.findMany({ where: { weekId } });

  return NextResponse.json({
    week: {
      id: week.id, label: `Semana ${fmtBR(week.startDate)}`, status: week.status,
      dispatchFrom: week.dispatchFrom, dispatchTo: week.dispatchTo, deliveryDate: week.deliveryDate,
    },
    pereciveis: plan,
    estocaveis,
    jaDistribuido: existingFits.length > 0,
    guiasConfirmadas: confirmedGuides,
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin distribui" }, { status: 403 });

  const body = await req.json() as { weekId: string; plans: ApplyFitPlan[] };
  if (!body?.weekId || !Array.isArray(body.plans)) {
    return NextResponse.json({ error: "weekId e plans obrigatórios" }, { status: 400 });
  }
  const week = await db.week.findUnique({ where: { id: body.weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
  if (week.status === "ABERTA") {
    return NextResponse.json({ error: "Feche a semana antes de distribuir" }, { status: 409 });
  }
  const confirmed = await db.dispatchGuide.count({ where: { weekId: body.weekId, confirmedAt: { not: null } } });
  if (confirmed > 0) {
    return NextResponse.json({ error: "Semana já despachada — use lançamento extra (suplemento)" }, { status: 409 });
  }

  try {
    const result = await applyPlan(body.weekId, body.plans, me.name, me.id);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    console.error("applyPlan falhou:", e);
    return NextResponse.json({ error: (e as Error).message }, { status: 422 });
  }
}
