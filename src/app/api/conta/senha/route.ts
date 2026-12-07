import { NextResponse } from "next/server";
import { hash } from "bcryptjs";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { conviteValido, problemaSenha } from "@/lib/senha";
import { corpoRuim, leCorpo } from "@/lib/body";

// /api/conta/senha — cadastra a senha definitiva do PRIMEIRO ACESSO (v0.6.15).
//
// É a ÚNICA rota que atende uma sessão aguardando senha (todas as outras
// devolvem 401 para ela). Mesmo assim, nada aqui confia na sessão: a gravação
// só acontece se a conta AINDA estiver aguardando a senha e o convite estiver
// no prazo.
//
// Duas janelas abertas antes de cadastrar: as duas chegam aqui, mas o
// updateMany com "senhaPendente: true" só passa na primeira — a segunda recebe
// 409 e a senha que valerá é a da que gravou primeiro.
export async function POST(req: Request) {
  const me = await requireSession({ permitirPendente: true });
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = await leCorpo(req);
  if (!body) return corpoRuim();
  const senha = typeof body.password === "string" ? body.password : "";

  const user = await db.user.findUnique({
    where: { id: me.id },
    select: { name: true, email: true, senhaPendente: true, conviteExpiraEm: true },
  });
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!user.senhaPendente) {
    return NextResponse.json(
      { error: "A senha deste acesso já foi cadastrada. Entre com o seu e-mail e a sua senha." },
      { status: 409 },
    );
  }
  if (!conviteValido(user.conviteExpiraEm)) {
    return NextResponse.json(
      { error: "O prazo para o primeiro acesso terminou. Peça ao Adm para renovar o convite e entre novamente." },
      { status: 409 },
    );
  }
  const problema = problemaSenha(senha, user);
  if (problema) return NextResponse.json({ error: problema }, { status: 422 });

  const r = await db.user.updateMany({
    where: { id: me.id, senhaPendente: true },
    data: {
      password: await hash(senha, 10),
      senhaPendente: false,
      conviteExpiraEm: null,
      senhaAlteradaEm: new Date(),
    },
  });
  if (r.count !== 1) {
    return NextResponse.json(
      { error: "A senha deste acesso já foi cadastrada em outra janela. Entre com o seu e-mail e a sua senha." },
      { status: 409 },
    );
  }
  await sign({
    userId: me.id, userName: user.name, action: "SENHA_PRIMEIRO_ACESSO", entity: "usuário", entityId: me.id,
  });
  return NextResponse.json({ ok: true });
}
