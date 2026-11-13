-- db-v053.sql — passo de banco do patch v0.53. Idempotente: pode rodar de
-- novo sem erro (IF NOT EXISTS).
--
-- ⚠️ v0.53.1 — AS TABELAS DO APP VIVEM NO SCHEMA "controle", NÃO NO public.
-- O SQL Editor do Supabase abre com search_path=public (o public é do
-- sistema do contratos), por isso todas as referências aqui levam o prefixo
-- "controle." explícito. Se aparecer "relation ... does not exist" mesmo
-- assim, confira se está conectado ao projeto SUPABASE CERTO.
--
-- ALTERNATIVA PREFERIDA: este passo todo é dispensável se você rodar
-- `bun run db:push` no Codespace — tudo daqui está espelhado no
-- prisma/schema.prisma e o push aplica exatamente isso (e nada mais). O SQL
-- abaixo é para o caso de aplicar pelo editor sem acesso ao Codespace.
--
-- O que faz (auditoria v0.52, itens M8 e M9):
--   1. Índices das consultas de USAGE da tela Cadastros — os GROUP BY de
--      WeekEntry/DispatchGuide/Fit (por schoolId) e de SupplierOrder/Fit
--      (por supplierId) usavam índices cuja coluna à esquerda era outra
--      ([weekId, schoolId], [weekId, supplierId]) ou não existiam: com o
--      histórico crescendo, virava seq scan em TODA abertura do Cadastros.
--   2. UNIQUE (weekId, number) em DispatchGuide — a numeração sequencial
--      por semana era garantida apenas pelo lock lógico (lockWeek) do
--      código. O unique endurece no banco: qualquer caminho que esqueça o
--      lock esbarra em erro em vez de gravar guia duplicada silenciosamente.
--      Antes de criar, o SELECT de verificação mostra se já existe
--      duplicata (não deveria — o lock funcionou até aqui); se aparecer,
--      NÃO rode o ALTER e me avise.
--
-- CONCURRENTLY não trava escrita durante a criação. Nota: CREATE INDEX
-- CONCURRENTLY não roda dentro de bloco transacional — se o editor
-- reclamar, rode uma linha por vez sem BEGIN.

-- (verificação — apenas olhar o resultado; deve voltar 0 linhas)
SELECT "weekId", "number", count(*) FROM controle."DispatchGuide" GROUP BY "weekId", "number" HAVING count(*) > 1;

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "DispatchGuide_weekId_number_key" ON controle."DispatchGuide" ("weekId", "number");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "WeekEntry_schoolId_idx" ON controle."WeekEntry" ("schoolId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "DispatchGuide_schoolId_idx" ON controle."DispatchGuide" ("schoolId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Fit_schoolId_idx" ON controle."Fit" ("schoolId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "SupplierOrder_supplierId_idx" ON controle."SupplierOrder" ("supplierId");

-- Nota: se você já rodou o db:push em vez deste SQL, tudo acima já existe —
-- este arquivo pode ser ignorado (os nomes de índice são os mesmos que o
-- Prisma gera, então um não conflita com o outro).
