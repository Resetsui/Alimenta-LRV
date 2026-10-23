import { db } from "@/lib/db";

// v0.19 — correção única do prazo de fechamento para 15:00 de Cuiabá.
//
// História: até a v0.18 todo closeDue era gravado às 17:00 na hora LOCAL do
// servidor — e o servidor (Vercel/Codespace) roda em UTC, ou seja, o prazo
// valia 13:00 no horário de Cuiabá. O aviso "fechamento atrasado" estourava
// 2h antes do combinado (foi o que o gestor viu: "atrasado há 1h" no meio da
// tarde). A regra agora é uma só: closeDue SEMPRE às 19:00 UTC = 15:00 em
// Cuiabá (UTC−4, MT sem horário de verão) — ver CLOSE_HOUR_UTC no calendar.ts.
//
// As semanas que JÁ EXISTEM no banco continuam com 17:00 UTC gravado. Em vez
// de pedir um passo manual de SQL ao gestor, as duas rotas que alimentam as
// telas de prazo (GET /api/weeks e GET /api/dashboard) chamam esta função:
// ela sobe +2h em toda semana com closeDue exatamente 17:00 UTC (o único
// horário que existia antes — default do calendário, edição do Cadastros e
// seed gravavam todos 17:00).
//
// Segurança:
//   · idempotente — depois de subir para 19:00, o predicado (17:00) não casa
//     mais e a função vira um SELECT barato que acha 0 linhas;
//   · atômica — um UPDATE só com o predicado na própria sentença; sob
//     READ COMMITTED duas instâncias da Vercel rodando juntas não somam 2×
//     (+2h+2h): quem bloqueia reavalia o predicado na linha já atualizada;
//   · sem escopo colateral — nunca encosta em closeDue com outro horário
//     (ex.: 19:00 novo, ou um horário que um PATCH futuro venha a gravar).
export async function fixLegacyCloseDue(): Promise<void> {
  const rows = await db.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n
    FROM controle."Week"
    WHERE date_trunc('minute', "closeDue")::time = '17:00:00'`;
  if ((rows[0]?.n ?? 0) === 0) return;
  await db.$executeRaw`
    UPDATE controle."Week"
    SET "closeDue" = "closeDue" + interval '2 hours'
    WHERE date_trunc('minute', "closeDue")::time = '17:00:00'`;
}
