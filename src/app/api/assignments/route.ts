import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { leCorpo, corpoRuim } from "@/lib/body";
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
  // v0.6.9 — JSON inválido responde 400 (era 500)
  const b = (await leCorpo(req)) as { userId: string; schoolIds: string[] } | null;
  if (!b) return corpoRuim();
  if (!b?.userId || !Array.isArray(b.schoolIds)) {
    return NextResponse.json({ error: "userId e schoolIds[] obrigatórios" }, { status: 422 });
  }
  // v0.53 — substituição em UMA transação e com IDs validados: antes, um
  // schoolId inexistente estourava FK DEPOIS do deleteMany commitado — as
  // atribuições antigas somiam e as novas ficavam pela metade, num 500 sem
  // rollback. Validar antes + tx: ou a lista nova entra inteira, ou nada muda.
  const schoolIds = [...new Set(b.schoolIds.map(String).filter(Boolean))];
  const [user, schools] = await Promise.all([
    db.user.findUnique({ where: { id: b.userId }, select: { id: true } }),
    db.school.findMany({ where: { id: { in: schoolIds } }, select: { id: true } }),
  ]);
  if (!user) return NextResponse.json({ error: "Usuário inexistente" }, { status: 422 });
  if (schools.length !== schoolIds.length) {
    return NextResponse.json({ error: "Escola/unidade inexistente na lista" }, { status: 422 });
  }
  await db.$transaction(async (tx) => {
    await tx.assignment.deleteMany({ where: { userId: b.userId } });
    if (schoolIds.length > 0) {
      await tx.assignment.createMany({ data: schoolIds.map((sid) => ({ userId: b.userId, schoolId: sid })) });
    }
  });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "atribuição", entityId: b.userId, detail: { escolas: schoolIds.length } });
  return NextResponse.json({ ok: true });
}
