import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { selectTargetWeekForTuesdayCron } from "@/lib/informativo";
import {
  dispatchWeekInformativos,
  getBrevoEnvStatus,
  getInformativoConfig,
} from "@/lib/informativo-server";

export const runtime = "nodejs";
export const maxDuration = 60;

function timingSafeBearerMatch(header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(header, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// GET /api/informativo/cron
// Acionado automaticamente pela Vercel toda terça-feira à tarde (vercel.json: "0 18 * * 2" = 14h Cuiabá).
// Autenticado estritamente por Authorization: Bearer $CRON_SECRET.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET não configurado no servidor." },
      { status: 503 },
    );
  }
  if (!timingSafeBearerMatch(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const config = await getInformativoConfig();
  if (!config.autoEnabled) {
    return NextResponse.json({
      ok: true,
      ran: false,
      reason: "Disparo automático pausado nas configurações do sistema.",
    });
  }

  const brevo = getBrevoEnvStatus();
  if (!brevo.configured) {
    return NextResponse.json({
      ok: false,
      ran: false,
      reason: "BREVO_API_KEY ou BREVO_SENDER_EMAIL não configurados na Vercel.",
    }, { status: 503 });
  }

  const sentWeeks = await db.week.findMany({
    where: { status: "ENVIADA" },
    select: { id: true, status: true, startDate: true, deliveryDate: true },
    orderBy: { startDate: "asc" },
  });

  const target = selectTargetWeekForTuesdayCron(sentWeeks, new Date());
  if (!target) {
    return NextResponse.json({
      ok: true,
      ran: false,
      reason: "Nenhuma semana ENVIADA encontrada para entrega na próxima semana.",
    });
  }

  try {
    const result = await dispatchWeekInformativos({
      weekId: target.id,
      actorName: "Disparo automático (Terça)",
      via: "cron",
    });
    return NextResponse.json({
      ok: true,
      ran: true,
      weekId: result.weekId,
      weekLabel: result.weekLabel,
      sent: result.sent,
      skippedAlreadySent: result.skippedAlreadySent,
      skippedNoEmail: result.skippedNoEmail,
      failedCount: result.failed.length,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro no disparo automático.";
    return NextResponse.json({ ok: false, ran: false, error: msg }, { status: 500 });
  }
}
