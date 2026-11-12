// LRV Alimenta — cliente Prisma ÚNICO (singleton) para todo o sistema.
//
// Por que os limites de conexão (v0.15): o Supabase (modo sessão) aceita no
// máximo ~15 conexões abertas ao mesmo tempo por projeto. O padrão do Prisma
// é reservar (2 × núcleos + 1) conexões POR PROCESSO — o dev do Codespace, o
// db:push e cada função da Vercel, cada um com as suas, somavam mais de 15 e
// o banco recusava com "EMAXCONNSESSION max clients reached" (o erro que
// apareceu ao testar a v0.14). Agora cada processo usa pouquíssimas
// conexões e, quando todas estão ocupadas, a consulta espera em fila
// (pool_timeout) em vez de estourar erro:
//   - dev (Codespace): 3 — páginas carregam em paralelo sem gastar vagas;
//   - produção (Vercel): 1 por instância — cada instância atende uma
//     requisição por vez e as instâncias quentes não seguram vagas à toa.
// Quem já configura connection_limit no próprio .env continua no comando.
import { PrismaClient } from '@prisma/client'
import type { Prisma } from '@prisma/client'

// v0.45 — trava lógica POR SEMANA: serializa as mutações do ciclo (fechar,
// reabrir, distribuir, confirmar despacho) que antes podiam intercalar suas
// transações e corromper o comprometido (ex.: reabrir + confirmar guia ao
// mesmo tempo). pg_advisory_xact_lock vive até o fim da transação; colisão de
// hash entre semanas diferentes só aumenta contenção, nunca corrompe dado.
export const lockWeek = (tx: Prisma.TransactionClient, weekId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${weekId})::bigint)`

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

// acrescenta connection_limit/pool_timeout na URL do .env (se ainda não vier)
export function urlComLimite(raw: string): string {
  if (/[?&]connection_limit=/.test(raw)) return raw
  const limite = process.env.NODE_ENV === 'production' ? 1 : 3
  const sep = raw.includes('?') ? '&' : '?'
  return `${raw}${sep}connection_limit=${limite}&pool_timeout=10`
}

const url = process.env.DATABASE_URL

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(url ? { datasourceUrl: urlComLimite(url) } : {}),
    log: ['warn', 'error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
