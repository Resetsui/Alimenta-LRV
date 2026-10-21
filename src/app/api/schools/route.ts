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
  const name = String(b?.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "Nome da escola obrigatório" }, { status: 422 });
  const studentsPartial = Math.max(0, Number(b?.studentsPartial ?? 0) || 0);
  const studentsIntegral = Math.max(0, Number(b?.studentsIntegral ?? 0) || 0);
  const phase = typeof b?.phase === "string" && b.phase ? b.phase : "REGULAR";
  const s = await db.school.create({
    data: {
      name,
      phase,
      route: typeof b?.route === "string" && b.route ? b.route : null,
      isProduction: phase === "PRODUCAO" || Boolean(b?.isProduction ?? false),
      studentsPartial,
      studentsIntegral,
      totalStudents: studentsPartial + studentsIntegral,
      mealsPerDay: Math.max(0, Number(b?.mealsPerDay ?? 0) || 0),
      contactName: typeof b?.contactName === "string" && b.contactName.trim() ? b.contactName.trim() : null,
      contactPhone: typeof b?.contactPhone === "string" && b.contactPhone.trim() ? b.contactPhone.trim() : null,
      cookEmails: typeof b?.cookEmails === "string" && b.cookEmails.trim() ? b.cookEmails.trim() : null,
    },
  });
  await sign({ userId: me.id, userName: me.name, action: "CREATE", entity: "escola", entityId: s.id, detail: { nome: name } });
  return NextResponse.json({ ok: true, id: s.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as { id: string; [k: string]: unknown };
  if (!b?.id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const { id, ...rest } = b;

  // total de alunos acompanha parcial + integral (nunca fica defasado)
  if (rest.studentsPartial !== undefined || rest.studentsIntegral !== undefined) {
    const current = await db.school.findUnique({ where: { id }, select: { studentsPartial: true, studentsIntegral: true } });
    if (current) {
      const partial = rest.studentsPartial !== undefined ? Math.max(0, Number(rest.studentsPartial) || 0) : current.studentsPartial;
      const integral = rest.studentsIntegral !== undefined ? Math.max(0, Number(rest.studentsIntegral) || 0) : current.studentsIntegral;
      rest.totalStudents = partial + integral;
    }
  }
  if (rest.phase === "PRODUCAO") rest.isProduction = true;

  const s = await db.school.update({ where: { id }, data: rest as never });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "escola", entityId: id, detail: { ...rest } });
  return NextResponse.json({ ok: true, active: s.active });
}
