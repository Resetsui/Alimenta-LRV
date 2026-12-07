import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: string;
      /** v0.6.15 — conta criada só com e-mail: a pessoa entrou, mas ainda não cadastrou a senha */
      senhaPendente?: boolean;
      /** v0.6.15 — instante (ms) da senha vigente no momento do login */
      senhaEm?: number;
    } & DefaultSession["user"];
  }
}
