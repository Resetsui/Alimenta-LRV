import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { db } from "./db";
import { sign } from "./audit";
import { conviteValido } from "./senha";
import { vereditoSessao } from "./sessao";

// Conforto no GitHub Codespace: se ninguém definiu NEXTAUTH_URL, usa a URL
// pública do preview da porta 3000 (evita erro de CSRF ao abrir o preview)
if (!process.env.NEXTAUTH_URL && process.env.CODESPACE_NAME) {
  process.env.NEXTAUTH_URL = `https://${process.env.CODESPACE_NAME}-3000.app.github.dev`;
}

// LRV Alimenta — autenticação por contas próprias (criadas pelo admin no painel)
export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "Credenciais",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Senha", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email) return null;
        // v0.6.15 — PRIMEIRO ACESSO: conta criada pelo Adm só com e-mail entra
        // SEM senha (campo em branco) enquanto aguarda a senha definitiva e o
        // convite estiver no prazo. A sessão nasce "pendente": não abre nada do
        // sistema além do popup de cadastro de senha (ver requireSession).
        // Qualquer outra conta continua exigindo a senha: e-mail certo com o
        // campo em branco é credencial inválida e conta na trava de tentativas.
        // v0.53 — trava de força-bruta no login (o endpoint público da
        // Vercel aceitava tentativas ilimitadas): 5 tentativas falhadas por
        // e-mail em 15 min bloqueiam a 6ª. Fail-open de propósito — se o
        // contador (banco) não responder, o login SEGUE: a indisponibilidade
        // do banco já tem o tratamento próprio do v0.44 abaixo, e travar a
        // rede inteira por causa do anti-abuso seria pior que o risco.
        // Conta legítima raramente erra 5× seguidas; quem errar, espera a
        // janela cair (ou pede ao Adm para conferir a senha).
        // D11 (v0.59): o e-mail digitado é normalizado (espaço fora, minúsculo)
        // ANTES de tudo — o cadastro grava em minúsculo; buscar como digitado
        // ("Nutri1@…", com espaço) era "Email ou senha inválidos". O contador
        // de tentativas usa a mesma chave normalizada, então a versão
        // maiúscula e a minúscula dividem o mesmo limite de 5 tentativas.
        const email = credentials.email.trim().toLowerCase();
        const emailKey = email;
        const WINDOW_MS = 15 * 60 * 1000;
        const MAX_TRIES = 5;
        try {
          const raw = await db.setting.findUnique({ where: { key: `login-tries:${emailKey}` } });
          const tries = raw ? (JSON.parse(raw.value) as { n: number; first: number }) : null;
          if (tries && tries.n >= MAX_TRIES && Date.now() - tries.first < WINDOW_MS) {
            const restam = Math.ceil((tries.first + WINDOW_MS - Date.now()) / 60000);
            throw new Error(`Muitas tentativas — aguarde ${restam} min ou peça ao Adm para conferir a senha`);
          }
        } catch (e) {
          if (e instanceof Error && e.message.startsWith("Muitas tentativas")) throw e;
          // contador indisponível → segue (fail-open documentado acima)
        }
        // v0.44 — banco fora do ar NÃO é "Email ou senha inválidos" (o
        // usuário mudava a senha achando que tinha errado). O catch-cego
        // antigo engolia o erro do banco e devolvia null = credencial ruim.
        // Agora: falha de banco lança um erro com MARCADOR estável — o
        // NextAuth entrega authorize-thrown como error=<mensagem> na
        // resposta (401), e a tela de login mostra "falha de conexão" em
        // vez de "senha inválida". Só retorna null o que É falha de
        // autenticação (conta inexistente, desativada, senha errada).
        try {
          const user = await db.user.findUnique({ where: { email } });
          const semSenha = !credentials.password;
          let primeiroAcesso = false;
          let ok = false;
          if (user && user.active) {
            if (semSenha) {
              primeiroAcesso = user.senhaPendente && conviteValido(user.conviteExpiraEm);
              ok = primeiroAcesso;
            } else {
              ok = await compare(credentials.password, user.password);
            }
          }
          // registra a tentativa (fail-open: falha do contador não derruba o login)
          try {
            const cur = await db.setting.findUnique({ where: { key: `login-tries:${emailKey}` } });
            const tries = cur ? (JSON.parse(cur.value) as { n: number; first: number }) : null;
            const inWindow = tries && Date.now() - tries.first < WINDOW_MS;
            if (ok) {
              if (tries) await db.setting.delete({ where: { key: `login-tries:${emailKey}` } }).catch(() => {});
            } else {
              const next = { n: inWindow ? tries!.n + 1 : 1, first: inWindow ? tries!.first : Date.now() };
              await db.setting.upsert({
                where: { key: `login-tries:${emailKey}` },
                create: { key: `login-tries:${emailKey}`, value: JSON.stringify(next) },
                update: { value: JSON.stringify(next) },
              });
            }
          } catch { /* contador fora — o login decide sozinho */ }
          if (!user || !user.active || !ok) return null;
          await sign({
            userId: user.id, userName: user.name, action: "LOGIN", entity: "sessão",
            detail: primeiroAcesso ? `${user.role} · primeiro acesso (senha a cadastrar)` : user.role,
          });
          return {
            id: user.id, email: user.email, name: user.name, role: user.role,
            senhaPendente: primeiroAcesso,
            // marca da senha vigente no instante do login (ver requireSession)
            senhaEm: user.senhaAlteradaEm?.getTime() ?? 0,
          } as never;
        } catch (e) {
          console.error("[auth] login falhou fora da autenticação (banco?):", e);
          throw new Error("SERVICO_INDISPONIVEL");
        }
      },
    }),
  ],
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        // v0.17 — cast via unknown: o tipo do NextAuth (User | AdapterUser)
        // não conhece os campos extras que o authorize devolve (id/role) —
        // erro de tipo REAL que o ignoreBuildErrors escondia desde o início
        const u = user as unknown as { id?: string; role?: string; senhaPendente?: boolean; senhaEm?: number };
        token.id = u.id ?? "";
        token.role = u.role ?? "NUTRI";
        // v0.6.15 — a sessão carrega "está aguardando a senha?" e a marca da
        // senha com que a pessoa entrou
        token.senhaPendente = u.senhaPendente === true;
        token.senhaEm = typeof u.senhaEm === "number" ? u.senhaEm : 0;
      }
      return token;
    },
    async session({ session, token }) {
      // v0.6.15 — a tela (useSession) e as rotas (requireSession) leem a MESMA
      // sessão, então a conta é conferida aqui, uma vez por chamada. Sessão de
      // conta desativada, com acesso redefinido ou com a senha trocada depois
      // do login volta VAZIA ({}): a tela mostra a entrada em vez de abrir o
      // sistema. Sem isto a tela se achava logada, a primeira chamada recebia
      // 401 e a aba recarregava em loop (uma recarga a cada ~0,5 s).
      if (session.user) {
        const u = session.user as {
          id?: string; name?: string; role?: string; senhaPendente?: boolean; senhaEm?: number;
        };
        u.id = token.id as string;
        u.role = token.role as string;
        u.senhaPendente = token.senhaPendente === true;
        u.senhaEm = typeof token.senhaEm === "number" ? token.senhaEm : 0;
        try {
          const conta = u.id
            ? await db.user.findUnique({
                where: { id: u.id },
                select: { name: true, role: true, active: true, senhaPendente: true, senhaAlteradaEm: true },
              })
            : null;
          const veredito = vereditoSessao({
            contaExiste: !!conta,
            ativa: conta?.active === true,
            pendenteNaConta: conta?.senhaPendente === true,
            pendenteNaSessao: u.senhaPendente === true,
            senhaEmConta: conta?.senhaAlteradaEm?.getTime() ?? 0,
            senhaEmSessao: u.senhaEm ?? 0,
          });
          if (veredito === "morta") return {} as typeof session;
          // nome e papel ATUAIS: quem foi renomeado ou promovido passa a valer
          // na hora, sem novo login (mesmo comportamento que as rotas já tinham)
          u.name = conta?.name ?? u.name;
          u.role = conta?.role ?? u.role;
        } catch {
          // banco indisponível neste instante: mantém o que o token diz (o
          // erro de verdade aparece na consulta da própria rota). O erro NÃO
          // pode vazar daqui — o NextAuth o trataria como sessão inválida e
          // apagaria o login de todo mundo numa instabilidade do banco.
        }
      }
      return session;
    },
  },
  pages: { signIn: "/" },
  secret: process.env.NEXTAUTH_SECRET,
};

// Helper para APIs: exige sessão; retorna null se não autenticado.
// v0.16 — o JWT dura 8h, mas a conta pode ter sido DESATIVADA ou EXCLUÍDA
// desde o login (ou trocado de papel). Antes o token mandava: quem foi
// desativado continuava usando o sistema até o token expirar. Agora cada
// chamada confere a conta no banco (1 consulta) e usa o papel ATUAL —
// desativou, saiu na hora; promoveu, valeu na hora (sem re-login).
// v0.6.15 — a conferência passou para o callback de sessão (acima), para que
// a tela e as rotas concordem; aqui sobra só a regra de quem pode entrar:
//   · sessão de primeiro acesso (senha ainda não cadastrada) não entra em
//     rota nenhuma, salvo com permitirPendente (só o cadastro da senha usa);
//   · conta desativada, acesso redefinido ou senha trocada depois do login
//     chegam aqui como sessão vazia → null.
export async function requireSession(
  opts: { permitirPendente?: boolean } = {},
): Promise<{ id: string; name: string; role: string } | null> {
  const { getServerSession } = await import("next-auth");
  const session = await getServerSession(authOptions);
  const u = session?.user as { id?: string; name?: string; role?: string; senhaPendente?: boolean } | undefined;
  if (!u?.id) return null;
  if (!opts.permitirPendente && u.senhaPendente === true) return null;
  return { id: u.id, name: u.name ?? "", role: u.role ?? "NUTRI" };
}

// v0.56 — os papéis moram em lib/roles.ts (módulo puro, sem banco): a tela e a
// API passam a usar a MESMA definição.
//   isAdmin      — somente Adm: gestão de usuários e backup
//   isGestor     — Adm + Nutricionista: todo o dia a dia (semana, distribuição, cadastros)
//   canMoveStock — Adm + Nutricionista + Estoquista: movimentos do CD e despacho
export { isAdmin, isGestor, canMoveStock } from "./roles";
