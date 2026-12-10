import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { leCorpo, idTexto, corpoRuim } from "@/lib/body";
import { getSchoolEmailMap, setSchoolPrimaryEmail } from "@/lib/informativo-server";

// /api/schools — cadastro de unidades (escolas + padaria)
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const [schools, entriesBy, guidesBy, fitsBy, emailMap] = await Promise.all([
    db.school.findMany({ orderBy: { name: "asc" } }),
    db.weekEntry.groupBy({ by: ["schoolId"], _count: { _all: true } }),
    db.dispatchGuide.groupBy({ by: ["schoolId"], _count: { _all: true } }),
    db.fit.groupBy({ by: ["schoolId"], _count: { _all: true } }),
    getSchoolEmailMap(),
  ]);
  const cnt = (rows: { schoolId: string; _count: { _all: number } }[]) =>
    new Map(rows.map((r) => [r.schoolId, r._count._all]));
  const e = cnt(entriesBy), g = cnt(guidesBy), f = cnt(fitsBy);
  return NextResponse.json({
    schools: schools.map((s) => ({
      ...s,
      // v0.6.16 — e-mail principal (TO) do informativo semanal: mora na tabela
      // Setting (sem migração de banco), aqui vira campo aparente da escola
      email: emailMap[s.id] ?? null,
      usage: { entries: e.get(s.id) ?? 0, guides: g.get(s.id) ?? 0, fits: f.get(s.id) ?? 0 },
    })),
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  const b = await leCorpo(req);
  if (!b) return corpoRuim();
  // D12 (v0.59): name tem que ser string — String(["x"]) ia além e CRIAVA a
  // escola "x" (não só derrubava a rota)
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name) return NextResponse.json({ error: "Nome da escola obrigatório" }, { status: 422 });
  const studentsPartial = Math.max(0, Number(b?.studentsPartial ?? 0) || 0);
  const studentsIntegral = Math.max(0, Number(b?.studentsIntegral ?? 0) || 0);
  const phase = typeof b?.phase === "string" && b.phase ? b.phase : "REGULAR";
  // v0.50 — nome de escola é único na rede: sem a checagem, o POST criava
  // duplicado (mesma escola 2× em toda lista, pendência e guia)
  const dup = await db.school.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true } });
  if (dup) return NextResponse.json({ error: "Já existe escola com este nome" }, { status: 422 });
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
  // v0.6.16 — e-mail principal (TO) do informativo pode vir junto no cadastro
  if (typeof b?.email === "string" && b.email.trim()) {
    await setSchoolPrimaryEmail(s.id, b.email);
  }
  return NextResponse.json({ ok: true, id: s.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  const b = await leCorpo(req);
  if (!b) return corpoRuim();
  // D12 (v0.59): id que não é string não chega ao Prisma (422, não 500)
  const id = idTexto(b.id);
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const rest: Record<string, unknown> = { ...b };
  delete rest.id;

  // v0.17 — whitelist de campos: só o que é campo de verdade da escola passa.
  // (A tela de edição mandava o objeto inteiro — com usage — e salvar dava
  // erro 500 desde a v0.14: o mesmo bug do produto, corrigido na v0.16, que
  // nas escolas tinha ficado.)
  const ALLOWED = ["name", "phase", "route", "isProduction", "studentsPartial", "studentsIntegral", "mealsPerDay", "contactName", "contactPhone", "cookEmails", "active"] as const;
  const clean: Record<string, unknown> = {};
  for (const k of ALLOWED) if (rest[k] !== undefined) clean[k] = rest[k];
  // v0.6.16 — "email" (TO do informativo) não é coluna da School: entra por fora,
  // mas uma edição SÓ de e-mail tem que passar (era barrada por "Nada para atualizar")
  const hasEmailUpdate = rest.email !== undefined;
  if (Object.keys(clean).length === 0 && !hasEmailUpdate) {
    return NextResponse.json({ error: "Nada para atualizar" }, { status: 422 });
  }
  if (typeof clean.name === "string") clean.name = clean.name.trim();
  if (clean.name === "") return NextResponse.json({ error: "Nome da escola obrigatório" }, { status: 422 });

  // total de alunos acompanha parcial + integral (nunca fica defasado)
  if (clean.studentsPartial !== undefined || clean.studentsIntegral !== undefined) {
    const current = await db.school.findUnique({ where: { id }, select: { studentsPartial: true, studentsIntegral: true } });
    if (current) {
      const partial = clean.studentsPartial !== undefined ? Math.max(0, Number(clean.studentsPartial) || 0) : current.studentsPartial;
      const integral = clean.studentsIntegral !== undefined ? Math.max(0, Number(clean.studentsIntegral) || 0) : current.studentsIntegral;
      clean.totalStudents = partial + integral;
    }
  }
  if (clean.phase === "PRODUCAO") clean.isProduction = true;

  // v0.54 — dois buracos do PATCH fechados:
  //   · id inexistente: o update estourava P2025 cru (500) — o POST já tinha
  //     404 desde sempre, o DELETE idem; o PATCH confiava.
  //   · nome duplicado: renomear para um nome que JÁ existe criava a mesma
  //     duplicidade que o POST recusa (v0.50) — escola 2× em lista, pendência
  //     e guia. A checagem olha o RESULTADO (ignora a própria escola), como
  //     a regra de produtos do v0.23.
  const patchTarget = await db.school.findUnique({ where: { id }, select: { id: true } });
  if (!patchTarget) return NextResponse.json({ error: "Escola não encontrada" }, { status: 404 });
  if (typeof clean.name === "string" && clean.name) {
    const dup = await db.school.findFirst({ where: { name: { equals: clean.name, mode: "insensitive" }, id: { not: id } }, select: { id: true } });
    if (dup) return NextResponse.json({ error: "Já existe escola com este nome" }, { status: 409 });
  }

  const s =
    Object.keys(clean).length > 0
      ? await db.school.update({ where: { id }, data: clean as never })
      : await db.school.findUniqueOrThrow({ where: { id } });
  if (hasEmailUpdate) {
    await setSchoolPrimaryEmail(id, typeof rest.email === "string" ? rest.email : null);
  }
  await sign({
    userId: me.id,
    userName: me.name,
    action: "UPDATE",
    entity: "escola",
    entityId: id,
    detail: {
      ...clean,
      ...(hasEmailUpdate ? { email: typeof rest.email === "string" ? rest.email : null } : {}),
    },
  });
  return NextResponse.json({ ok: true, active: s.active });
}

// exclusão de escola com verificação de histórico (v0.14):
//   · SEM histórico (nenhum lançamento, guia ou encaixe) → exclui de verdade;
//   · COM histórico → recusa (409) com as contagens: escola com movimento no
//     sistema se DESATIVA, nunca se apaga (o histórico é a memória — o mesmo
//     princípio da conta de usuário do v0.13).
export async function DELETE(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  const b = await leCorpo(req);
  if (!b) return corpoRuim();
  // D12 (v0.59): id que não é string não chega ao Prisma (422, não 500)
  const id = idTexto(b.id);
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const s = await db.school.findUnique({ where: { id } });
  if (!s) return NextResponse.json({ error: "Escola não encontrada" }, { status: 404 });
  const [entries, guides, fits] = await Promise.all([
    db.weekEntry.count({ where: { schoolId: s.id } }),
    db.dispatchGuide.count({ where: { schoolId: s.id } }),
    db.fit.count({ where: { schoolId: s.id } }),
  ]);
  const total = entries + guides + fits;
  if (total > 0) {
    return NextResponse.json(
      { error: "Escola com histórico — desative em vez de excluir", usage: { entries, guides, fits, total } },
      { status: 409 },
    );
  }
  // sem histórico: limpa atribuições organizacionais e exclui
  await db.assignment.deleteMany({ where: { schoolId: s.id } });
  await db.school.delete({ where: { id: s.id } });
  await sign({ userId: me.id, userName: me.name, action: "DELETE", entity: "escola", entityId: s.id, detail: { nome: s.name } });
  return NextResponse.json({ ok: true });
}
