import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { hash } from "bcryptjs";
import { conviteAte } from "@/lib/senha";
import { leCorpo, idTexto, corpoRuim } from "@/lib/body";

const ROLES = ["ADMIN", "NUTRI", "ESTOQUE"];

// v0.6.15 — same unique-error check as in /api/orders
const isP2002 = (e: unknown): boolean => (e as { code?: string } | null)?.code === "P2002";

// /api/users — contas próprias (criadas pelo adm). Editar troca nome, email e
// papel; excluir apaga a conta e as atribuições de escola (a trilha de auditoria
// preserva o nome — ela nunca é apagada).
//
// v0.6.15 — A CONTA NASCE SÓ COM NOME, E-MAIL E PAPEL. O Adm não define nem
// conhece a senha de ninguém: a pessoa entra uma vez só com o e-mail e cadastra
// a senha definitiva na tela que abre (convite de 7 dias, renovável). Quem
// esquece a senha recebe "Redefinir acesso" e refaz o primeiro acesso — as
// sessões abertas dessa conta são encerradas na hora.
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  // D10 (v0.59): a lista de contas é só do Adm — mesmo guarda do POST/PATCH/
  // DELETE. A tela esconde a aba para Nutricionista/Estoquista; a API escondia só
  // até hoje (a rota respondia 200 com nome, e-mail, papel e último acesso).
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const users = await db.user.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, email: true, role: true, active: true, lastSeenAt: true,
      senhaPendente: true, conviteExpiraEm: true,
    },
  });
  return NextResponse.json({ users });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const body = await leCorpo(req);
  if (!body) return corpoRuim();
  // D12 (v0.59): tipos conferidos antes de tocar o banco — corpo com tipos
  // errados responde 422, não 500
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const role = typeof body.role === "string" ? body.role : "";
  if (!name || !email || !ROLES.includes(role)) {
    return NextResponse.json({ error: "name, email e role (ADMIN|NUTRI|ESTOQUE) obrigatórios" }, { status: 422 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Email inválido" }, { status: 422 });
  const exists = await db.user.findUnique({ where: { email } });
  if (exists) return NextResponse.json({ error: "Email já cadastrado" }, { status: 409 });

  try {
    const user = await db.user.create({
      data: {
        name, email, role,
        // senha que ninguém conhece: a definitiva é a que a própria pessoa
        // cadastra no primeiro acesso
        password: await hash(randomUUID(), 10),
        senhaPendente: true,
        conviteExpiraEm: conviteAte(),
      },
    });
    await sign({
      userId: me.id, userName: me.name, action: "CREATE", entity: "usuário", entityId: user.id,
      detail: { nome: name, role, primeiroAcesso: true },
    });
    return NextResponse.json({ ok: true, id: user.id });
  } catch (e) {
    // dois Adm criando o mesmo e-mail ao mesmo tempo: o unique do e-mail barra
    // o segundo (antes virava erro 500)
    if (isP2002(e)) return NextResponse.json({ error: "Email já cadastrado" }, { status: 409 });
    throw e;
  }
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const body = await leCorpo(req);
  if (!body) return corpoRuim();
  // D12 (v0.59): id que não é string não chega ao Prisma (422, não 500)
  const id = idTexto(body.id);
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  // v0.54 — o alvo é conferido ANTES de tudo: update em id inexistente
  // estourava P2025 cru (500) — e pior, DEPOIS de passar pela guarda de
  // admin, que consultava o banco com o mesmo id fantasma. 404 como no DELETE.
  const targetUser = await db.user.findUnique({ where: { id }, select: { id: true } });
  if (!targetUser) return NextResponse.json({ error: "Conta não encontrada" }, { status: 404 });

  // v0.6.15 — ações de acesso. Cada uma vai sozinha no pedido (não se misturam
  // com a edição de nome/e-mail/papel).
  if (body.redefinirAcesso === true) {
    // quem esqueceu a senha: a conta volta a aguardar o primeiro acesso. A
    // senha antiga deixa de existir e a marca da senha muda → toda sessão aberta
    // dessa conta cai na próxima chamada (ver requireSession).
    if (id === me.id) {
      return NextResponse.json({ error: "Não é possível redefinir o próprio acesso" }, { status: 422 });
    }
    const expira = conviteAte();
    const r = await db.user.updateMany({
      where: { id },
      data: {
        password: await hash(randomUUID(), 10),
        senhaPendente: true,
        conviteExpiraEm: expira,
        senhaAlteradaEm: new Date(),
      },
    });
    if (r.count !== 1) return NextResponse.json({ error: "Conta não encontrada" }, { status: 404 });
    await sign({
      userId: me.id, userName: me.name, action: "UPDATE", entity: "usuário", entityId: id,
      detail: { acesso: "redefinido — a pessoa volta a entrar só com o e-mail e cadastra nova senha" },
    });
    return NextResponse.json({ ok: true, senhaPendente: true, conviteExpiraEm: expira });
  }
  if (body.renovarConvite === true) {
    // prazo novo para quem não cadastrou a senha a tempo (só faz sentido em
    // conta que ainda aguarda o primeiro acesso)
    const expira = conviteAte();
    const r = await db.user.updateMany({ where: { id, senhaPendente: true }, data: { conviteExpiraEm: expira } });
    if (r.count !== 1) {
      return NextResponse.json(
        { error: "Esta conta já concluiu o primeiro acesso — para gerar um novo convite, redefina o acesso." },
        { status: 409 },
      );
    }
    await sign({
      userId: me.id, userName: me.name, action: "UPDATE", entity: "usuário", entityId: id,
      detail: { convite: "renovado" },
    });
    return NextResponse.json({ ok: true, conviteExpiraEm: expira });
  }

  const data: Record<string, unknown> = {};
  if (typeof body.name === "string" && body.name.trim()) data.name = body.name.trim();
  if (typeof body.email === "string" && body.email.trim()) {
    const email = body.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Email inválido" }, { status: 422 });
    const dup = await db.user.findUnique({ where: { email } });
    if (dup && dup.id !== id) return NextResponse.json({ error: "Email já cadastrado em outra conta" }, { status: 409 });
    data.email = email;
  }
  if (typeof body.role === "string" && ROLES.includes(body.role)) data.role = body.role;
  if (body.active !== undefined) data.active = body.active;
  // v0.6.15 — o Adm não define mais senha de ninguém (a trilha de auditoria
  // passa a ter certeza de quem digitou o quê). Senha esquecida = "Redefinir
  // acesso", e a própria pessoa cadastra a nova.
  if (typeof body.password === "string" && body.password) {
    return NextResponse.json(
      { error: "A senha é criada pela própria pessoa no primeiro acesso. Para quem esqueceu, use “Redefinir acesso”." },
      { status: 422 },
    );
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
      const target = await tx.user.findUnique({ where: { id }, select: { role: true } });
      if (target?.role !== "ADMIN") return false;
      const willStayAdmin = data.active !== false && (!data.role || data.role === "ADMIN");
      if (!willStayAdmin) {
        const admins = await tx.user.count({ where: { role: "ADMIN", active: true, NOT: { id } } });
        if (admins === 0) return true;
      }
      return false;
    }, { timeout: 15000, maxWait: 10000 });
    if (guard) return NextResponse.json({ error: "Precisa existir ao menos um Adm ativo" }, { status: 422 });
  }

  const user = await db.user.update({ where: { id }, data });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "usuário", entityId: id, detail: { ...data } });
  return NextResponse.json({ ok: true, active: user.active });
}

export async function DELETE(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const body = await leCorpo(req);
  if (!body) return corpoRuim();
  const id = idTexto(body.id);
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
