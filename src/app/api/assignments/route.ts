import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";

// /api/assignments — atribuição organizacional nutri × escola ("minhas escolas primeiro"; não é trava)
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const assignments = await db.assignment.findMany();
  const schools = await db.school.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  const schoolName = new Map(schools.map((s) => [s.id, s.name]));
  const users = await db.user.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  return NextResponse.json({
    assignments: assignments.map((a) => ({ userId: a.userId, schoolId: a.schoolId, school: schoolName.get(a.schoolId) ?? "?" })),
    users: users.map((u) => ({ id: u.id, name: u.name, role: u.role })),
    schools: schools.map((s) => ({ id: s.id, name: s.name })),
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as { userId: string; schoolIds: string[] };
  if (!b?.userId || !Array.isArray(b.schoolIds)) {
    return NextResponse.json({ error: "userId e schoolIds[] obrigatórios" }, { status: 422 });
  }
  await db.assignment.deleteMany({ where: { userId: b.userId } });
  for (const sid of b.schoolIds) {
    await db.assignment.create({ data: { userId: b.userId, schoolId: sid } });
  }
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "atribuição", entityId: b.userId, detail: { escolas: b.schoolIds.length } });
  return NextResponse.json({ ok: true });
}
