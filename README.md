# LRV Alimenta · v0.1

Sistema de **Controle de Pedidos de Insumos da Alimentação Escolar** — Prefeitura de Lucas do Rio Verde · MT.

Substitui as 3 planilhas (controle, fornecedor e estocáveis do CD) por um fluxo único:
**uma digitação só**, semana como centro de tudo, estoque que nunca mente.

- Stack: Next.js 16 · React 19 · TypeScript · Tailwind 4 · shadcn/ui · Prisma 6 · NextAuth v4
- Banco: Supabase (PostgreSQL) em produção · SQLite em dev
- Fluxo: lançamento (qui/sex W-2) → fechamento (sex W-2) → despacho CD (qui/sex W-1) → consumo (semana W)

---

## Subir em 5 minutos (Codespace → Supabase → Vercel)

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

### 2. Supabase (mesmo projeto do sistema de contratos — sem risco)

1. No painel do Supabase do contratos: **Settings → Database → Connection string → URI**
2. Crie uma **role só de leitura** para o futuro espelho do contratos (o controle nunca escreve lá):
   ```sql
   create role contratos_ro nosuperlogin noinherit;
   grant usage on schema public to contratos_ro;
   grant select on all tables in schema public to contratos_ro;
   ```
3. No arquivo `prisma/schema.prisma`, troque **uma linha**:
   ```prisma
   datasource db {
     provider = "postgresql"   // era "sqlite"
     url      = env("DATABASE_URL")
   }
   ```

### 3. Variáveis de ambiente

Crie o `.env` na raiz do Codespace (copie de `.env.example`):

```bash
DATABASE_URL="postgresql://postgres:[SENHA]@db.[PROJETO].supabase.co:5432/postgres"
NEXTAUTH_SECRET="$(openssl rand -base64 32)"
NEXTAUTH_URL="http://localhost:3000"
```

### 4. Primeira execução

```bash
bun install            # ou npm install
bun run db:push        # cria as tabelas
bun run seed           # popula com os dados reais (escolas, produtos, licitações, calendário)
bun run dev            # http://localhost:3000
```

**Contas do seed (troque as senhas depois):**

| Conta | Email | Senha |
|---|---|---|
| Gestor | `admin@lrv.mt.gov.br` | `Admin@2026` |
| Nutrição (4) | `nutri1..4@lrv.mt.gov.br` | `Nutri@2026` |
| Estocista CD | `cd@lrv.mt.gov.br` | `Cd@2026` |

### 5. Vercel

1. Importe o repositório em [vercel.com/new](https://vercel.com/new)
2. Environment Variables: cole `DATABASE_URL`, `NEXTAUTH_SECRET` (gere outro) e
   `NEXTAUTH_URL="https://[seu-app].vercel.app"`
3. Deploy. Pronto.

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
- **Distribuição** (admin): cotas travadas no saldo licitado, **rodízio** entre fornecedores
  (escola inteira, nunca quebrada), encaixe ajustável à mão, gera pedidos (A4) e guias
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
do estoque, plano de fases e o desenho da integração com o sistema de contratos) está em
`docs/BLUEPRINT.md` — consultar antes de mudar qualquer regra de fluxo.
