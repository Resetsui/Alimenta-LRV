import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { hash } from "bcryptjs";

// /api/users — contas próprias (criadas pelo admin)
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const users = await db.user.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true, role: true, active: true, lastSeenAt: true },
  });
  return NextResponse.json({ users });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const body = await req.json() as { name: string; email: string; password: string; role: string };
  if (!body?.name || !body?.email || !body?.password || !["ADMIN", "NUTRI", "ESTOQUE"].includes(body.role)) {
    return NextResponse.json({ error: "name, email, password e role (ADMIN|NUTRI|ESTOQUE) obrigatórios" }, { status: 422 });
  }
  if (body.password.length < 6) return NextResponse.json({ error: "Senha mínima 6 caracteres" }, { status: 422 });
  const exists = await db.user.findUnique({ where: { email: body.email } });
  if (exists) return NextResponse.json({ error: "Email já cadastrado" }, { status: 409 });

  const user = await db.user.create({
    data: { name: body.name, email: body.email, password: await hash(body.password, 10), role: body.role },
  });
  await sign({ userId: me.id, userName: me.name, action: "CREATE", entity: "usuário", entityId: user.id, detail: { nome: body.name, role: body.role } });
  return NextResponse.json({ ok: true, id: user.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const body = await req.json() as { id: string; name?: string; role?: string; active?: boolean; password?: string };
  if (!body?.id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const data: Record<string, unknown> = {};
  if (body.name) data.name = body.name;
  if (body.role && ["ADMIN", "NUTRI", "ESTOQUE"].includes(body.role)) data.role = body.role;
  if (body.active !== undefined) data.active = body.active;
  if (body.password) {
    if (body.password.length < 6) return NextResponse.json({ error: "Senha mínima 6 caracteres" }, { status: 422 });
    data.password = await hash(body.password, 10);
  }
  const user = await db.user.update({ where: { id: body.id }, data });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "usuário", entityId: body.id, detail: { ...body, password: body.password ? "***" : undefined } });
  return NextResponse.json({ ok: true, active: user.active });
}
