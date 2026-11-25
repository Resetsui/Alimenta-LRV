import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { hash } from "bcryptjs";

const ROLES = ["ADMIN", "NUTRI", "ESTOQUE"];

// /api/users — contas próprias (criadas pelo adm). Editar troca nome, email,
// papel e senha; excluir apaga a conta e as atribuições de escola (a trilha de
// auditoria preserva o nome — ela nunca é apagada).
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
  const name = body?.name?.trim();
  const email = body?.email?.trim().toLowerCase();
  if (!name || !email || !body?.password || !ROLES.includes(body.role)) {
    return NextResponse.json({ error: "name, email, password e role (ADMIN|NUTRI|ESTOQUE) obrigatórios" }, { status: 422 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Email inválido" }, { status: 422 });
  if (body.password.length < 6) return NextResponse.json({ error: "Senha mínima 6 caracteres" }, { status: 422 });
  const exists = await db.user.findUnique({ where: { email } });
  if (exists) return NextResponse.json({ error: "Email já cadastrado" }, { status: 409 });

  const user = await db.user.create({
    data: { name, email, password: await hash(body.password, 10), role: body.role },
  });
  await sign({ userId: me.id, userName: me.name, action: "CREATE", entity: "usuário", entityId: user.id, detail: { nome: name, role: body.role } });
  return NextResponse.json({ ok: true, id: user.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const body = await req.json() as { id: string; name?: string; email?: string; role?: string; active?: boolean; password?: string };
  if (!body?.id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  // v0.54 — o alvo é conferido ANTES de tudo: update em id inexistente
  // estourava P2025 cru (500) — e pior, DEPOIS de passar pela guarda de
  // admin, que consultava o banco com o mesmo id fantasma. 404 como no DELETE.
  const targetUser = await db.user.findUnique({ where: { id: body.id }, select: { id: true } });
  if (!targetUser) return NextResponse.json({ error: "Conta não encontrada" }, { status: 404 });
  const data: Record<string, unknown> = {};
  if (typeof body.name === "string" && body.name.trim()) data.name = body.name.trim();
  if (typeof body.email === "string" && body.email.trim()) {
    const email = body.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Email inválido" }, { status: 422 });
    const dup = await db.user.findUnique({ where: { email } });
    if (dup && dup.id !== body.id) return NextResponse.json({ error: "Email já cadastrado em outra conta" }, { status: 409 });
    data.email = email;
  }
  if (body.role && ROLES.includes(body.role)) data.role = body.role;
  if (body.active !== undefined) data.active = body.active;
  if (body.password) {
    if (body.password.length < 6) return NextResponse.json({ error: "Senha mínima 6 caracteres" }, { status: 422 });
    data.password = await hash(body.password, 10);
  }
  if (Object.keys(data).length === 0) return NextResponse.json({ error: "Nada para atualizar" }, { status: 422 });

  // garantir que nunca fique a rede sem um adm ativo
  // v0.53 — guarda ATÔMICA: o count+update soltos deixavam dois admins
  // rebaixando-se mutuamente ao mesmo tempo passarem AMBOS no count e a
  // rede ficava sem admin. Advisory lock fixo serializa as mutações de
  // admin; dentro dele, re-confere o alvo (papel pode ter mudado) e conta.
  if (data.active === false || (data.role && data.role !== "ADMIN")) {
    const guard = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('lrv:admins')::bigint)`;
      const target = await tx.user.findUnique({ where: { id: body.id }, select: { role: true } });
      if (target?.role !== "ADMIN") return false;
      const willStayAdmin = data.active !== false && (!data.role || data.role === "ADMIN");
      if (!willStayAdmin) {
        const admins = await tx.user.count({ where: { role: "ADMIN", active: true, NOT: { id: body.id } } });
        if (admins === 0) return true;
      }
      return false;
    }, { timeout: 15000, maxWait: 10000 });
    if (guard) return NextResponse.json({ error: "Precisa existir ao menos um Adm ativo" }, { status: 422 });
  }

  const user = await db.user.update({ where: { id: body.id }, data });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "usuário", entityId: body.id, detail: { ...body, password: body.password ? "***" : undefined } });
  return NextResponse.json({ ok: true, active: user.active });
}

export async function DELETE(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const { id } = await req.json() as { id: string };
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  if (id === me.id) return NextResponse.json({ error: "Não é possível excluir a própria conta" }, { status: 422 });

  const target = await db.user.findUnique({ where: { id } });
  if (!target) return NextResponse.json({ error: "Conta não encontrada" }, { status: 404 });
  if (target.role === "ADMIN") {
    // v0.53 — mesma guarda atômica do PATCH: count e delete em MUTAÇÕES
    // separadas deixavam dois admins excluindo-se mutuamente passarem no
    // count. O lock serializa; o delete na MESMA tx da contagem.
    const guard = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('lrv:admins')::bigint)`;
      return (await tx.user.count({ where: { role: "ADMIN", active: true, NOT: { id } } })) === 0;
    }, { timeout: 15000, maxWait: 10000 });
    if (guard) return NextResponse.json({ error: "Precisa existir ao menos um Adm ativo" }, { status: 422 });
  }

  // v0.50 — remoção em UMA transação: atribuições apagadas + conta não
  // deletada (queda no meio) = usuário fantasma sem vínculo nenhum
  await db.$transaction(async (tx) => {
    await tx.assignment.deleteMany({ where: { userId: id } });
    await tx.user.delete({ where: { id } });
  });
  await sign({ userId: me.id, userName: me.name, action: "DELETE", entity: "usuário", entityId: id, detail: { nome: target.name, email: target.email } });
  return NextResponse.json({ ok: true });
}
