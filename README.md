LRV Alimenta — patch v0.6.15
Primeiro acesso por convite (cadastro da senha pela própria pessoa) e uso simultâneo
Aplicar sobre a v0.6.14. Este zip contém só os arquivos que mudaram.

════════════════════════════════════════════════════════════════
1. BACKUP OBRIGATÓRIO — ANTES DE QUALQUER PASSO
════════════════════════════════════════════════════════════════
Entre como Adm → Gestão e consulta → Backup → "Baixar backup" e guarde o
arquivo JSON (ex.: backup-lrv-alimenta-AAAA-MM-DD.json).
Sem esse arquivo não há como voltar atrás no banco. Não pule este passo.

════════════════════════════════════════════════════════════════
2. BANCO (obrigatório — o código novo lê as colunas criadas aqui)
════════════════════════════════════════════════════════════════
No Supabase: SQL Editor → cole o conteúdo INTEIRO de db-v0615.sql → Run.
Execute uma vez só (repetir não causa erro). O script apenas acrescenta
colunas na tabela de usuários:
ALTER TABLE controle."User" ADD COLUMN IF NOT EXISTS "senhaPendente" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE controle."User" ADD COLUMN IF NOT EXISTS "conviteExpiraEm" TIMESTAMP(3);
ALTER TABLE controle."User" ADD COLUMN IF NOT EXISTS "senhaAlteradaEm" TIMESTAMP(3);
Ordem importa: o sistema antigo continua funcionando depois do SQL, mas o
código novo NÃO funciona antes dele (o login passaria a dar erro).

════════════════════════════════════════════════════════════════
3. ARQUIVOS
════════════════════════════════════════════════════════════════
Copie as pastas src/ e prisma/ e o arquivo db-v0615.sql para a raiz do
projeto, substituindo os arquivos existentes (são os mesmos caminhos).
Nenhum pacote novo é necessário (o package.json não mudou).

════════════════════════════════════════════════════════════════
4. PUBLICAR E CONFERIR
════════════════════════════════════════════════════════════════
Envie para o GitHub e aguarde o deploy da Vercel. Se você roda o projeto no
seu computador, rode antes:  npx prisma generate
Para conferir: baixe o backup de novo — o campo "versao" do arquivo deve ser
"v0.615".

Depois siga Alimenta-LRV-v0.6.15-notas-de-teste.txt para o teste de aceite.
Como o Adm deixou de definir senha: contas novas são criadas só com nome,
e-mail e papel; a pessoa entra com o e-mail e a senha em branco e cadastra a
senha na tela que abre sozinha (convite de 7 dias). Quem esqueceu a senha usa
"Redefinir acesso" na aba Usuários.
