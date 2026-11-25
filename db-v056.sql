-- db-v056.sql — passo de banco do patch v0.56. Idempotente: pode rodar de
-- novo sem erro (IF NOT EXISTS / bloco que ignora restrição já existente).
--
-- ⚠️ AS TABELAS DO APP VIVEM NO SCHEMA "controle", NÃO NO public. O SQL Editor
-- do Supabase abre com search_path=public (o public é do sistema do
-- contratos), por isso todas as referências aqui levam o prefixo "controle."
-- explícito. Se aparecer "relation ... does not exist" mesmo assim, confira se
-- está conectado ao projeto SUPABASE CERTO.
--
-- ALTERNATIVA PREFERIDA: este passo todo é dispensável se você rodar
-- `bun run db:push` no Codespace — tudo daqui está espelhado no
-- prisma/schema.prisma e o push aplica exatamente isso (e nada mais). Depois
-- do push, rode `bun run db:generate` para o client do Prisma conhecer os
-- modelos novos. O SQL abaixo é para o caso de aplicar pelo editor sem acesso
-- ao Codespace — mas, mesmo assim, o `bun run db:generate` é OBRIGATÓRIO onde o
-- app roda (sem ele a tela de contagem dá erro de "model desconhecido").
--
-- O que faz (Estoque CD — contagem física, v0.56):
--   1. Cria controle."StockCount" — o cabeçalho de cada contagem (nº
--      sequencial, situação, quem iniciou/concluiu, observação).
--   2. Cria controle."StockCountItem" — uma linha por item contado: o valor
--      contado, o saldo que o sistema tinha NA HORA (físico e comprometido) e,
--      se a correção já foi aplicada, para quanto o físico foi ajustado.
--   3. Acrescenta "countId" em controle."StockMovement" — liga o movimento de
--      ajuste (AJUSTE_POS / AJUSTE_NEG) à contagem que o originou. Aceita
--      nulo: todos os movimentos que já existem ficam como estão.
--
-- NADA aqui altera saldo: são só tabelas/colunas novas. Os movimentos antigos
-- (inclusive os INVENTARIO, que continuam contando no físico) não são tocados.

CREATE TABLE IF NOT EXISTS controle."StockCount" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'EM_ANDAMENTO',
    "note" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedBy" TEXT NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "finishedBy" TEXT,

    CONSTRAINT "StockCount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS controle."StockCountItem" (
    "id" TEXT NOT NULL,
    "countId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "counted" DOUBLE PRECISION NOT NULL,
    "systemPhysical" DOUBLE PRECISION NOT NULL,
    "systemCommitted" DOUBLE PRECISION NOT NULL,
    "adjustedQty" DOUBLE PRECISION,
    "adjustedAt" TIMESTAMP(3),
    "adjustedBy" TEXT,

    CONSTRAINT "StockCountItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StockCount_number_key" ON controle."StockCount"("number");
CREATE INDEX IF NOT EXISTS "StockCountItem_productId_idx" ON controle."StockCountItem"("productId");
CREATE UNIQUE INDEX IF NOT EXISTS "StockCountItem_countId_productId_key" ON controle."StockCountItem"("countId", "productId");

ALTER TABLE controle."StockMovement" ADD COLUMN IF NOT EXISTS "countId" TEXT;
CREATE INDEX IF NOT EXISTS "StockMovement_countId_idx" ON controle."StockMovement"("countId");

-- Chaves estrangeiras (o Postgres não tem ADD CONSTRAINT IF NOT EXISTS: o
-- bloco abaixo ignora a que já existe, para o arquivo poder rodar 2×)
DO $$
BEGIN
  ALTER TABLE controle."StockMovement"
    ADD CONSTRAINT "StockMovement_countId_fkey"
    FOREIGN KEY ("countId") REFERENCES controle."StockCount"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE controle."StockCountItem"
    ADD CONSTRAINT "StockCountItem_countId_fkey"
    FOREIGN KEY ("countId") REFERENCES controle."StockCount"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE controle."StockCountItem"
    ADD CONSTRAINT "StockCountItem_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES controle."Product"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
