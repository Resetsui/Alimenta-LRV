import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { db } from "./db";
import { sign } from "./audit";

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
        if (!credentials?.email || !credentials?.password) return null;
        // v0.44 — banco fora do ar NÃO é "Email ou senha inválidos" (o
        // usuário mudava a senha achando que tinha errado). O catch-cego
        // antigo engolia o erro do banco e devolvia null = credencial ruim.
        // Agora: falha de banco lança um erro com MARCADOR estável — o
        // NextAuth entrega authorize-thrown como error=<mensagem> na
        // resposta (401), e a tela de login mostra "falha de conexão" em
        // vez de "senha inválida". Só retorna null o que É falha de
        // autenticação (conta inexistente, desativada, senha errada).
        try {
          const user = await db.user.findUnique({ where: { email: credentials.email } });
          if (!user || !user.active) return null;
          const ok = await compare(credentials.password, user.password);
          if (!ok) return null;
          await sign({
            userId: user.id, userName: user.name, action: "LOGIN", entity: "sessão",
            detail: user.role,
          });
          return { id: user.id, email: user.email, name: user.name, role: user.role } as never;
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
        const u = user as unknown as { id?: string; role?: string };
        token.id = u.id ?? "";
        token.role = u.role ?? "NUTRI";
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as { id: string }).id = token.id as string;
        (session.user as { role: string }).role = token.role as string;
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
export async function requireSession(): Promise<{ id: string; name: string; role: string } | null> {
  const { getServerSession } = await import("next-auth");
  const session = await getServerSession(authOptions);
  const u = session?.user as { id?: string; name?: string; role?: string } | undefined;
  if (!u?.id) return null;
  try {
    const user = await db.user.findUnique({
      where: { id: u.id },
      select: { name: true, role: true, active: true },
    });
    if (!user || !user.active) return null;
    return { id: u.id, name: user.name, role: user.role };
  } catch {
    // banco indisponível neste instante: mantém o que o token diz — o erro
    // de verdade vai aparecer na consulta da rota em si
    return { id: u.id, name: u.name ?? "", role: u.role ?? "NUTRI" };
  }
}

export function isAdmin(u: { role: string } | null): boolean {
  return u?.role === "ADMIN";
}
