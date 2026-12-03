-- db-v0611.sql — passo de banco do patch v0.6.11. Idempotente: pode rodar de
-- novo sem efeito extra.
--
-- ⚠️ AS TABELAS DO APP VIVEM NO SCHEMA "controle", NÃO NO public. O SQL Editor
-- do Supabase abre com search_path=public, por isso a referência leva o
-- prefixo "controle." explícito. Confira também se está no projeto CERTO.
--
-- O que faz (v0.6.11 — autor real dos movimentos automáticos):
--   A ponte do contratos (sincronização) criava os movimentos de entrada do CD
--   com createdBy = usuário logado que apertou o botão — no histórico real,
--   tudo aparecia como "Wender Silva". Hoje a sync grava createdBy = "sync"
--   (exibe "Contratos (auto)"). Este passo reatribui as linhas antigas: toda
--   nota da ponte começa com "Contratos ·" (noteOf do sync-saldos).
--
--   O /api/stock JÁ exibe essas linhas como "Contratos (auto)" pela nota, então
--   a tela fica certa mesmo sem rodar aqui — este UPDATE deixa o banco fiel
--   (filtros e buscas por autor passam a contar direito).
UPDATE controle."StockMovement"
SET "createdBy" = 'sync'
WHERE "createdBy" <> 'sync'
  AND note LIKE 'Contratos ·%';
