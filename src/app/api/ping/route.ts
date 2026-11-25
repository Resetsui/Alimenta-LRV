import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";

// Presença: quem está online agora (até 5 pessoas simultâneas)
async function run() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  await db.user.update({
    where: { id: me.id },
    data: { lastSeenAt: new Date() },
  });

  const cutoff = new Date(Date.now() - 90 * 1000);
  const online = await db.user.findMany({
    where: { active: true, lastSeenAt: { gte: cutoff } },
    select: { id: true, name: true, role: true, lastSeenAt: true },
    orderBy: { name: "asc" },
  });
  return NextResponse.json({ me, online });
}

export async function GET() { return run(); }
export async function POST() { return run(); }
