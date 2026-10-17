# LRV Alimenta · v0.1

Sistema de **Controle de Pedidos de Insumos da Alimentação Escolar** — Prefeitura de Lucas do Rio Verde · MT.

Substitui as 3 planilhas (controle, fornecedor e estocáveis do CD) por um fluxo único:
**uma digitação só**, semana como centro de tudo, estoque que nunca mente.

- Stack: Next.js 16 · React 19 · TypeScript · Tailwind 4 · shadcn/ui · Prisma 6 · NextAuth v4
- Banco: PostgreSQL (Supabase — o mesmo do sistema de contratos, sem risco: o LRV Alimenta
  só escreve no schema próprio `controle`; no do contratos ele tem permissão de LEITURA apenas)
- Fluxo: lançamento (qui/sex W-2) → fechamento (sex W-2) → despacho CD (qui/sex W-1) → consumo (semana W)

---

## Subir em 5 passos (Codespace → Supabase → Vercel)

> ✅ **Pré-requisito já feito:** a role `controle_app` e o schema `controle` já foram criados
> no Supabase (passo 1 concluído). Guarde a senha do `controle_app` — ela é usada abaixo.

### 1. GitHub + Codespace

1. Crie um repositório **privado** chamado `lrv-alimenta` (sem README, sem .gitignore, sem licença)
2. **Code → Codespaces → Create codespace on main**
3. Faça upload do ZIP e descompacte na raiz:
   ```bash
   unzip lrv-alimenta-v0.1.zip -d . && rm lrv-alimenta-v0.1.zip
   ```
4. Commit inicial:
   ```bash
   git add . && git commit -m "feat: LRV Alimenta v0.1" && git push origin main
   ```

### 2. Conexão com o banco (a única configuração)

1. No painel do Supabase do contratos, clique em **Connect** (ou Settings → Database)
2. Abra **Connection Pooling** e copie a URI do pooler (host `...pooler.supabase.com`)
3. Crie o `.env` na raiz do Codespace — só duas coisas:

   ```bash
   cp .env.example .env
   echo "NEXTAUTH_SECRET=$(openssl rand -base64 32)" >> .env
   ```

   Agora edite **uma única linha** do `.env` — a `DATABASE_URL` — colando a URI
   do pooler e trocando **só o usuário e a senha**:

   ```env
   DATABASE_URL="postgresql://controle_app.zdfkxnbzhyykrpmlrebz:[SENHA]@aws-0-[REGIAO].pooler.supabase.com:5432/postgres?schema=controle"
   ```

   > ⚠️ O final **`?schema=controle` é obrigatório** — é ele que aponta o sistema para o
   > espaço próprio dele. Sem ele, o banco recusa por segurança.
   > E a URL do preview do Codespace é detectada automaticamente — nada mais a configurar.

### 3. Primeira execução

```bash
bun install            # ou npm install
bun run db:push        # cria as tabelas no schema controle
bun run seed           # popula com os dados reais (escolas, produtos, licitações, calendário)
bun run dev            # abra o preview da porta 3000 no Codespace
```

> A URL de login do preview é detectada automaticamente no Codespace — nada a configurar.
> Se a porta não abrir sozinha: aba **Ports** → clique com o direito na 3000 → **Open in Browser**.

**Contas do seed (troque as senhas no primeiro dia!):**

| Conta | Email | Senha |
|---|---|---|
| Gestor | `admin@lrv.mt.gov.br` | `Admin@2026` |
| Nutrição (4) | `nutri1..4@lrv.mt.gov.br` | `Nutri@2026` |
| Estocista CD | `cd@lrv.mt.gov.br` | `Cd@2026` |

### 4. Vercel (colocar no ar para a equipe)

1. Importe o repositório em [vercel.com/new](https://vercel.com/new)
2. Environment Variables — as mesmas 3:
   - `DATABASE_URL` = **a mesma URI do pooler** que você usou no Codespace
   - `NEXTAUTH_SECRET` = gere outro (`openssl rand -base64 32`)
   - `NEXTAUTH_URL` = `https://[seu-app].vercel.app` (o link que o Vercel mostrar)
3. Deploy. Pronto — acesse de qualquer computador ou tablet.

### 5. Se algo der errado (os 3 erros clássicos)

| Erro | Causa | Solução |
|---|---|---|
| `permission denied for schema public` | faltou o `?schema=controle` no fim da URL | adicione e rode `bun run db:push` de novo |
| `password authentication failed` | senha do `controle_app` errada | confira a senha (é a que você criou no passo 1) |
| `ETIMEDOUT` / conexão recusada | URL de conexão direta (`db.zdfk...`) | use a URI do **Connection Pooling** (host `...pooler.supabase.com`) |

> Patches futuros: descompacte o zip novo por cima (`unzip -o`) e rode `bun run db:push` se o schema mudou.

---

## Comandos de referência

| Comando | O que faz |
|---|---|
| `bun run dev` | servidor de desenvolvimento (porta 3000) |
| `bun run db:push` | aplica o schema no banco |
| `bun run seed` | recria o banco com os dados reais + demo (idempotente) |
| `bun run lint` | ESLint |
| `bun run build` | build de produção |

---

## O que já está no ar (v0.1)

- **Lançamento por escola** com digitação contínua (Enter/setas navegam, salva ao sair do campo)
  e saldo ao lado do produto; acima do saldo = célula vermelha + aviso, mas deixa lançar
- **Grade de conferência** — todas as escolas lado a lado, totais por produto
- **Fechamento da semana** (admin) com **reserva de estoque** na hora — anti-saldo-fantasma
- **Distribuição** (admin): cotas travadas no **saldo empenhado** (unidades e R$, como no
  sistema de contratos), **rodízio** entre fornecedores (escola inteira, nunca quebrada),
  encaixe ajustável à mão, gera pedidos (A4) e guias
- **Guias de despacho** 2 vias na mesma página, por escola ou lote completo, agrupadas por rota
- **Lançamento extra pós-despacho** — guia suplementar com motivo, nunca toca no que saiu
- **Estoque CD** em 4 camadas por evento: físico · comprometido · a despachar · disponível
- **Relatórios** mensal / semestral / anual / por escola — export XLSX + impressão A4,
  valor estimado opcional
- **Cadastros**: escolas (contatos + CC merendeiras), produtos (marca aprovada, ordem),
  fornecedores (itens licitados), usuários (contas próprias), calendário (datas arrastáveis)
- **Auditoria** append-only com motivo obrigatório em reabertura/suplemento
- **Dark mode** e instalação como app (PWA)

## Decisões de arquitetura → `docs/BLUEPRINT.md`

O blueprint completo (regras de edição por estado, motor de distribuição, modelo anti-fantasma
do estoque, semântica confirmada dos saldos empenhados, plano de fases e o desenho da integração
com o sistema de contratos) está em `docs/BLUEPRINT.md` — consultar antes de mudar qualquer
regra de fluxo.
