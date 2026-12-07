-- db-v0615.sql — passo de banco do patch v0.6.15. Idempotente: pode rodar de
-- novo sem efeito extra.
--
-- ⚠️ AS TABELAS DO APP VIVEM NO SCHEMA "controle", NÃO NO public. O SQL Editor
-- do Supabase abre com search_path=public, por isso a referência leva o
-- prefixo "controle." explícito. Confira também se está no projeto CERTO.
--
-- ⚠️ ANTES DE RODAR: faça o backup do sistema (tela de Adm → Backup) e baixe
-- o arquivo JSON. Este passo só ADICIONA colunas na tabela de usuários — não
-- apaga nem altera nenhum dado que já existe — mas o backup é a regra para
-- qualquer mudança no banco.
--
-- O que faz (v0.6.15 — criação de usuário só com e-mail):
--   "senhaPendente"   — a conta nasce aguardando o primeiro acesso. Quem já
--                       existe recebe "false" e continua entrando com a senha
--                       de sempre (nada muda para os usuários atuais).
--   "conviteExpiraEm" — até quando a pessoa pode entrar sem senha para cadastrar
--                       a senha definitiva (7 dias; o Adm renova se precisar).
--   "senhaAlteradaEm" — instante em que a senha vigente foi criada, trocada ou
--                       redefinida. Cada login grava esse instante na sessão;
--                       quando os dois deixam de bater (senha trocada pelo Adm,
--                       acesso redefinido), a sessão antiga cai na hora.
ALTER TABLE controle."User" ADD COLUMN IF NOT EXISTS "senhaPendente" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE controle."User" ADD COLUMN IF NOT EXISTS "conviteExpiraEm" TIMESTAMP(3);
ALTER TABLE controle."User" ADD COLUMN IF NOT EXISTS "senhaAlteradaEm" TIMESTAMP(3);
