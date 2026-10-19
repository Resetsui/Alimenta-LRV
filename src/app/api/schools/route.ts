import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";

// /api/schools — cadastro de unidades (escolas + padaria)
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const schools = await db.school.findMany({ orderBy: { name: "asc" } });
  return NextResponse.json({ schools });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as Record<string, unknown>;
  if (!b?.name) return NextResponse.json({ error: "name obrigatório" }, { status: 422 });
  const s = await db.school.create({ data: b as never });
  await sign({ userId: me.id, userName: me.name, action: "CREATE", entity: "escola", entityId: s.id, detail: { nome: b.name } });
  return NextResponse.json({ ok: true, id: s.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as Record<string, unknown>;
  if (!b?.id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const { id, ...rest } = b as { id: string };
  const s = await db.school.update({ where: { id }, data: rest as never });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "escola", entityId: id, detail: { ...rest } });
  return NextResponse.json({ ok: true, active: s.active });
}
