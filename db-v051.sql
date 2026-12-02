-- db-v051.sql — passo de banco do patch v0.51 (rode UMA vez no SQL Editor
-- do Supabase, como o db-v044.sql da v0.44). Idempotente: pode rodar de novo
-- sem erro (IF NOT EXISTS).
--
-- O que faz: cria os índices dos FACETS da tela de Auditoria. Os 3 GROUP BY
-- (userName, action, entity) que alimentam os filtros varriam a tabela
-- INTEIRA a cada carga — e AuditLog é append-only, cresce com todo login e
-- todo save. Com índice, o GROUP BY resolve por índice em vez de seq scan.
-- O entity já estava coberto pelo índice composto [entity, entityId]
-- (prefixo à esquerda); faltavam userName e action.
--
-- CONCURRENTLY não trava escrita durante a criação (a trilha continua
-- gravando). Nota: CREATE INDEX CONCURRENTLY não pode rodar dentro de bloco
-- transacional — se o editor reclamar, rode uma linha por vez sem BEGIN.

CREATE INDEX CONCURRENTLY IF NOT EXISTS "AuditLog_userName_idx" ON controle."AuditLog" ("userName");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AuditLog_action_idx" ON controle."AuditLog" ("action");
