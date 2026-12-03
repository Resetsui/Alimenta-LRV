import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { leCorpo, corpoRuim } from "@/lib/body";
import { requireSession, isGestor } from "@/lib/auth";
import { suggestPlan, applyPlan, type ApplyPlanItem } from "@/lib/distribuicao";
import { fmtBR } from "@/lib/calendar";

// /api/distribution — GET plano (fornecedores + escolas + rodízio) | POST confirma (divisão em %)
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const plan = await suggestPlan(weekId);
  const confirmedGuides = await db.dispatchGuide.count({ where: { weekId, confirmedAt: { not: null } } });
  const existingFits = await db.fit.findMany({ where: { weekId } });

  return NextResponse.json({
    week: {
      id: week.id, label: `Semana ${fmtBR(week.startDate)}`, status: week.status,
    },
    pereciveis: plan,
    jaDistribuido: existingFits.length > 0,
    guiasConfirmadas: confirmedGuides,
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista distribui" }, { status: 403 });

  // v0.6.9 — JSON inválido responde 400 (era 500)
  const body = (await leCorpo(req)) as { weekId: string; plans: ApplyPlanItem[] } | null;
  if (!body) return corpoRuim();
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
