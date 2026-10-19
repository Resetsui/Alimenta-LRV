import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";

// /api/audit — trilha completa (append-only)
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const url = new URL(req.url);
  const take = Math.min(Number(url.searchParams.get("take") ?? 200), 500);
  const logs = await db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take });
  return NextResponse.json({
    logs: logs.map((l) => ({
      id: l.id, at: l.createdAt.toISOString(), user: l.userName, action: l.action,
      entity: l.entity, entityId: l.entityId, detail: l.detail ? safe(l.detail) : null, reason: l.reason,
    })),
  });
}

function safe(s: string): unknown {
  try { return JSON.parse(s); } catch { return s; }
}
