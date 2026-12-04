# LRV Alimenta · v0.6.12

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
   unzip Alimenta-LRV-v0.1.zip -d . && rm Alimenta-LRV-v0.1.zip
   ```
4. Commit inicial:
   ```bash
   git add . && git commit -m "feat: LRV Alimenta v0.1" && git push origin main
   ```

### 2. Conexão com o banco (a única configuração)

1. No painel do Supabase do contratos, clique em **Connect** (ou Settings → Database)
2. Escolha **Session pooler** — não "Direct" (inacessível a partir do Codespace/Vercel no
   plano gratuito — erro `ETIMEDOUT`) nem "Transaction pooler" (incompatível com os comandos
   de preparação do banco). Copie a URI (host `...pooler.supabase.com`, porta `5432`)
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
   > No usuário, troque apenas `postgres` por `controle_app` — o sufixo
   > `.zdfkxnbzhyykrpmlrebz` (depois do ponto) **deve continuar**.
   > E a URL do preview do Codespace é detectada automaticamente — nada mais a configurar.

### 3. Primeira execução

> ⚠️ O Codespace **não vem com o `bun` instalado** — instale com uma linha (só uma vez,
> ~10 segundos) antes de rodar os comandos:
>
> ```bash
> curl -fsSL https://bun.sh/install | bash && source ~/.bashrc
> ```

```bash
bun install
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
| `password authentication failed` (P1000) | senha do `controle_app` não bate: digitada diferente no `.env`, ou contém símbolos que a URL não entende (`@ : / # % *` etc.) | redefina no SQL Editor: `alter role controle_app password '...'` usando **só letras, números e hífen** (16+); atualize o `.env` e rode `bun run db:push` de novo |
| `ETIMEDOUT` / conexão recusada | URL de conexão direta (`db.zdfk...`) | use a URI do **Session pooler** (host `...pooler.supabase.com`) |
| `max clients reached ... pool_size: 15` (EMAXCONNSESSION) | mais de 15 conexões abertas ao mesmo tempo (2+ terminais de dev, `db:push` e o site na Vercel juntos) | desde a v0.15 cada processo se limita sozinho; se voltar: feche terminais extras de `bun run dev`, reinicie o dev e espere ~5 min |

**Dica — regravar a senha sem errar o formato** (elimina colchetes esquecidos, espaços,
arquivo não salvo e edição do arquivo errado de uma vez). Cole a linha **inteira** e digite
a senha quando ela pedir (fica oculta na tela):

```bash
read -p "Senha do controle_app: " -s SENHA && echo && sed -i "s|^DATABASE_URL=.*|DATABASE_URL=\"postgresql://controle_app.zdfkxnbzhyykrpmlrebz:${SENHA}@aws-1-sa-east-1.pooler.supabase.com:5432/postgres?schema=controle\"|" .env && echo "✓ linha DATABASE_URL regravada"
```

> Patches futuros: descompacte o zip novo por cima (`unzip -o`) e rode `bun run db:push` se o schema mudou.

---

## Atualizando para a v0.6.14 (conferência cega com dupla digitação lado a lado + atalho "ir conferir" no fechamento + nome do arquivo do pedido "DATA - FORNECEDOR (Vn)" + nomes simplificados no impresso; sem passo de banco, ~1 min + deploy)

Rodada de conferência, revisada sobre a base v0.6.13 (o pacote de origem tinha
derrubado de novo o rótulo "Nutricionista" e a trava "corrigir estoque é só do
Adm" — ambos restaurados; o resto do pacote entra como veio):

1. **Conferência cega refeita** (`blind-check-dialog` + nova lib pura
   `lib/blind-check.ts` com testes): a 1ª e a 2ª digitação aparecem lado a
   lado por item, divididas em **Diferentes / Só na 2ª / Só na 1ª**, com
   pré-seleção inteligente (a leitura mais recente do papel vence; item que
   sumiu da 2ª digitação mantém o da 1ª), botões de lote "usar 1ª / usar 2ª",
   valor próprio por item e um resumo do que vai ser salvo antes de confirmar.
   Os endpoints e os payloads NÃO mudaram.
2. **Fechamento travado agora leva direto à pendência**: o dialog de fechamento
   (e o hero do painel) ganhou atalho "ir conferir" — na lista de escolas não
   conferidas, o clique abre a conferência já na escola.
3. **Busca normalizada em tudo** (ignora acentos e maiúsculas — a mesma
   `normalizeSearch` da grade): escolas, produtos, vínculos, usuários,
   calendário, relatórios, pedido extra e as contagens físicas; as contagens
   também ganham chips **Todos / Diferenças / Pendentes** com contagem ao vivo
   e busca dentro do detalhe da contagem. Botões-ícone dos cadastros agora têm
   `aria-label`/`title` (acessibilidade).
4. **Impresso do fornecedor com nome simplificado**: as linhas de produto
   (semanal e extras, papel e tela) usam o nome do CADASTRO — igual à grade de
   lançamento — em vez do nome bruto da licitação; a licitação continua como
   tooltip na tela de pedidos. As linhas do impresso passam a ordenar
   alfabeticamente pelo nome exibido.
5. **Nome do arquivo gerado**: o navegador usa o título do documento como nome
   do PDF — pedido do fornecedor sai **"21.12.2026 - COOPERLAF (V2)"**: data de
   INÍCIO da semana (DD.MM.AAAA, a mesma do rótulo "Semana 21/12") + nome do
   fornecedor + versão quando houve redistribuição (V2, V3…; a V1 NÃO leva
   sufixo). "Todos os fornecedores" → "21.12.2026 - Pedidos (todos os
   fornecedores)"; extra → "21.12.2026 - Extra - FORNECEDOR"; guias também
   nomeiam ("21.12.2026 - Guia 12 - Cr. Três Rios"). Para usar a data de
   ENTREGA no lugar, trocar `orders.week.startDate` por `orders.week.delivery`
   na função `doPrint` do impressos.tsx.

**Conferência rápida:** 1) abra a conferência cega de uma escola com itens já
digitados antes → painel novo com as duas digitações e o resumo; mude valores,
use os botões de lote e salve; 2) feche uma semana com escola sem conferir →
clique "ir conferir" na escola listada; 3) imprima o pedido de um fornecedor →
salve como PDF → o arquivo sugerido segue "DATA - FORNECEDOR"; force uma
redistribuição da semana → o mesmo pedido vira "(V2)"; 4) no impresso, o
produto mostra o nome do cadastro (o da licitação só no tooltip, na tela);
5) busque "coe" no cadastro de escolas → acha "Cooperlaf…" sem acento.

**Arquivos:** `lib/blind-check.ts` (+ teste) NOVOS; `blind-check-dialog.tsx`,
`close-week-dialog.tsx`, `extra-order-dialog.tsx`, `stock-count-dialog.tsx`,
`stock-count-history.tsx`, `views/{lancamento,dashboard,distribuicao,cadastros,
relatorios,impressos}.tsx`, `api/orders/route.ts` (envia `startDate` da semana),
`README.md`.

1. Faça upload do `Alimenta-LRV-v0.6.14-patch-conferencia.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.6.14-patch-conferencia.zip
   ```
2. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.6.14: conferência cega com dupla digitação, atalho para pendências no fechamento, nome de arquivo DATA - FORNECEDOR (Vn) e nomes simplificados no impresso do fornecedor" && git push origin main
   ```

---

Rodada de acabamento visual, revisada sobre a base v0.6.12 (o patch de origem
havia sido gerado sobre uma base antiga e traria de volta rótulos e colunas que
já saíram — os ajustes de coerência estão no fim desta seção):

1. **Loader da nutricionista** (`NutritionistLoader`): ilustração vetorial
   animada de uma nutricionista de jaleco conferindo uma planilha (com
   responsivo a "reduzir movimento" do sistema) substitui os skeletons de
   carregamento no painel, lançamento, distribuição, impressos, estoque,
   relatórios, cadastros e auditoria — e o splash inicial da tela de login.
2. **Saudação por turno** no cabeçalho do painel: "Bom dia, Wender" / "Boa
   tarde,…" discreta, ao lado do título "Central da semana" (`lib/greeting.ts`,
   com testes).
3. **Ilustrações de estado vazio** (`EmptyIllustration`): prancheta e lupa
   editoriais nos vazios de lançamentos, relatórios, busca do estoque,
   auditoria, impressos e distribuição.
4. **Selo de marcos** (`MilestoneCheck`): check esmeralda animado ao "100%
   conferido" (conferência cega) e nos toasts de "semana fechada" e
   "distribuição confirmada".
5. **Transição entre abas mais direta**: fade de entrada imediato no lugar da
   transição de saída/apresentação encadeada.
6. **Ícones do PWA atualizados** (192, 512 e 512 maskable — o manifesto já os
   referencia; nada a configurar).

**Ajustes de coerência aplicados sobre o patch de origem** (importante): o
pacote original foi gerado a partir de uma base ANTERIOR à v0.6.12 e, aplicado
puro, teria (a) devolvido o botão "Ajuste manual" para todos, (b) trazido de
volta a coluna duplicada "A despachar" e (c) revertido o rótulo "Nutricionista"
— além de não compilar (`toDispatchPct` e o prop `adm` não existem mais). Esta
versão traz exatamente o mesmo visual, portado para a base atual: nada das
regras da v0.6.12 mudou.

**Conferência rápida:** 1) recarregue o sistema → splash da nutricionista no
login e loader nas telas ao trocar de semana; 2) painel mostra a saudação do
turno com seu primeiro nome; 3) estoque como estoquista continua SEM "Ajuste
manual" e a tabela do saldo segue sem a coluna "A despachar"; 4) menu lateral
segue mostrando "Nutricionista"; 5) feche uma semana → toast com o selo
esmeralda; 6) instale como app no celular → ícone novo.

**Arquivos:** `main-app.tsx`, `views/{dashboard,lancamento,distribuicao,impressos,
estoque,relatorios,cadastros,auditoria}.tsx`, `blind-check-dialog.tsx`,
`close-week-dialog.tsx`, NOVOS `nutritionist-loader.tsx`, `empty-illustration.tsx`,
`milestone-check.tsx`, `lib/greeting.ts` (+ teste), ícones em `public/`, `README.md`.

1. Faça upload do `Alimenta-LRV-v0.6.13-patch-personalidade.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.6.13-patch-personalidade.zip
   ```
2. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.6.13: personalidade visual (loader da nutricionista, saudação por turno, ilustrações de estado vazio, selo de marcos, ícones novos) portada para a base v0.6.12" && git push origin main
   ```

---

Três mudanças desta rodada:

**1. As duas alavancas perigosas do Estoque CD ficam SOMENTE no Adm.** O botão
**Ajuste manual** (define o saldo físico sem nota e sem contagem) e os botões
**"Corrigir para o contado"** / **"Corrigir todas as diferenças"** (no detalhe da
contagem física) desaparecem para Nutricionista e Estoquista. O bloqueio de
verdade é no servidor: `POST /api/stock/contagem` recusa as ações `adjust` e
`manual` com 403 para quem não é Adm — e como a sessão relê o papel do banco a
cada request, promover/rebaixar alguém vale na hora. O **alerta de divergência
continua aparecendo para todos** (é prestação de conta): quem não é Adm lê
**"correção pelo Adm"** na coluna de correção. A contagem em si (iniciar,
salvar, concluir, reabrir, cancelar) continua para Adm + Nutricionista +
Estoquista.

**2. A coluna "A despachar" fundiu com o "Comprometido" — eram o mesmo número.**
No motor de saldo a reserva (RESERVA) nasce no fechamento da semana e só sai
quando a guia é confirmada (RESERVA_RELEASE + DESPACHO na mesma transação);
logo "reservado e ainda não despachado" = "comprometido", sempre. A tabela do
saldo agora mostra Produto · Código · Composição · Físico · Comprometido ·
Disponível, e o card operacional **"A despachar"** continua no topo (itens com
guia pendente). De quebra, isso corrige um defeito real: a barra de composição
somava comprometido + a despachar como se fossem camadas distintas — o
comprometido entrava **duas vezes** e o card **"Reserva alta" (≥70%)** disparava
antes da hora (60% de reserva real chegava a valer 71% na conta antiga). Agora a
barra é a composição do físico: Livre + Comprometido (+ Déficit) soma 100%.

**3. O papel exibido como "Nutrição" agora é "Nutricionista".** Muda só o
RÓTULO em toda a interface (menu lateral, cadastro de usuários, avisos de
permissão, mensagens de API e auditoria) — a chave interna continua `NUTRI`,
nenhum dado de banco muda, nenhum usuário precisa ser recriado.

**Conferência rápida:** 1) entre como estoquista (`cd@…`) → Estoque CD sem o
botão "Ajuste manual" e, numa contagem concluída com diferença, "correção pelo
Adm" no lugar do botão; 2) como Adm os botões funcionam; 3) na tabela do saldo
não existe mais a coluna "A despachar" (e o card segue no topo); 4) o menu
lateral mostra "Nutricionista" para as contas de nutrição.

**Arquivos:** `api/stock/contagem/route.ts`, `api/stock/route.ts`, `views/estoque.tsx`,
`stock-count-history.tsx`, `lib/stock-layers.ts` (+ `.test.ts`), `lib/roles.ts`,
`lib/auth.ts`, rótulos de papel em `main-app.tsx`, `views/cadastros.tsx`,
`views/dashboard.tsx`, `views/distribuicao.tsx` e mensagens de permissão nas
rotas de API, `README.md`.

1. Faça upload do `Alimenta-LRV-v0.6.12-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.6.12-patch.zip
   ```
2. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.6.12: ajuste manual e correção da contagem só no Adm (UI+API); coluna 'A despachar' fundida no Comprometido (corrige barra/Reserva alta); papel exibido como Nutricionista" && git push origin main
   ```

---

## Atualizando para a v0.6.11 (painel com números de verdade + Estoque CD só com estocável + autor real dos movimentos; passo de banco opcional, ~2 min + deploy)

Três quebras reais atrás do redesenho visual, mais uma regra que faltava no Estoque CD:

1. **Semana em foco com números de verdade.** O novo herói da página inicial lia
   `data.schoolPulse` e `data.resumo`, que a API nunca mandava — ficava
   **"0/0 · 0% da rede"**, conferência 0/0 e estimativa R$ 0/0 linhas para sempre.
   O `/api/dashboard` agora monta, para a semana em foco: o pulso escola a escola
   (lançou / pendente de conferência / sem lançamento — mesma régua das pendências:
   escolas ativas, fora a padaria), a conferência e a **estimativa pela MESMA
   receita da grade** (`estimateRef` no semestre da semana) — o número do painel
   bate com o do lançamento.
2. **Recebimentos do CD só com estocável.** A aba listava tudo que foi conferido
   lá, inclusive **perecível** (que é entrega direta às escolas e não passa pelo CD)
   e item sem casamento. Agora só estocável aparece — o "A caminho" da mesma aba
   também passa a exibir só o que entra no CD (item sem casamento fica, porque não
   dá para classificar; depois de uma sync ele casa e a regra age).
3. **Movimentos com autor de verdade.** A ponte do contratos gravava os movimentos
   de entrada com o usuário logado que rodou a sync — tudo aparecia como
   "Wender Silva". Agora grava `sync` (exibe **"Contratos (auto)"**) e as linhas
   antigas (nota `Contratos · …`) também exibem a origem, mesmo antes do passo de
   banco. `db-v0611.sql` reatribui o histórico de uma vez (opcional: a tela já fica
   certa sem ele).
4. **Estocável com preço no 1º semestre**: é o MESMO reparo da v0.6.10 — rode a
   sincronização uma vez com esta versão aplicada e o 1º sem do item volta ao preço
   do produto (ex.: Pão sem glúten × Jeison 29,33 → 26,50, com 29,33 no 2º sem).

**Conferência rápida:** 1) página inicial → herói mostra `X/N escolas`, % real e
estimativa da semana; 2) Estoque CD › Recebimentos — só estocável na lista;
3) Estoque CD › Movimentos — entradas do contratos com "Contratos (auto)";
4) sincronizar e conferir o 1º/2º sem de um estocável em Cadastros › Fornecedores.

**Arquivos:** `api/dashboard/route.ts`, `api/stock/route.ts`, `api/sync-saldos/route.ts`,
`views/estoque.tsx`, `db-v0611.sql` (novo), `README.md`.

1. Faça upload do `Alimenta-LRV-v0.6.11-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.6.11-patch.zip
   ```
2. **Passo de banco OPCIONAL** (só para deixar o histórico fiel; a tela já mostra
   certo sem ele) — rode uma vez no SQL Editor do Supabase: `db-v0611.sql`.
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.6.11: painel com pulse/resumo reais; Estoque CD só estocável; movimentos do contratos com autor 'sync'" && git push origin main
   ```

---

## Atualizando para a v0.63 (produtos duplicados + seção 3 do relatório; sem passo de banco, ~1 min + deploy)

Duas frentes: o bug dos **produtos duplicados** (gêmeos entre categorias — o catálogo
tem itens puxados do contrato E itens de fora dele com o mesmo nome) e os 5 itens de
UX/UI da **seção 3** do relatório que sobraram da série v0.58–v0.62.

1. **Nada de produto ativo com nome repetido, em categoria NENHUMA.** As guardas do
   cadastro (v0.17/v0.23) só olhavam a MESMA categoria — e o catálogo nasce da
   sincronização com o contratos em uma categoria própria ("IMPORTADOS DO CONTRATOS"),
   então o mesmo item podia existir ativo nas duas. Agora POST e PATCH recusam (409)
   nome repetido entre ativos, comparando com a MESMA normalização da sincronização
   (minúsculas/acentos/pontuação — `lib/slug.ts`). O fluxo recomendado continua o da
   v0.23: desativar o antigo → renomear o importado para o nome bonito.
2. **Selo "duplicata?" no cadastro.** A lista de produtos marca os ativos que têm
   outro ativo com o mesmo nome (qualquer categoria) ou o mesmo código de CD — passe
   o mouse no selo para ver com quem conflita. É o mapa para a limpeza (documento
   `Investigacao-produtos-duplicados.md` no pacote).
3. **Seletor de produto com busca** nas janelas do Estoque CD (movimentação e ajuste
   manual): eram ~230 itens só de rolagem; agora digita e acha (`ProductCombobox`).
4. **"Perda / baixa" de verdade.** O botão sempre registrava PERDA, mas o tipo BAIXA
   já existia na API e no histórico. O diálogo agora escolhe o tipo (o título e o
   registro seguem a escolha). E o rótulo "release (despacho)" virou "liberação
   (despacho)".
5. **Acessibilidade**: o X de fechar dos diálogos e da gaveta tem área de toque
   36×36 (era 16×16) e nome acessível em português (lia "Close"); os lápis de editar
   do cadastro e o "detalhes técnicos" da Auditoria também têm alvo maior e nome
   acessível.
6. **Aviso do calendário por papel**: o Estoquista (que não tem Cadastros) ouve
   "o calendário do ano é gerado **pelo Adm**" em vez de uma tela que ele não tem.

**Conferência rápida:** 1) Cadastros › Produtos — tentar criar um produto com nome
igual a outro ativo de OUTRA categoria → 409 com a categoria onde ele está; 2) ver os
selos "duplicata?" (passe o mouse); 3) Estoque CD › Perda / baixa — buscar o produto
digitando, escolher "Baixa" e registrar — o histórico mostra "baixa"; 4) X de um
diálogo com teclado/leitor de tela → "Fechar".

**Arquivos:** `api/products/route.ts`, `api/sync-saldos/route.ts`, `lib/slug.ts` (novo),
`components/product-combobox.tsx` (novo), `views/cadastros.tsx`, `views/estoque.tsx`,
`stock-count-history.tsx`, `views/dashboard.tsx`, `views/auditoria.tsx`,
`ui/dialog.tsx`, `ui/sheet.tsx`, `README.md`. **Passo de banco:** não.

1. Faça upload do `Alimenta-LRV-v0.63-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.63-patch.zip
   ```
2. **Sem passo de banco** — não rode `db:push`, SQL nem seed.
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.63: guarda de produto duplicado em categoria nenhuma + selo no cadastro; seletor com busca; Perda/Baixa de verdade; acessibilidade dos botões (seção 3)" && git push origin main
   ```

---

## Atualizando para a v0.62 (tela Auditoria: período, paginação e CSV — achado D17 da auditoria; sem passo de banco, ~1 min + deploy)

Último lote da auditoria da base v0.56 (relatório `Auditoria-v056-relatorio.md`). A tela Auditoria
mostrava só os 300 registros mais recentes — para consultar um mês antigo era obrigatório acertar
outro filtro, e trocar dois filtros rápido podia deixar na tela a resposta do filtro antigo. O patch
leva **2 arquivos** (`views/auditoria.tsx` e `api/audit/route.ts`), sem passo de banco (a trilha já
tem índice de data).

1. **Filtro por período.** Campos "de" e "até" (datas) junto dos demais filtros; o dia considerado é
   o que a tela mostra (fuso do navegador) — o "até" inclui o dia inteiro. Data inválida na URL
   responde 422, no mesmo rigor das demais rotas.
2. **Paginação por acúmulo.** O contador agora mostra "300 de 1.240 registros" (o `total` da busca
   vem da API, contado com os MESMOS filtros) e o botão **"Carregar mais — faltam N"** soma 300 por
   clique até esgotar, sem duplicar linhas.
3. **Exportar CSV.** Gera no navegador (sem rota nova de download) o CSV do filtro atual INTEIRO —
   percorre as páginas com teto de segurança de 5.000 linhas e avisa se cortar. Formato pronto para
   planilha: BOM UTF-8, separador `;`, colunas data · usuário · ação · tipo · frase · motivo ·
   detalhes técnicos.
4. **Guarda de sequência.** Só a resposta da carga mais recente atualiza a tela — trocar filtros em
   sequência rápida não mistura resultados.

**Conferência rápida:** 1) filtrar um dia antigo (ex.: o go-live) e conferir que o contador bate com
a trilha; 2) paginar até o fim e ver o botão sumir; 3) exportar o CSV e abrir na planilha (acentos e
`;` corretos); 4) trocar de busca rápido e ver que a lista final corresponde à última.

1. Faça upload do `Alimenta-LRV-v0.62-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.62-patch.zip
   ```
2. **Sem passo de banco** — não rode `db:push`, SQL nem seed.
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.62: Auditoria com período, paginação por acúmulo, total da busca e exportação CSV (D17)" && git push origin main
   ```

---

## Atualizando para a v0.61 (telas: navegação e mensagens — achados D6, D13, D14, D15, D16 da auditoria; sem passo de banco, ~1 min + deploy)

Quarto lote da auditoria da base v0.56 (relatório `Auditoria-v056-relatorio.md`): cinco correções de
comportamento e uma **regressão antiga que os testes desta versão toparam no caminho** (v. "Correção
de regressão" abaixo). O schema do banco NÃO muda — não rode `db:push`, SQL nem seed. O patch leva
**4 arquivos** (`cadastros.tsx`, `dashboard.tsx`, `app-store.ts` e `api/weeks/route.ts` — a API entra
porque a lista de anos do calendário precisava voltar a ter só anos reais, v. D6).

1. **"Preparar ano" esperto (D6).** O botão da aba Calendário passou a oferecer o 1º ano a partir do
   selecionado que ainda não existe (o selecionado conta: em janeiro, com o ano novo ainda não
   preparado, ele oferece o próprio ano corrente — antes oferecia o seguinte). Quando o ano seguinte
   já está preparado, o botão some (era o bug: oferecia "Preparar 2027" com 2027 existente e, ao
   confirmar, a janela ficava aberta no erro 409). Agora a janela fecha no 409 e a lista recalcula.
   Para isso, o GET de semanas passou a devolver SÓ anos reais (antes misturava "ano corrente + 1"
   fantasma na mesma lista — o cliente não conseguia saber se o ano seguinte existia).
2. **Pendência "aguardando distribuição" para Estoquista (D13).** Vira aviso estático (sem clique,
   sem seta): a distribuição é do Adm/Nutrição — mesma distinção por papel que o cartão do topo já
   fazia. Antes o clique abria a Distribuição restrita e parava num beco sem saída. Para Adm e
   Nutrição continua botão clicável normal.
3. **Calendário do Iniciar no celular (D14).** Abaixo de 640px o cartão usa a variante compacta
   (rótulo de semana em 92px, células e números menores): a semana inteira — domingo a sábado — cabe
   nos 358px úteis de uma tela de 390px. Antes a coluna de domingo ficava fora do cartão. No desktop
   nada muda.
4. **Mensagem de erro em português (D15).** Falha de servidor sem mensagem no corpo deixa de mostrar
   "Erro 500" e passa a dizer: "Não foi possível concluir — nada foi alterado. Tente de novo; se
   persistir, avise o Adm." O código HTTP segue registrado no console (e no objeto do erro) para o
   suporte.
5. **Zerar saldo licitado no padrão do sistema (D16).** O único `window.confirm` nativo do sistema
   (Fornecedores › item licitado) virou `AlertDialog` — o confirm nativo não acompanhava o tema
   escuro e o "não exibir mais diálogos" do navegador fazia o zerar parar de funcionar naquele
   navegador para sempre. Cancelar volta ao diálogo do item sem gravar; confirmar grava.

**Correção de regressão (achada testando o item 5):** desde a v0.54, o "Salvar" do item licitado
falhava SEMPRE com "Fornecedor não encontrado" — o PATCH passou a conferir a existência do
fornecedor pelo `id` do corpo, mas a tela mandava o id do ITEM LICITADO nesse campo. Cada id voltou
ao seu lugar (fornecedor no topo do corpo, item dentro de `licit.id`) e o salvar voltou a gravar.

**Conferência rápida:** 1) Cadastros › Calendário: com o ano seguinte já preparado, não há botão
"Preparar"; selecionando um ano anterior, ele aparece e prepara; 2) como Estoquista, a pendência
"aguardando distribuição" no Iniciar não clica; 3) no celular, o calendário do Iniciar mostra a
semana inteira; 4) zerar um saldo licitado pergunta na janela padrão do sistema e SALVA.

1. Faça upload do `Alimenta-LRV-v0.61-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.61-patch.zip
   ```
2. **Sem passo de banco** — não rode `db:push`, SQL nem seed.
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.61: Preparar ano esperto (D6), pendência de distribuição por papel (D13), calendário compacto no celular (D14), erro em português (D15), zerar saldo no AlertDialog (D16) + regressão do salvar item licitado (v0.54)" && git push origin main
   ```

---

## Atualizando para a v0.60 (janelas: o resto do sistema — achado D2 da auditoria; sem passo de banco, ~1 min + deploy)

Terceiro lote da auditoria da base v0.56 (relatório `Auditoria-v056-relatorio.md`): fecha o
achado **D2** — as janelas que ficaram fora da v0.57. Mesma receita já validada lá: cada
`max-w-*` sem `sm:` virou `sm:max-w-[min(Xrem,calc(100%-2rem))]`, com X = a largura que a
janela sempre pediu. Mudança só de apresentação; o schema do banco NÃO muda — não rode
`db:push`, SQL nem seed. São **24 janelas em 8 arquivos** (as 22 do plano + 2 que surgiram
com a v0.58: as pequenas de contagem, e 2 que a contagem da auditoria não separou — a 2ª
janela do estoque e a do cancelamento de contagem; todas com o mesmo defeito e a mesma
correção).

**O que mudou na prática:**

- **Desktop:** quem pedia 672 ou 768px volta a abrir com 672/768 (hoje era cortado para 512)
  e quem pedia 384/448 deixa de ser alargado para 512. "Rotas de impressão", "2ª digitação
  cega" e "Pedido Extra Fornecedor" voltam ao tamanho cheio; as confirmações pequenas deixam
  de parecer gigantes.
- **Celular:** todas as janelas passam a ter a margem de 16px de cada lado que o padrão do
  sistema já prevê (hoje encostam nas bordas e a "2ª digitação" transborda 8px — agora cabem
  nos 358px úteis de uma tela de 390px).
- **Tablet (768px):** quem pede mais que 736px é limitado à tela com a mesma margem — é o
  `min()` fazendo o trabalho.

**Conferência rápida:** no computador, abra "Rotas de impressão" ou "Pedido Extra
Fornecedor" — a janela abre maior que as demais (672/768px) e centralizada; no celular,
abra qualquer janela (ex.: editar uma escola) — fica com 16px de folga de cada lado, sem
rolagem lateral.

1. Faça upload do `Alimenta-LRV-v0.60-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.60-patch.zip
   ```
2. **Sem passo de banco** — mudança só de classes de apresentação (não rode `db:push`, SQL
   nem seed).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.60: janelas com o padrão min(X, tela-2rem) nas 24 restantes — largura cheia no desktop e margem de 16px no celular (D2)" && git push origin main
   ```

---

## Atualizando para a v0.59 (servidor: acesso, API rígida e cabeçalhos — achados D10–D12 e D18; sem passo de banco, ~1 min + deploy)

Quinto lote da auditoria da base v0.56 (relatório `Auditoria-v056-relatorio.md`): fecha os
achados **D10, D11, D12 e D18**. Nada muda visualmente fora da tela de login; o schema do
banco NÃO muda — não rode `db:push`, SQL nem seed.

**O que mudou:**

- **A lista de usuários é só do Adm de verdade (D10):** `GET /api/users` passou a exigir Adm,
  como já exigiam criar/editar/excluir contas. A tela já escondia a aba de Nutrição e do
  Estoquista — a API agora esconde também (antes, qualquer logado puxava nome, e-mail, papel
  e último acesso de todos os usuários direto pelo navegador).
- **E-mail de login em maiúscula entra (D11):** o servidor normaliza o que foi digitado
  (espaços fora, minúsculas) antes de procurar a conta — `Nutri1@lrv.mt.gov.br` e
  `␣nutri1@lrv.mt.gov.br␣` entram normalmente. O campo de login também pede ao teclado do
  celular para não capitalizar (`autoCapitalize="none"`).
- **Corpo com tipo errado responde 4xx, nunca "Erro 500" (D12):** um guard comum nas rotas de
  escrita (9 arquivos): corpo que não é objeto JSON → 400; `id` que não é string → 422. Os 13
  pontos que a auditoria derrubava com 500 passam a responder como devido — e o POST de
  escolas com `name: ["x"]`, que chegava a CRIAR a escola "x", responde 422 sem criar nada.
  `GET /api/reports?year=zzz` → 422. Nenhum cliente legítimo muda: as telas sempre mandam
  objeto com id string.
- **Cabeçalhos de segurança (D18):** toda resposta ganha `X-Frame-Options: DENY` (a página
  não abre dentro de iframe), `X-Content-Type-Options: nosniff` e `Referrer-Policy:
  strict-origin-when-cross-origin`, e o `X-Powered-By: Next.js` saiu do ar. CSP fica para
  depois — exige teste fino de fontes e scripts.

**Conferência rápida:** 1) logue com o e-mail TODO em maiúscula → entra normalmente;
2) logado como Nutrição, DevTools → Network: `/api/users` responde 403 (a aba Usuários
continua nem aparecendo para esse papel); 3) `curl -sI https://SEU-ENDERECO/` mostra os 3
cabeçalhos e não mostra `X-Powered-By`.

1. Faça upload do `Alimenta-LRV-v0.59-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.59-patch.zip
   ```
2. **Sem passo de banco** — o schema não mudou (não rode `db:push`, SQL nem seed).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.59: /api/users só Adm + login com e-mail maiúsculo + corpo malformado vira 4xx + cabeçalhos de segurança (D10–D12, D18)" && git push origin main
   ```

---

## Atualizando para a v0.58 (contagem e estoque: fluxo completo e API mais rígida — achados D3–D9 da auditoria; sem passo de banco, ~1 min + deploy)

Quarto lote da auditoria da base v0.56 (relatório `Auditoria-v056-relatorio.md`): fecha os
achados **D3, D4, D5, D7, D8 e D9**. Nada muda fora do Estoque CD; o schema do banco NÃO
muda — não rode `db:push`, SQL nem seed.

**O que mudou:**

- **Contagens em paralelo não nascem mais (D3):** duas ou mais chamadas de "Iniciar contagem"
  no mesmo instante se serializam no servidor — quem chega depois recebe a contagem já aberta
  (a tela avisa que ela "foi retomada"). Antes, podiam nascer 2 ou 3 contagens em paralelo,
  invisíveis para a tela para sempre.
- **Excluir produto que já foi contado volta a dar aviso claro (D4):** o histórico de contagem
  física agora conta como histórico — a exclusão responde "Produto com histórico — desative em
  vez de excluir" em vez de "Erro 500" (regressão introduzida pela v0.56).
- **Cancelar e Reabrir contagem ganharam botão (D5):** "Cancelar contagem" (pede motivo; vai
  para a auditoria) na faixa "em andamento" e dentro da janela de contagem; "Reabrir contagem"
  no detalhe de uma contagem concluída que ainda não teve o estoque corrigido. As duas ações
  já existiam na API — faltava a tela.
- **Valores inválidos são rejeitados, nunca viram zero (D7):** a API da contagem e o ajuste
  manual passam a aceitar só números de verdade (0 ou mais). Antes, certos corpos estranhos
  eram aceitos por conversão silenciosa (`true` virava 1, texto só de espaços virava 0 e um
  valor nulo no ajuste manual ZERAVA o estoque físico). A tela nunca envia isso — a mudança
  protege contra corpos malformados, que agora respondem 400/422 em vez de "Erro 500".
- **A observação não se perde mais ao "Salvar e continuar depois" (D8):** a observação da
  contagem viaja junto em todo salvamento, não só na conclusão.
- **Faixa "disponível negativo" ficou sincera (D9):** item com disponível exatamente 0 (sem
  estoque e sem reserva) saiu da faixa — não há nada a cobrir; a lista passa a mostrar só os
  de fato negativos.

**Conferência rápida (Estoque CD):** 1) "Contagem física" → digite um valor e uma observação →
"Salvar e continuar depois" → "Continuar contagem": valor e observação continuam lá; 2) na
faixa azul, "Cancelar contagem" com motivo → a contagem vira "cancelada" no histórico;
3) conclua uma contagem com diferença → "Conferir e corrigir" → "Reabrir contagem" volta ela
para "em andamento"; 4) tente excluir um produto que já foi contado → aviso claro
(não "Erro 500").

1. Faça upload do `Alimenta-LRV-v0.58-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.58-patch.zip
   ```
2. **Sem passo de banco** — o schema não mudou (não rode `db:push`, SQL nem seed).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.58: contagem completa (cancelar/reabrir/observação) + API mais rígida (D3–D9)" && git push origin main
   ```
4. Conferência: rode os 4 passos do bloco acima na tela.

---

## Atualizando para a v0.57 (janelas da contagem física alargadas; sem passo de banco, ~1 min + deploy)

Ajuste pedido depois do deploy da v0.56: a janela da **contagem física** abria
estreita na horizontal e as colunas não cabiam (para ver "Sistema", "Comprometido"
e "Diferença" tinha que rolar a tabela de lado).

**O que mudou:**

- **Janela de contagem** (Estoque CD › Contagem física): de 512px para **896px** de
  largura, sempre deixando 16px de margem de cada lado. As 5 colunas passam a caber
  juntas, sem rolagem horizontal, em telas a partir de 640px. No celular, "Sistema" e
  "Comprometido" viram legenda embaixo do nome do item e sobram 3 colunas, que cabem
  na tela.
- **Janela de detalhe da contagem** (histórico › conferir ou corrigir): de 512px para
  **1024px** de largura, com as mesmas margens. As 7 colunas cabem sem rolagem no
  computador; no celular a tabela rola dentro da própria janela.

Por que estava estreita: a janela padrão do sistema já traz um limite de 512px para
telas a partir de 640px, e a largura pedida pela contagem não tinha o prefixo que a
faz valer — valia sempre o limite padrão.

Este patch contém só esse ajuste. A auditoria completa da base v0.56 (bug, inconsistência,
UX/UI e qualidade de vida no dia a dia) está no relatório `Auditoria-v056-relatorio.md`
anexo, com as correções sugeridas para cada achado — as demais janelas do sistema têm
o mesmo defeito de largura e ficaram para um próximo patch.

1. Faça upload do `Alimenta-LRV-v0.57-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.57-patch.zip
   ```
2. **Sem passo de banco** — o schema não mudou (não rode `db:push`, SQL nem seed).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.57: janelas da contagem física alargadas (colunas cabem sem rolagem)" && git push
   ```
4. Conferência rápida:
   - Estoque CD › **Contagem física**: as cinco colunas (Produto, Sistema,
     Comprometido, Contado, Diferença) aparecem lado a lado, sem barra de rolagem
     embaixo da tabela.
   - Histórico de contagens › abrir uma contagem concluída: as sete colunas cabem
     sem rolagem.

Validado: tsc, ESLint e build verdes (22 rotas e páginas). Arquivos alterados:
`src/components/stock-count-dialog.tsx`, `src/components/stock-count-history.tsx`, `README.md`.

---

## Atualizando para a v0.56 (contagem física do CD + permissões da Nutrição + auditoria em português; no Codespace, ~2 min + deploy)

O que mudou, na ordem em que foi pedido:

1. **Iniciar (calendário)** — clicar numa semana que ainda não foi lançada **não abre mais** a janela de quantidade: a tela leva a pessoa direto para o lançamento. Semana já fechada (ou com lançamentos) continua abrindo a janela como antes (mapa da escola e do fornecedor, mini calendário).
2. **Estoque CD — contagem física (substitui o botão “Inventário”)**. Contar não altera saldo: o valor contado fica registrado ao lado do que o sistema dizia na hora. O histórico de todas as contagens fica na própria tela (“Contagens físicas — histórico”), com número, situação, quem iniciou/encerrou, itens contados e diferenças. No detalhe de cada contagem: contado × sistema na contagem × comprometido × sistema agora, e a correção aplicada (para quanto, quando e por quem).
   - **Corrigir** (só com a contagem concluída): leva o saldo ao valor contado aplicando só a *diferença*. Se houve entrada ou despacho depois da contagem, esses movimentos continuam valendo. O comprometido (reservado para as semanas fechadas) nunca é tocado; se o contado fica **abaixo do comprometido**, nada é aplicado sem confirmação explícita.
   - **Ajuste manual** (botão próprio, marcado como **uso excepcional**): define diretamente o estoque físico de um item, com motivo obrigatório, e fica na auditoria.
   - O botão “Inventário” antigo (um item por vez, que **somava** ao saldo) foi removido; os lançamentos antigos continuam no histórico.
3. **Permissões** — a Nutrição passou a ter as mesmas permissões do Adm (abrir/fechar semana, distribuição, enviar à bandeja, estoque), **exceto mexer em usuários**. Continuam só do Adm: backup, designação de semanas no POST e gestão de usuários.
4. **Auditoria** — as linhas cruas de backend (`cck8rp {"tipo":"INVENTARIO"...}`) viraram frases em português: quem fez, o que fez, em qual item, de quanto para quanto.
5. **Impressos → Enviar à bandeja do contratos** — semana recusada lá pode ser reenviada: o sistema avisa que ela estava recusada e só reenvia com o “Reenviar mesmo assim”.

### Banco (obrigatório — há tabelas novas)

No Codespace, na pasta do projeto, **um dos dois**:

```bash
# ALTERNATIVA PREFERIDA — aplica o schema novo direto
bun run db:push && bun run db:generate
```

ou, se preferem aplicar o SQL manualmente (idempotente — tabelas `StockCount` e `StockCountItem`, coluna `StockMovement.countId`):

```bash
psql "$DATABASE_URL" -f db-v056.sql
bun run db:generate
```

### Arquivos novos

`src/lib/roles.ts`, `src/lib/audit-text.ts`, `src/lib/contagem.ts`, `src/app/api/stock/contagem/route.ts`, `src/components/stock-count-dialog.tsx`, `src/components/stock-count-history.tsx`, `db-v056.sql`.

### Deploy

```bash
git add -A && git commit -m "v0.56" && git push
```

## Atualizando para a v0.55 (depuração pesada nº 3 da auditoria: 1 crítico + 2 baixos; no Codespace, ~2 min + deploy)

Auditoria completa sobre a base v0.54 (as 3 rodadas anteriores re-verificadas
rota a rota). Achados desta rodada — TODOS corrigidos no patch:

- **CRÍTICO — setas apagavam o lançamento** (C1): no Lançamento, navegar com
  as setas ↑↓←→ (ou Tab/click) por cima de células com valor JÁ SALVO apagava
  o conteúdo uma a uma. Mecânica: o auto-save do blur lia o rascunho da
  célula com `?? ""` — célula só PERCORRIDA (foco entrou e saiu sem digitar)
  fabricava um rascunho vazio, `parseQty("")` = 0 e o POST de quantity 0
  DELETA o item no servidor. Reprodução típica: lançar a coluna de uma
  escola, apertar ↑ passando pelas células — cada uma atravessada era zerada
  (inclusive re-navegar apagava o que tinha acabado de digitar: digitar → ↑
  → ↓ voltar → ↑ sair). O mesmo valia para clique-dentro-e-fora. Agora: blur
  sem rascunho não grava NADA; limpar o campo de propósito (rascunho vazio
  "") continua apagando, como sempre.
- **Baixo — limpar o saldo sem confirmação** (B19a): a confirmação de "zerar
  saldo" do item licitado (v0.54) só olhava `=== 0`; LIMPAR o campo mandava
  `null`, o servidor convertia para 0 no mesmo PATCH — saldo zerado sem a
  pergunta. Agora limpar pede a mesma confirmação.
- **Baixo — price2 virava null em silêncio** (B19b): no PATCH de produto,
  o validador de preço do 2º semestre convertia string inválida ("abc") em
  `null` em vez de 422 — o preço sumia sem aviso. Agora devolve 422 nomeado,
  igual ao preço do 1º semestre.

O restante da auditoria (19 rotas re-lidas nas seções críticas, libs de
estoque/distribuição/fechamento, sync-saldos com o lock CAS, XLSX, store,
schema/seed/configs) não achou nada novo — detalhes no relatório
`Auditoria-v054-relatorio.md` anexo.

1. Faça upload do `Alimenta-LRV-v0.55-patch.zip` e descompacte por cima:
   ```bash
   unzip -o Alimenta-LRV-v0.55-patch.zip
   ```
2. Sem passo de banco — o schema não mudou nesta versão.
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.55: depuração nº3 — setas não apagam mais o lançamento (auto-save só em célula digitada), limpar saldo pede confirmação, price2 inválido vira 422" && git push
   ```
4. Conferência rápida (o teste do crítico):
   - Lançamento → digite um valor numa célula com valor salvo, aperte ↑ e
     volte ↓: o valor de cima TEM que continuar lá.
   - Navegue de ↑ por uma coluna toda: nada é apagado, nenhum POST de
     quantity 0 sai (rede do navegador, aba Network).
   - Cadastros → item licitado: LIMPAR o saldo e salvar pede confirmação.

---

## Atualizando para a v0.54 (lote B1–B18 da auditoria: TODOS os baixos; no Codespace, ~3 min + deploy)

> Fecha o **backlog de baixos** inteiro da auditoria 100% — com este patch o
> projeto fica com **zero itens abertos** (0 críticos, 0 médios, 0 baixos).
> Sem passo de banco: nada do schema mudou. Validado: tsc, ESLint e build
> verdes (21 rotas).

**O que mudou, em resumo:**

- **Erros amigáveis onde era 500 cru** (B1–B8): PATCH de semanas valida
  corpo/datas (422); 1ª digitação valida produto e escola (422 em vez de
  P2003); suplemento de guia normaliza quantidade (string não passa mais);
  envio da bandeja avisa quando a tabela da ponte não existe (409); updates
  de usuário/fornecedor/escola conferem o alvo (404 em vez de P2025);
  renomear escola para nome existente é recusado (409); PATCH de produto
  valida preço numericamente (aceita vírgula); ajuste de item licitado sem
  id devolve 422 em vez de cair silenciosamente nos campos de fornecedor.
- **Seed determinístico e honesto** (B9–B11): rodízio com `orderBy` fixo
  (mesmo banco, mesmo resultado); contagem do wipe inclui recebimentos;
  código de item estocável extraído como string ("1.10" não vira "1.1").
- **Ano da semana ativa** (B12): trocar de semana pelo seletor/painel/
  calendário grava o ano CERTO no registro persistido — recarregar abria o
  seletor no ano velho quando a troca cruzava anos.
- **Escola sem rota** (B13): o seletor de rota ganhou "Sem rota" — padaria
  e unidades sem entrega própria não nascem mais com rota A na marra.
- **Zerar saldo licitado pede confirmação** (B14): limpar o campo no diálogo
  do item licitado pergunta antes de gravar 0 (o item sai da distribuição).
- **Zoom liberado no celular** (B15): `maximumScale` removido — travar
  pinch-zoom é falha WCAG 1.4.4 para quem enxerga pouco.
- **~1.100 linhas de código morto removidas** (B16): toast/toaster/sidebar
  do shadcn, use-toast, use-mobile, chart, carousel (o app usa sonner) +
  deps `recharts` e `embla-carousel-react` fora do package.json.
- **Payload da grade emagrecido** (B17): a matriz do Lançamento não envia
  mais campos de cadastro das escolas nem o checkMeta nunca lido.
- **Keys estáveis** (B18): trânsito do estoque, pendências do painel e
  mudanças de sync usam chave composta (produto/fornecedor) em vez do índice.

1. Faça upload do `Alimenta-LRV-v0.54-patch.zip` e descompacte por cima da
   raiz **removendo antes os arquivos mortos** (o `unzip -o` só sobrepõe,
   não apaga — e este patch DELETA componentes que ninguém importa):
   ```bash
   unzip -o Alimenta-LRV-v0.54-patch.zip
   rm -f src/components/ui/toast.tsx src/components/ui/toaster.tsx src/components/ui/sidebar.tsx src/components/ui/chart.tsx src/components/ui/carousel.tsx src/hooks/use-toast.ts src/hooks/use-mobile.ts
   rmdir src/hooks 2>/dev/null || true
   ```
2. Sem passo de banco — o schema não mudou nesta versão.
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.54: lote B1-B18 — validação 422/404/409 nas rotas, seed determinístico, year na semana ativa, escola sem rota, confirmar zerar saldo, zoom WCAG, -1.1k linhas mortas, matriz emagrecida, keys estáveis" && git push
   ```
4. Conferência rápida:
   - Cadastros → editar escola: o seletor de rota mostra "Sem rota" para
     quem não tem rota.
   - Cadastros → item licitado: limpar o saldo e salvar pede confirmação.
   - Celular: pinch-zoom funciona na PWA agora.
   - Painel → clicar numa pendência de outra semana e recarregar: o seletor
     abre no ano da semana nova.

---

## Atualizando para a v0.53 (lote M1–M14 da auditoria: TODOS os médios; no Codespace, ~5 min + deploy)

> Fecha os **14 médios** restantes da auditoria 100% — o projeto fica sem
> nenhum item crítico ou médio aberto (sobram só os baixos, catalogados no
> relatório). Validado: tsc, ESLint e build verdes (21 rotas).

**O que mudou, em resumo:**

- **Atribuições (M1)**: substituição agora é transação única com IDs
  validados — antes, um ID inválido estourava FK DEPOIS de apagar as
  atribuições antigas: sobravam pela metade, num 500 sem rollback.
- **Inventário (M2)**: a checagem de "já tem inventário em 24h" e o create
  viraram atômicos (advisory lock por produto) — duplo-clique gravava
  físico dobrado exatamente como a regra dizia combater.
- **2ª digitação (M3)**: duplo-clique em "Concluir" devolve 409 com
  mensagem amigável em vez de 500 genérico (dados íntegros).
- **Distribuição (M4)**: os % são revalidados contra licitações FRESCAS
  dentro da transação — o sync-saldos podia atualizar saldos no meio e a
  trava validava contra valores velhos.
- **Último admin (M5)**: guarda atômica (advisory lock) no rebaixar e no
  excluir — dois admins agindo no mesmo instante não deixam mais a rede
  sem admin.
- **Sync contratos (M6)**: fase 2 com janela de 18 meses + cancelamentos
  só dos itens espelhados — cada corrida carregava o histórico inteiro de
  pedidos do sistema vizinho, crescendo para sempre.
- **Login (M12)**: trava de força-bruta — 5 tentativas falhadas por e-mail
  em 15 min bloqueiam a 6ª (fail-open: se o contador cair, o login segue).
- **Lançamento (M7)**: a célula em digitação não é mais perdida ao trocar
  de tela — os drafts restantes são reenviados no unmount com keepalive.
- **Teclado (M14)**: cabeçalhos "relançar escola" (grade e conferência) e
  linhas do ranking de unidades agora alcançáveis por Tab + Enter/Espaço.
- **Estoque (M10)**: diálogo de movimento migrou para a régua de digitação
  unificada (`type="text" inputMode="decimal"` + parseQty) — vírgula
  decimal em teclado en-US não é mais devorada.
- **Bandeja (M13)**: chip da situação ganhou seq-guard — trocar de semana
  com a resposta em voo não exibe mais contagem da semana anterior.
- **PWA (M11)**: ícone maskable dedicado (fundo opaco, logo na safe zone
  de 80%) + `id` e `lang` no manifest.
- **Banco (M8+M9)**: índices para as consultas de usage do Cadastros
  (groupBy por escola/fornecedor sem seq scan) + **unique (weekId, number)**
  em DispatchGuide endurecendo a numeração de guias no banco.

1. Faça upload do `Alimenta-LRV-v0.53-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.53-patch.zip
   ```
2. **PASSO DE BANCO (novidade deste patch)** — duas formas, o resultado é o
   mesmo:
   - **Preferida (`db push`)**: no Codespace, rode `bun run db:push` —
     tudo do passo (4 índices + unique de numeração de guia) está espelhado
     no `prisma/schema.prisma` e o push aplica exatamente isso, nada mais.
   - **Alternativa (SQL Editor do Supabase)**: rode o conteúdo do
     `db-v053.sql` (idempotente). ⚠️ As tabelas do app vivem no schema
     **`controle`** e o editor abre no `public` — o arquivo já foi corrigido
     (v0.53.1) com o prefixo `controle.` em todas as referências. O SELECT
     de verificação no topo deve voltar **0 linhas** antes do CREATE UNIQUE
     — se voltar algo, não rode o resto e me avise.
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.53: lote M1-M14 — atribuições transacionais, inventário atômico, 409 amigável na conferência, revalidação de % na tx, guarda de admin atômica, janela no sync, rate-limit de login, drafts no unmount, teclado nos relançar/ranking, input decimal no estoque, seq-guard no chip, ícone maskable, índices + unique de guia" && git push
   ```
4. Conferência rápida:
   - Cadastros: abrir a tela continua normal (índices novos por baixo).
   - Login: errar a senha 5× seguidas bloqueia por 15 min, com os minutos
     restantes na mensagem.
   - Lançamento: digitar numa célula e TROCAR de tela imediatamente — ao
     voltar, o valor está lá (era perdido antes).
   - PWA: reinstalar o app no celular — ícone sem cantos cortados.

---

## Atualizando para a v0.52 (auditoria 100%: 3 críticos corrigidos + 2 mudanças de produção; no Codespace, ~4 min + deploy)

> **Auditoria completa do projeto** (rotas, libs, schema, seed, frontend —
> relatório em `download/Auditoria-v052-relatorio.md`): 3 críticos, ~14
> médios, ~25 baixos. Este patch entrega os 3 críticos, 4 médios e as
> **2 mudanças pedidas para produção**. Os médios restantes estão
> catalogados no relatório para os próximos patches. Validado: tsc, ESLint
> e build verdes (21 rotas).

**O que mudou, em resumo:**

- **Mudança 1 — popup de relançamento não repete mais**: a memória de
  "já convidei esta escola" agora vive em sessionStorage **por semana** —
  sai da tela de Lançamento, volta, e o popup NÃO volta a listar as
  pendentes que você já dispensou (morre só ao fechar a aba; no dia
  seguinte o lembrete retorna). E o convite passa a mirar **só a escola
  que você acabou de editar**, não mais "a primeira pendente da grade" —
  escola intocada não recebe popup do nada. O badge de pendente na
  coluna continua como sempre.
- **Mudança 2 — Pedido Extra só com a semana FECHADA**: "Extra fornecedor"
  e "Extra estocável" (Lançamento e Impressos) só aparecem com semana
  FECHADA/ENVIADA — e a **API re-confere** (409 em semana ABERTA):
  esconder botão não é controle de acesso.
- **CRÍTICO — reabrir semana não commita mais estado inválido**: na
  corrida reabrir × confirmar despacho, o banco podia ficar com semana
  ABERTA + despacho físico confirmado + reservas não devolvidas,
  commitadas e sem saída. Agora a re-checagem interna DESFAZ a transação.
- **CRÍTICO — tema escuro sobrevive ao reload**: o next-themes lia uma
  chave que ninguém escrevia e aplicava "light" DEPOIS do script
  pré-paint — o dark sumia no reload e todo toast era claro. Uma linha
  (`storageKey="lrv-theme"`).
- **CRÍTICO — Calendário mostrava datas na véspera**: semana de 26/10
  aparecia 25/10 na lista e no XLSX (fuso UTC-4 sobre data meia-noite
  UTC). O formulário ao lado mostrava o dia certo — lista e edição
  divergiam.
- **Nutricionista não vê mais botões de movimento no Estoque** (a API já
  barrava com 403; a UI não deveria oferecer).

1. Faça upload do `Alimenta-LRV-v0.52-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.52-patch.zip
   ```
2. **SEM passo de banco**.
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.52: auditoria 100% — reopen transacional (throw), tema dark no reload, datas do calendário sem véspera, popup de relançamento 1x por escola (sessionStorage), pedido extra só com semana fechada (UI+API), estoque sem botões para nutricionista" && git push
   ```
4. Conferência rápida:
   - Lançamento: lance numa escola, dispense o popup, SAIA da tela e
     volte — o popup não reaparece; o badge da coluna segue lá.
   - Semana ABERTA: os botões "Extra fornecedor/estocável" não aparecem
     (aparecem após fechar).
   - Tema escuro: F5 — continua escuro, e o toast também.
   - Calendário: datas da lista = datas do formulário de edição.

---

## Atualizando para a v0.51 (auditoria final: 1 crítico + 2 médios + baixos; no Codespace, ~4 min + deploy)

> **A auditoria da versão 20261112-1911 encontrou um crítico de produção** —
> o fechamento de semana ia falhar com P2024 (pool timeout) na Vercel — mais
> dois médios e os baixos de higiene. Tudo em um patch só. Validado: tsc,
> ESLint e build verdes (21 rotas).

**O que mudou, em resumo:**

- **CRÍTICO — fechar semana não falha mais em produção**: a re-checagem que
  a v0.49 moveu para DENTRO da transação do fechamento tinha UMA consulta
  (licitações dos perecíveis) ainda no cliente global (`db`) em vez do
  cliente da transação. Com `connection_limit=1` na Vercel, a transação
  segura a única conexão e a consulta esperava 10s no pool para então
  estourar P2024 → o fechamento caía com 500. No dev (limite 3) funcionava
  — por isso passou nos testes. Agora lê pelo MESMO `client` (uma palavra).
- **Suplemento entra no padrão de trava do ciclo**: o status "ENVIADA" era
  conferido FORA da transação — uma reabertura exatamente durante um
  suplemento em voo deixaria a guia nascer em semana ABERTA. Agora
  `lockWeek` + re-conferência do status DENTRO da transação (mesmo padrão
  de lançamento/fechamento/distribuição desde v0.43/45).
- **Auditoria não fica lenta com o tempo**: os 3 GROUP BY dos filtros
  (usuário, ação, entidade) varriam a tabela INTEIRA a cada carga — e ela
  é append-only, cresce com todo login. Índices novos em `userName` e
  `action` (o `entity` já era coberto pelo índice composto).
- **Histórico do estoque não perde movimento de item reclassificado**: a
  consulta só trazia produtos estocáveis — um item que deixou de ser
  estocável sumia da lista (o dado ficava no banco). Agora o histórico
  resolve o nome de qualquer produto que ainda exista no cadastro.
- **Reabrir semana no Calendário atualiza o seletor do topo**: o badge de
  status da semana ativa ficava velho até navegar; agora `bumpWeeks()`.
- **Preview da semana no painel fica mais leve**: o agregado "por item"
  (substituído pela aba Fornecedores na v0.36) saiu do payload — eram KBs
  montados e trafegados a cada abertura.
- **PWA instala no Android**: PNGs 192/512 no manifest (Chrome raster
  prefere PNG; o SVG continua como último da lista).
- **Limpezas**: `nextGuideNumber` (dead code) removido; `package.json` com
  o nome de verdade (`alimenta-lrv`); script `scripts/gen-pwa-icons.mjs`
  regenera os PNGs a partir do SVG se o ícone mudar.

1. Faça upload do `Alimenta-LRV-v0.51-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.51-patch.zip
   ```
2. **Passo de banco** (índices da Auditoria — idempotente): abra o SQL
   Editor do Supabase e rode o conteúdo do `db-v051.sql` (uma linha por
   vez se o editor reclamar de `CONCURRENTLY` em bloco transacional).
   Alternativa: `bun run db:push` também cria (sem CONCURRENTLY).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.51: crítico do fechamento (P2024 em produção), suplemento com lockWeek, índices da auditoria, histórico de estoque p/ reclassificados, bumpWeeks no reopen, payload do preview sem porItem, PWA com PNG" && git push
   ```
4. Conferência rápida:
   - **A prova do crítico (importante)**: no preview Vercel (produção), com
     uma semana com perecíveis lançados, feche a semana — tem que fechar em
     segundos e criar as reservas, SEM erro P2024/timeout.
   - Abra Auditoria: filtros de ação e usuário carregam como sempre (agora
     por índice).
   - Reabra uma semana pelo Calendário: o badge do seletor do topo muda na
     hora.
   - No celular Android, "Instalar app" oferece ícone rasterizado.

---

## Atualizando para a v0.50 (higiene — os baixos da auditoria; no Codespace, ~3 min + deploy)

> **A última leva da auditoria** — os itens "baixo" (higiene) que ficaram
> para depois. Nada disso quebra dado; cada um era um atrito ou um rastro
> faltando. Validado: tsc, ESLint e build verdes; a SQL nova do
> `distribuicao` testada contra Postgres real (9/9).

**O que mudou, em resumo:**

- **1ª digitação deixa rastro**: a auditoria registrava conferência e
  resolução, mas o INÍCIO do lançamento da escola não aparecia — agora
  marca "LANÇAR" uma vez por escola/semana (não por tecla).
- **Reabrir limpa o fechamento**: `closedAt`/`closedBy` de semana ABERTA
  era metadado órfão no banco.
- **"Enviada em" volta a dizer a verdade**: o comentário prometia preservar
  a 1ª envia, mas reabrir → re-distribuir SOBRESCREVIA o `sentAt` (o filtro
  só protegia quem ainda estava ENVIADA). Agora `COALESCE` mantém a data
  original.
- **Guia impressa leva a marca aprovada** (ela já vinha da API e nunca saía
  no papel — o conferente do CD precisa dela) e o **lote A4 sai na
  ordenação da tela**: rota natural ("Rota 2" antes de "Rota 10" — que
  também vale para a lista em tela) e nº da guia dentro da rota.
- **XLSX numérico de verdade**: "Custo por aluno/dia" e "por refeição" sem
  valor agora saem com a célula VAZIA (antes ia texto "—" misturado com
  números e a coluna virava texto no Excel).
- **Escola não nasce duplicada**: POST de escola confere nome (ignorando
  maiúsculas) e recusa repetido.
- **Sem flash claro no escuro**: o tema é aplicado ANTES do primeiro paint
  (o localStorage só era lido depois de montar a página).
- **Dinheiro numa receita só** no cadastro (o `ref.` usava formatação
  própria; relatórios mantém 3 casas de propósito — custo por aluno/dia é
  centavo pequeno).
- **Auditoria não derruba com `take=abc`** (cai no default), **excluir
  usuário é transacional** (atribuições + conta juntos) e **o seed limpa
  Recebimentos e Settings** (restaurar por cima não deixa órfão que
  re-duplica ENTRADA na próxima sincronização).
- **Comentários do schema em dia**: semestre é ago–JAN (não ago–dez),
  `monthIndex` inclui janeiro, fases atuais, fim do typo "DISTRIBUTe".
- **"Prefeitura" não é Infantil**: o reconhecedor de fase por nome exigia
  "Pré" SEM "escola" — `pr[eé]` pegava o "Pre" de "Prefeitura".

**Verificados e já corretos (sem mudança):** `parseQty` já trava quantidade
negativa (v0.45); a busca da conferência cega já casa `licitName` (v0.45);
o fail-open do auth com banco caído segue como tradeoff documentado.

1. Faça upload do `Alimenta-LRV-v0.50-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.50-patch.zip
   ```
2. **SEM passo de banco** (só comentários mudaram no schema).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.50: higiene da auditoria — 1ª digitação na auditoria, reopen limpa fechamento, sentAt preservado, marca aprovada na guia, ordenação natural do lote, XLSX numérico, escola sem duplicado, tema sem flash, take=abc, delete de usuário transacional, seed completo, comentários do schema" && git push
   ```
4. Conferência rápida:
   - Primeiro lançamento de uma escola na semana aparece na Auditoria
     (ação LANÇAR, uma linha por escola).
   - Reabra uma semana fechada: o detalhe no painel não mostra mais
     "fechou X por Y" (ela está aberta de novo).
   - Reabra → re-distribua → envie: "enviada em" mantém a DATA ORIGINAL.
   - Imprima "Todas as guias": sai ordenado por rota natural e a marca
     aprovada aparece no item (quando cadastrada).
   - Exporte o XLSX do relatório: colunas de custo vazias em vez de "—".
   - Com o tema escuro, dê Ctrl+F5: sem flash claro.

---

## Atualizando para a v0.49 (os médios que a v0.46 não pegou — no Codespace, ~3 min + deploy)

> **A auditoria tinha 12 médios; a v0.46 entregou 8.** Restaram os itens
> abaixo (a conversa original documenta cada um) — este patch fecha a lista.
> Validação: tsc, ESLint e build verdes; o motor de saldo re-testado contra
> Postgres real (8/8), porque o `stockLayers` e o `closeCheck` mudaram de
> assinatura para rodar DENTRO da transação de fechamento.

**O que mudou, em resumo:**

- **Fechar semana re-checa DENTRO da transação** (médio da corrida
  close-check × close): a trava advisory entra primeiro e a checagem que
  TRAVA (conferências em aberto) re-roda dentro — uma 2ª digitação que
  nascesse entre o clique e o close não passa mais.
- **Envio à bandeja é UMA transação** (queda no meio = estado misto): os N
  fornecedores, os SUPERADO e a varredura de fantasmas gravam juntos ou
  nada — idempotente como já era (re-enviar refaz).
- **PATCH de semana não reescreve histórico**: o deslocamento em cadeia
  para de mover semanas ENVIADAS (a entrega aconteceu — data é fato);
  closeDue recebido como dia puro nasce 19h UTC (convenção v0.19 — antes
  virava meia-noite e a semana "fechava" 19h mais cedo); e a startDate não
  atravessa a virada do ano (400 com mensagem clara — monte as semanas no
  ano novo pelo calendário).
- **price2 = 0 é "não tem"**: a licitação salvada com 0 no 2º semestre
  sumia da média e o fallback do cadastro virava R$ 0 (`??` → `||`).
- **Ajuste fino à prova de vírgula**: digitou "12,5" no saldo? `type=number`
  devolvia vazio, `Number("")` gravava 0 e o saldo ZERAVA sem aviso. Os 4
  campos viraram string-bruta + `parseQty` (mesmo padrão da grade) e o
  servidor também entende vírgula.
- **Suplemento honesto**: item inválido (produto desconhecido, não-estocável,
  quantidade ≤ 0) volta NOMEADO no 422 — nada gravado; guia suplementar
  confirmada não nasce mais VAZIA; a auditoria conta o que foi APLICADO e o
  toast mostra esse número; o select lista TODAS as escolas da semana (só
  quem já tinha guia conseguia receber extra — exatamente o caso do extra).
- **Auto-save falhado fica visível**: badge persistente no Lançamento
  ("N células NÃO salvas") com botão **Tentar de novo** — o rascunho local
  continuava parecendo salvo, e só um toast fugaz avisava.
- **Rodízio cruza a virada do ano**: o "último fornecedor" da escola agora
  olha ~400 dias de histórico (não só o ano da semana) — em janeiro o
  encaixe não volta a repetir o fornecedor de dezembro.
- **Painel sem número absurdo**: padaria/produção sai da base "sem lançar"
  (não lança — dessensibilizava o aviso) e escola inativada depois de
  lançar sai do numerador ("27/26 escolas" — >100%).
- **Impressos: as 3 colunas fixas do Pedidos com offsets reais** — todas
  estavam `right-0` e EMPILHAVAM na mesma borda ao rolar horizontal.

1. Faça upload do `Alimenta-LRV-v0.49-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.49-patch.zip
   ```
2. **SEM passo de banco** (o schema não mudou).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.49: médios restantes da auditoria — re-check do fechamento na transação, bandeja atômica, PATCH de semana não reescreve ENVIADAS, price2=0, ajuste fino à prova de vírgula, suplemento honesto, badge de auto-save, rodízio na virada do ano, painel sem >100%, stickies com offsets" && git push
   ```
4. Conferência rápida:
   - Abra o fechamento de uma semana conferida: fecha normal. Com uma
     conferência em aberto: trava — e em OUTRA aba faça a conferência
     durante o diálogo: o close re-checa e trava de verdade.
   - Lançamento: desligue a rede, edite uma célula, religue — o badge
     "NÃO salva" aparece e "Tentar de novo" grava.
   - Ajuste fino de um item licitado: digite "12,5" no saldo — grava 12,5
     (antes virava 0 e travava a distribuição).
   - Suplemento: o select agora lista todas as escolas; tente um item com
     quantidade vazia — volta erro nomeado, nada gravado.
   - Distribuição de janeiro (se houver): o encaixe lembra o fornecedor de
     dezembro do ano anterior.

---

## Atualizando para a v0.48 (CORREÇÃO do erro 500 — no Codespace, ~2 min + deploy)

> **Causa do 500:** o SQL do `stockLayers` (otimização da v0.46) pedia a
> coluna `product_id`, mas o `StockMovement` é tabela sem `@map` — as
> colunas são camelCase (`"productId"`, padrão Prisma). O Postgres rejeitou
> (`42703` → P2010) e toda página que toca estoque — painel, tela de
> estoque, fechamento — devolveu 500. O build não pega isso: `tsc` e o
> Next não validam SQL cru; só agora o código rodou pela primeira vez
> contra o banco real (a v0.46 nunca tinha buildado). A correção foi
> **testada contra um Postgres real** com o schema de produção: agregação
> física/reservado/disponível, filtro por produto e o UPDATE de datas do
> `weeks` — 8/8 testes verdes, incluindo uma prova negativa (o SQL antigo
> falha com exatamente o erro de produção).

1. Faça upload do `Alimenta-LRV-v0.48-patch.zip` e descompacte por cima da
   raiz (o zip contém só `README.md` e `src/lib/estoque.ts` — o nome do
   arquivo no comando abaixo é o nome real do zip):
   ```bash
   unzip -o Alimenta-LRV-v0.48-patch.zip
   ```
2. **SEM passo de banco** (o schema não mudou).
3. Confira a correção:
   ```bash
   grep -c '"productId"' src/lib/estoque.ts   # 4 (3 no SQL + 1 no comentário)
   ```
4. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.48: fix — stockLayers usava product_id em tabela camelCase (42703/500)" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
5. Conferência rápida (tudo que era 500 volta a abrir):
   - Painel da semana abre com pendências e histórico do ciclo.
   - **Estoque** (saldo físico/reservado/disponível por produto) abre e
     mostra os valores; lança uma ENTRADA e confira que o físico sobe.
   - **Fechamento** abre e lista as escolas.
   - Sincronização de saldos (`sync-saldos`) continua com a leitura
     protegida por try/catch no schema `public` do contratos.

---

## Atualizando para a v0.47 (REPARO do deploy — no Codespace, ~3 min + deploy)

> **O deploy da v0.46 quebrou o build na Vercel** — e a causa não está no
> código da v0.46 (que builda verde): o repositório ficou **sem os arquivos
> da v0.45**. O log prova: o build reclamou de `lockWeek` ausente do
> `db.ts` e `parseQty` ausente do `app-store.ts` — as duas exportações que
> a v0.45 criou — e o `lancamento.tsx` nem chegou a reclamar do
> `parseQty`, porque lá ele é a versão antiga. Em algum momento o zip da
> v0.45 não foi aplicado (ou não foi aplicado inteiro) ao clone que
> recebeu os commits.

**A correção é um zip só:** a v0.47 traz a **UNIÃO v0.45 + v0.46** (20
arquivos). Os 7 arquivos que só a v0.45 mudou (`db.ts`, `app-store.ts`,
`lancamento.tsx`, `main-app.tsx`, e as rotas `guides`, `reports` e
`sync-saldos`) voltam ao repositório na versão atual, já com as mudanças
da v0.46 por cima. É idempotente: arquivo que já está certo é
sobrescrito com o mesmo conteúdo.

1. Faça upload do `Alimenta-LRV-v0.47-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.47-patch.zip
   ```
2. **SEM passo de banco** (o schema não mudou).
3. Confira que os 7 arquivos-chave entraram no estado novo:
   ```bash
   grep -c lockWeek src/lib/db.ts          # ≥ 1
   grep -c parseQty src/store/app-store.ts # ≥ 2
   ```
4. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.47: reparo — união v0.45+v0.46 (repositório tinha perdido os arquivos da v0.45: lockWeek/parseQty ausentes quebravam o build)" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
5. Conferência rápida (mesma da v0.46, agora com tudo no ar):
   - Painel de uma semana ABERTA com escolas lançadas mas não conferidas:
     a pendência "X escolas sem conferência (2ª digitação) — trava o
     fechamento" aparece.
   - Abra o fechamento de uma semana e, em OUTRA aba, troque a semana;
     confirme o fechamento no diálogo: a semana CERTA é fechada.
   - Distribuição: expanda "Escolas encaixadas" num produto — fornecedor,
     quantidade e "N alunos · M refeições/dia" por escola.
   - Detalhe de uma semana FECHADA no painel: "fechou {data} por {nome}".

---

## Atualizando para a v0.46 (patch — no Codespace, ~3 min + deploy)

> **Os médios da auditoria completa** — a leva de bugs que não corrompiam
> dado, mas mostravam número errado, escondiam pendência que trava o
> fechamento e deixavam o sistema mais lento a cada semana de histórico.
> Um dos itens da lista original (guia órfã, apagar items→guia) já tinha
> virado transação na v0.45 e outros dois se verificaram OK no código
> atual — este patch entrega os 8 que restavam de verdade.

**O que mudou, em resumo:**

- **Pendências do painel = fechamento, de verdade.** "Escolas lançaram"
  agora conta lançamento REAL (quantidade > 0) no painel E no fechamento —
  linha que só existe como artefato da 2ª digitação (quantidade 0) não
  conta mais a escola como "lançou" (o painel dizia "0 escolas sem lançar"
  para semana que o fechamento ia travar). E o painel ganhou a pendência
  que faltava: **escolas sem conferência**, a que TRAVA o fechamento —
  ícone próprio, atalho para o Lançamento.
- **Guard de semana nos 4 diálogos.** Fechar semana, conferência cega,
  pedido extra e suplemento capturam a semana na ABERTURA: com a semana
  ativa sincronizada entre abas (v0.45), trocar a semana num atalho
  enquanto o diálogo está aberto não redireciona mais o POST para a semana
  errada. A distribuição ganhou o mesmo guard no confirmar, mais o
  seq-guard da carga que o Lançamento ganhou na v0.45.
- **Régua de capacidade no encaixe (a "capacidade morta" entrou no motor).**
  Cada produto distribuído agora expande "Escolas encaixadas (N)": o
  fornecedor de cada escola, a quantidade e a capacidade de referência
  (alunos × refeições/dia; padaria aparece "sem alunos"). O encaixe segue
  pelo PEDIDO — a capacidade é a régua de sanidade que só existia no
  relatório até aqui.
- **stockLayers agregado no SQL.** O motor de saldo carregava TODO o
  histórico de movimentos de estoque em memória e somava linha a linha —
  painel, fechamento e tela de estoque pagavam essa conta a cada chamada,
  com a tabela só crescendo. Agora `GROUP BY produto × tipo`.
- **Histórico do ciclo no painel.** O detalhe da semana mostra
  "fechou {data} por {quem}" e "enviada {data}" — a informação existia no
  banco e só aparecia na auditoria. E `closedBy` passa a gravar o ID do
  usuário (mesma padronização das guias; semanas antigas com nome cru
  continuam legíveis).
- **Impressos: bordas das colunas fixas restauradas** — as linhas "Total
  por escola" e o total do pedido estavam sem a borda das colunas sticky
  (as 13 outras tinham).

**Verificados e já corretos (sem mudança):** estoque já recusa
quantidade ≤ 0 no servidor (422); o único caminho que apaga guias é o
reopen — transacional desde a v0.45; a conferência cega não depende de
blur (parse a cada tecla desde a v0.45).

1. Faça upload do `Alimenta-LRV-v0.46-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.46-patch.zip
   ```
2. **SEM passo de banco nesta versão** (o schema não mudou — nada a rodar).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.46: médios da auditoria — pendências do painel = fechamento (lançamento real + conferência que trava), guard de semana nos diálogos, régua de capacidade no encaixe, stockLayers em SQL, histórico fechou/enviou no painel, bordas sticky do Impressos" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
4. Conferência rápida:
   - Painel de uma semana ABERTA com escolas lançadas mas não conferidas:
     a pendência "X escolas sem conferência (2ª digitação) — trava o
     fechamento" aparece (antes: invisível até o fechamento).
   - Abra o fechamento de uma semana e, em OUTRA aba, troque a semana;
     confirme o fechamento no diálogo: a semana CERTA é fechada.
   - Distribuição: expanda "Escolas encaixadas" num produto — fornecedor,
     quantidade e "N alunos · M refeições/dia" por escola.
   - Detalhe de uma semana FECHADA no painel: "fechou {data} por {nome}".

---

## Atualizando para a v0.45 (patch — no Codespace, ~3 min + deploy)

> **O ciclo reabrir → re-distribuir → despachar fecha de vez (crítico da
> auditoria completa) + as 6 correções "altas".** O achado crítico era o
> único caminho comprovado de corrupção de dado: reabrir uma semana ENVIADA,
> editar o lançamento e re-distribuir mantinha as guias do CD com as
> quantidades VELHAS — o CD confirmava o despacho pela guia antiga e o
> "comprometido" do estoque ficava fantasma para sempre. Este patch fecha
> esse ciclo e corrige a leva de bugs que perdiam dado ou mostravam número
> errado (sem corromper), encontrados na auditoria de ponta a ponta.

**O que mudou, em resumo:**

- **Guias do CD recriadas a cada distribuição (crítico).** O `applyPlan` só
  criava guias quando a semana estava ZERADA delas — reabrir → editar →
  re-distribuir mantinha a guia com as quantidades antigas. Agora as guias
  não suplementares são apagadas e recriadas do plano atual dentro da mesma
  transação (numeração continua depois do que sobrou; suplementar é intocável).
- **Confirmar despacho exige semana ENVIADA (crítico).** O confirm não olhava
  o estado do ciclo: dava para baixar estoque com a semana reaberta em
  reedição, gravando RESERVA_RELEASE/DESPACHO da quantidade antiga. Agora a
  validação vive DENTRO da transação, junto com a trava anti-clique-duplo.
- **Reabrir limpa as guias não confirmadas (crítico).** Eram o documento do
  plano antigo e mentiam enquanto a semana era reeditada; a re-checagem de
  "já despachada" passou a rodar dentro da transação também (era corrida).
- **Trava advisory por semana (`pg_advisory_xact_lock`).** Fechar, reabrir,
  distribuir e confirmar despacho não intercalam mais suas transações — era
  a costura por onde as três correções acima escapavam.
- **Relatório com o MESMO filtro de licitações da grade.** Faltava
  `supplier.active` no relatório: produto cuja única licitação era de
  fornecedor inativado usava preço licitado no relatório e de referência na
  grade — a mesma semana dava total diferente nas duas telas (a v0.44
  unificou a FÓRMULA, o filtro ainda dependia de cada rota lembrar dele).
- **Digitação de quantidade à prova de vírgula.** Todos os campos de
  quantidade (grade, conferência cega, pedido extra, suplemento) agora vivem
  como STRING enquanto se digita e viram número num único ponto (`parseQty`).
  Antes `Number(x)||0` podia comer o separador no meio ("0,5" virava "5") e
  blur com campo vazio gravava 0 sem querer. Type vira text + inputMode
  decimal — teclado numérico no celular continua.
- **Lançamento com seq-guard + auto-save consciente de semana.** Trocar de
  semana com a resposta antiga em voo não sobrepõe mais a matriz (o Impressos
  já tinha o guard desde a v0.43); e o merge otimista do auto-save só toca a
  matriz da semana que o POST gravou — antes criava célula fantasma e mudava
  o estado de conferência da semana NOVA.
- **Ponte de Recebimentos não perde o casamento.** Produto renomeado ou
  DESATIVADO entre corridas derrubava o productId do espelho (o matching só
  procura ativos) e o complemento de conferência daquele item NUNCA mais
  virava ENTRADA; cancelamento com produto desativado nunca gerava a BAIXA.
  O casamento antigo agora se preserva e `isStockable` vale da natureza do
  produto, não do filtro de ativos.
- **Distribuição recusa plano parcial (422 com nomes).** Produto com
  fornecedor que não veio no corpo era pulado em silêncio e a semana ia para
  ENVIADA como se estivesse completa — "fantasma ausente" na bandeja. Agora:
  erro com a lista dos produtos faltando.
- **Semana ativa persiste e sincroniza entre abas.** Recarregar mantém a
  semana (e o ano dela no seletor); trocar a semana numa aba replica nas
  outras pelo evento `storage` — duas abas não lançam mais em semanas
  diferentes sem aviso. Semana apagada cai para a default com segurança.

1. Faça upload do `Alimenta-LRV-v0.45-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.45-patch.zip
   ```
2. **SEM passo de banco nesta versão** (o schema não mudou — nada a rodar).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.45: ciclo reabrir→re-distribuir→despachar fechado (guias recriadas, confirm exige ENVIADA, trava por semana) + filtro de licitações do relatório, digitação à prova de vírgula, seq-guard do Lançamento, ponte de recebimentos e semana ativa persistente" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
4. Conferência rápida:
   - Numa semana ENVIADA **sem despacho confirmado**: reabra, mude uma
     quantidade de estocável, feche, re-distribua — a guia do CD sai com a
     quantidade NOVA (antes: velha).
   - Com uma semana reaberta, tente confirmar uma guia órfã via API/tela
     antiga: recebe "A semana não está enviada…" (409) — e o comprometido
     não mexe.
   - Digite "0,5" numa célula da grade: a célula mostra 0,5 e grava 0,5
     (antes podia virar 5).
   - Digite "2,25" e veja o TOTAL da linha reagir à vírgula na hora.
   - Recarregue a página com `Ctrl+F5`: a semana escolhida continua a mesma.

---

> **Consistência de ponta a ponta.** Oito inconsistências que davam números
> diferentes para a MESMA semana em telas diferentes (custo estimado com 3
> fórmulas, abreviação de escola divergente, 2,25 impresso como "2,3", fuso e
> semestre com regras duplicadas), e uma leva de melhorias de higiene
> (dinheiro em Decimal, N+1s, whitelist, ESLint limpo).

**O que mudou, em resumo:**

- **"Custo estimado" com UMA fórmula** (`src/lib/pricing.ts`, novo): antes a
  grade do lançamento usava a média das licitações do 1º semestre (ignorava o
  preço do 2º), o relatório usava a média por semestre e o pedido impresso /
  bandeja usavam o preço do próprio fornecedor — a mesma semana dava totais
  diferentes em cada tela. Agora: contexto COM fornecedor usa o preço DELE
  no semestre; SEM fornecedor (grade e relatórios) usa a média das licitações
  ativas no semestre; sem licitação com preço, o de referência do cadastro
  (price/price2). Grade e relatório da mesma semana agora dão o MESMO total;
  pedido por fornecedor pode diferir da média — é o preço real dele.
- **Abreviação de escola numa receita só**: o Relatórios mantinha uma cópia
  própria (e divergente) da tabela de abreviações — a mesma escola abreviava
  de um jeito no impresso e de outro no relatório. As duas receitas foram
  fundidas no `school-format.ts` (EMEF/CMEI saem, "Escola Municipal" vira
  "EM", "Fund. Integral" vira "F.Int." etc.).
- **Quantidade com 2 casas**: `fmtQty` arredondava a 1 casa — o 2,25 kg saía
  "2,3" no documento oficial e a soma das células exibidas podia não bater
  com o TOTAL. Agora até 2 casas (zero à direita não aparece: 2,3 segue
  "2,3"; 2,25 sai "2,25").
- **`confirmedBy` sempre ID**: a confirmação de despacho gravava o NOME e a
  guia suplementar gravava o ID — metade do histórico não casava com a
  outra. Grava-se ID sempre; o nome continua resolvido na leitura.
- **Fuso único (UTC)**: o calendário lia datas com o ano/mês LOCAIS do
  servidor e mandava horas sem "Z" — funciona no deploy UTC da Vercel, mas
  quebra o dia em qualquer outro fuso (off-by-one latente). Todas as datas
  puras nascem e são lidas em UTC (`mondaysOf`, recorte do ano, semestre,
  mês; o diálogo de datas manda "yyyy-mm-dd" e o servidor grava meia-noite
  UTC).
- **Semestre numa regra só**: `semesterOf` do `calendar.ts` (fev–jul = 1º,
  ago–jan = 2º) usada pelo servidor E pelo cliente — antes o cliente dizia
  1º semestre em janeiro e o servidor 2º (a semana sumia da lista certa).
- **"Em trânsito" por data de verdade**: ordenava pela STRING "dd/mm"
  formatada ("01/12" vinha antes de "31/10"). Agora a data crua decide.
- **README em dia**: título v0.44 + retrospectiva v0.27–v0.41 abaixo.
- **Dinheiro em Decimal(12,2)**: preços e saldo em R$ saíram do Float (ponto
  flutuante binário não representa centavos exatamente). Quantidades
  (kg/un/L) continuam Float. **Muda o banco** — passo 3 abaixo.
- **N+1s e full-scans**: a tela de distribuição buscava 1 consulta de
  licitações POR produto e o ano INTEIRO de encaixes para o rodízio (agora 1
  consulta com os produtos da semana); a ponte de recebimentos lia o espelho
  completo toda sincronização (agora só recebimentos ativos + itens da
  corrida).
- **GET não escreve mais**: a correção única do closeDue legado (v0.19) saiu
  dos GETs de semanas/dashboard — os dados já foram corrigidos
  progressivamente pelas próprias telas desde a v0.19; o código que
  re-executava a cada leitura foi removido.
- **Erro de banco não é "vazio"**: o chip da bandeja devolvia "nada
  enviado" com o banco caído (catch-cego → `[]`) — agora tolera SÓ "tabela
  ainda não criada" e propaga o resto; o login com banco fora não diz mais
  "Email ou senha inválidos" (diz "falha de conexão").
- **Fornecedor com whitelist**: POST e PATCH de fornecedores gravavam o
  corpo inteiro (`as never`) — agora só os campos conhecidos, como nos
  demais cadastros.
- **Ajustes menores**: suplemento lista TODOS os estocáveis (o `slice(0,40)`
  cortava o resto do catálogo); botões de ano do calendário vêm do banco
  (não mais `[2026, 2027, 2028]` fixos); ESLint sem os 2 erros
  `set-state-in-effect` (login e dashboard); `package-lock.json` removido (o
  projeto é gerenciado pelo `bun.lock`); scaffold morto `api/route.ts`
  ("Hello, world!") removido.

1. Faça upload do `Alimenta-LRV-v0.44-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.44-patch.zip
   ```
2. **Apague os arquivos que saíram** (zip não apaga arquivo — 3 linhas):
   ```bash
   rm -f package-lock.json src/app/api/route.ts src/lib/close-due.ts
   ```
3. **Aplique o schema** (dinheiro Float → Decimal(12,2) em 5 colunas; nada é
   apagado, os valores existentes são preservados com 2 casas):
   ```bash
   bun run db:push
   ```
4. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.44: custo estimado numa fórmula só, escola/semestre/fuso/quantidade consistentes, dinheiro em Decimal, N+1s e higiene (whitelist, ESLint, scaffolds)" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
5. Conferência rápida: abra **Relatórios** num mês e compare o "Custo
   estimado" com o rodapé do **Lançamento** da mesma semana — o total é o
   MESMO agora. No **Cadastros › Calendário**, os botões de ano são os que
   existem no banco. `bun run lint` sai sem erros.

---

## O que mudou nas v0.27–v0.41 (retrospectiva — o período sem changelog)

> O README parou de ser atualizado na v0.26 e o código seguiu. Em vez de
> reconstruir 15 seções de passo a passo (os patches já foram aplicados),
> fica o registro resumido do que cada versão trouxe, na ordem.

- **v0.27 — Rotas de impressão do pedido**: cada fornecedor ganhou rotas
  configuráveis (unidades × produtos); o pedido impresso sai em blocos por
  rota, página própria no mesmo documento.
- **v0.28 — Bandeja do contratos**: os pedidos perecíveis da semana ENVIADA
  vão para a bandeja do sistema de contratos (empenhos) com chip de situação
  por fornecedor; envio só admin, idempotente por versão.
- **v0.29 — Redistribuição limpa + login novo**: a redistribuição reconstrói
  os pedidos da semana (fim do "pedido fantasma" de quem saiu do plano);
  login repaginado; seletor de semana em Popover.
- **v0.30 — Dashboard com pipeline**: o fluxo da semana em 4 tiles clicáveis,
  divisão proporcional ao vivo na distribuição, skeletons no lugar do
  spinner.
- **v0.31 — Modo foco (1)**: Esc fecha, preview da semana com véu de busy,
  tiles mais baixos.
- **v0.32 — Fix de grid do dashboard** (display:grid explícito das colunas).
- **v0.33 — Modo foco (2)**: recolhe o menu lateral a ícones.
- **v0.34 — Detalhe do item** no dashboard: item × quem entrega × quantidade
  em coluna fixa à direita.
- **v0.35 — Master-detalhe**: visão ativa (escolas/fornecedores) com seleção
  que reseta ao trocar de semana.
- **v0.36 — Aba "Fornecedores"** consolidada a partir dos itens lançados;
  painel remontado por key; seletor no idioma visual do lançamento.
- **v0.37 — Ajustes intermediários de tela** (sem rastro no código).
- **v0.38 — Cabeçalho do detalhe**: ações da semana subiram para o
  cabeçalho; detalhe com scroll próprio no desktop.
- **v0.39 — Rótulos e cor estável**: seções FLUXO da semana, bolinha da cor
  da categoria por produto, rodapé da sidebar em cartão (usuário/papel).
- **v0.40 — Topbar das views de semana**: cabeçalho despoluído, presença e
  tema na sidebar.
- **v0.41 — Topbar só onde tem semana**: faixa de seção volta a rolar com a
  tabela.

---

## Atualizando para a v0.43 (patch — no Codespace, ~2 min + deploy)

> **Uma leva de correções de bugs — 12 no total**, da auditoria linha a linha:
> três corridas de dados (relatórios/impressos trazendo resposta de período
> velho, pedido extra simultâneo, lançamento atravessando o fechamento da
> semana), o rodapé do XLSX desalinhado, o botão "Imprimir rota —" levando o
> lote inteiro, e uma penca de arestas de tela (switch da escola, login
> travado, célula de divergência apagada, convite de relançamento que vazava
> entre semanas, contrato nº velho na tela, ajuste fino de licitação pisado
> pelo sync de saldos).

**O que mudou, em resumo:**

- **Rodapé do XLSX alinhado** (Relatórios): faltava a célula da coluna TOTAL
  antes dos semestres na aba "Por produto" — o R$ geral caía na coluna
  "1º sem" e tudo andava uma casa à esquerda. Mesma correção na aba
  "Produto × escola".
- **Sem resposta velha na tela** (Relatórios e Impressos): trocar o
  período/semana com a resposta anterior em voo fazia o dado VELHO
  sobrescrever o novo (o mesmo `seqRef` que o Dashboard já usava, agora nas
  duas views).
- **Pedido extra simultâneo não dá mais 500**: a versão era lida FORA da
  transação — dois extras do mesmo fornecedor na mesma semana liam o mesmo
  máximo e o unique do schema devolvia erro cru. Agora a versão é lida
  dentro da transação, com retry: quem perde a corrida relê o máximo e
  tenta a versão seguinte.
- **Lançamento não atravessa mais o fechamento** (TOCTOU): o status
  "ABERTA" era conferido fora da escrita — um lançamento em voo no instante
  do fechamento entrava numa semana FECHADA. Agora toda escrita da 1ª e da
  2ª digitação (e da resolução de divergências) trava a linha da semana e
  reconfirma o status DENTRO da transação: ou o lançamento entra antes do
  fechamento, ou recebe 409 limpo.
- **Guia suplementar sem número repetido**: dois suplementos simultâneos
  liam o mesmo `max+1` e geravam o mesmo número — agora a transação trava a
  linha da semana antes de calcular. E o Select de escola do suplemento não
  quebra mais quando a mesma escola tem 2+ guias (item duplicado no Radix).
- **"Imprimir rota —" imprime SÓ as guias sem rota** (antes imprimia o lote
  completo — o motorista levava folha a mais na pasta).
- **Switch "ativo" da escola**: liga/desliga direto, sem abrir o diálogo de
  edição; erro do PATCH aparece no toast e o switch volta ao valor real.
- **Login nunca mais trava em "Entrando…"**: `signIn` que rejeita (rede
  fora, servidor arrebentado) agora solta o loading no `finally`.
- **Conferência sem ⚠ fantasma**: item digitado só na 2ª digitação (1ª
  zerada) contava como divergência no cabeçalho da escola mas NENHUMA célula
  acendia — a célula agora usa a mesma regra do ⚠.
- **Convite de relançamento por semana**: a memória de "já convidei esta
  escola" zera ao trocar de semana (antes vivia para sempre — escola
  convidada numa semana nunca era convidada nas seguintes).
- **Contrato nº do fornecedor sempre fresco**: campo inline não-controlado
  não reagia à edição pelo diálogo — remonta quando o valor muda.
- **Ajuste fino de licitação a salvo do sync**: o diálogo manda SÓ o que
  mudou (antes regravava os 6 campos com os valores da tela, pisando um
  sync que rodasse com o diálogo aberto), o PATCH grava só os campos do
  corpo — e o sync, ao atualizar um item que foi editado DURANTE a corrida
  dele, mantém o preço/nome de quem editou e refresca só os saldos.

1. Faça upload do `Alimenta-LRV-v0.43-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.43-patch.zip
   ```
2. **SEM passo de banco nesta versão** (o schema não mudou — nada a rodar).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.43: 12 correções (XLSX, corridas de dados, extra simultâneo, fechamento TOCTOU, guia suplementar, rota —, switch escola, login, célula de divergência, convite, contrato nº, ajuste fino × sync)" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
4. Conferência rápida: **Relatórios › exportar XLSX** — o rodapé "CUSTO
   ESTIMADO (R$)" casa coluna a coluna com o cabeçalho; **Impressos ›
   guias** — "Imprimir rota —" só leva as guias sem rota.

---

## Atualizando para a v0.42 (patch — no Codespace, ~3 min + deploy)

> **4 correções críticas da auditoria completa + pedido extra direto do
> Lançamento.** A auditoria da versão atual encontrou quatro problemas que
> perdiam dado ou mostravam coisa errada — todos no que há de mais novo
> (bandeja do contratos, redistribuição, backup, dashboard). Este patch
> corrige os quatro e ainda traz o atalho pedido: os botões **"Extra
> fornecedor"** e **"Extra estocável"** na tela de Lançamento — o mesmo
> diálogo do Impressos (agora um componente só, compartilhado), sem trocar
> de tela na hora de gerar uma reposição.

**O que mudou, em resumo:**

- **Redistribuição volta a gerar REV de verdade (crítico).** A v0.29
  reconstruía os pedidos da semana sempre com `versão 1` — e como a chave da
  bandeja do contratos é `semana : fornecedor : versão`, um pedido
  redistribuído (itens DIFERENTES, chave IGUAL) era ignorado para sempre
  quando a v1 já tinha sido confirmada lá. Agora a versão é **incremental**
  (v2, v3…): redistribuir gera chave nova, entra na bandeja como PENDENTE e
  supera as antigas — como o desenho sempre prometeu.
- **Bandeja coerente com a redistribuição (crítico).** Linha `SUPERADO`
  reenviada volta a `PENDENTE` (antes o envio dizia "reativada" mas a linha
  continuava SUPERADA e sumia do chip); e fornecedor que **sai** da
  redistribuição não deixa pedido fantasma PENDENTE esperando confirmação —
  vira SUPERADO na hora do envio.
- **Backup completo de verdade (crítico).** A tabela `Recebimento` (espelho
  dos recebimentos do contratos, v0.24) ficou de fora do JSON até aqui:
  restaurar um backup e rodar a sincronização reprocessava o histórico todo
  e **duplicava as ENTRADAS de estoque do CD**. Agora ela entra no arquivo
  (e no `counts`).
- **Dashboard sem "extra fantasma" (crítico).** O painel da semana buscava
  todos os pedidos sem separar semanal de extra — um extra (versão mais
  alta) tomava o lugar do pedido semanal vigente na disputa de "versão
  maior". Agora o painel mostra o pedido semanal; os extras continuam onde
  sempre estiveram (Impressos › Pedidos extras).
- **Pedido extra direto do Lançamento (novo).** Dois botões para o Adm no
  cabeçalho do Lançamento: **Extra fornecedor** (perecível, destino
  CD e/ou unidades — o diálogo de sempre) e **Extra estocável**
  (reposição do CD: destino fixo, só itens estocáveis licitados do
  fornecedor). O diálogo virou componente compartilhado
  (`extra-order-dialog.tsx`) usado pelas duas telas — uma implementação só,
  nada de cópia divergindo. A API de fornecedores passa a informar
  `isStockable` por item licitado (campo novo, aditivo).

1. Faça upload do `Alimenta-LRV-v0.42-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.42-patch.zip
   ```
2. **SEM passo de banco nesta versão** (o schema não mudou — nada a rodar).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.42: 4 correções críticas (bandeja×redistribuição, backup com Recebimento, dashboard) + pedido extra no Lançamento" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
4. Conferência rápida:
   - **Lançamento** → os botões **Extra fornecedor** e **Extra estocável**
     aparecem no cabeçalho (Adm) — o estocável abre com destino fixo no CD.
   - Numa semana **ENVIADA**, redistribute e reenvie à bandeja: o pedido sai
     como **REV 2** no Impressos e a bandeja recebe a versão nova (antes: a
     v1 confirmada lá "trancava" o pedido novo para sempre).
   - **Cadastros › Backup** → baixe o JSON: o `counts` agora traz
     `recebimentos`.

---

## Atualizando para a v0.26 (patch — no Codespace, ~2 min + deploy)

> **O zebra agora sai na impressão de verdade.** Ele estava no código desde a
> v0.25, mas o navegador **não imprime fundos de cor por padrão** — por isso
> aparecia nas prévias em PDF e não na hora de imprimir do sistema. A regra
> `print-color-adjust: exact` obriga o Chrome/Edge/Firefox a imprimir os fundos
> do documento (zebra cinza, cabeçalho, coluna TOTAL) **sem depender do
> "gráficos de fundo" do diálogo de impressão**. Aproveitando: ancoras de
> orientação para impressão em **preto e branco** — régua mais forte sob o
> cabeçalho, divisor depois de produto/un. e relevo na borda da coluna TOTAL
> (só espessura de linha: em impressora P&B é o peso da régua que orienta o
> olho; nada de cor nova, nada de tamanho mudado).

**O que mudou, em resumo:**

- **globals.css (único arquivo de código)**: `print-color-adjust: exact` em
  todo o documento impresso — zebra, cinza do cabeçalho, coluna TOTAL, barra
  verde e faixas de destino agora saem em qualquer impressão, mesmo com
  "gráficos de fundo" desligado no diálogo.
- **Ancoras P&B na matriz do pedido** (semanal e extra): régua de 1,6pt sob o
  cabeçalho (onde os dados começam), divisor de 1,6pt depois de produto/un.
  (onde acabam as letras e começam os números) e relevo de 1,6pt na borda da
  coluna TOTAL (o número-chave da conferência). Grade de 0,9pt continua a
  mesma — só as âncoras engrossam.

1. Faça upload do `Alimenta-LRV-v0.26-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.26-patch.zip
   ```
2. **SEM passo de banco nesta versão** (o schema não mudou — nada a rodar).
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.26: fundos do impresso saem na impressão (print-color-adjust) + ancoras P&B na matriz" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
4. Conferência rápida: **Impressos › Pedido do fornecedor › Imprimir** —
   com a configuração padrão da impressora (não mexa em nada no diálogo),
   a matriz sai com o zebra cinza claro/branco, o cabeçalho com fundo cinza
   e a coluna TOTAL destacada — mesmo imprimindo em preto e branco.

---

## Atualizando para a v0.25 (patch — no Codespace, ~3 min + deploy)

> **Pedido impresso sem valores em R$ + pedido extra por unidade.** O pedido de
> 09/11: "retirar de tudo essa parte, não importa valores — vamos retirar toda
> essa parte para caber a parte da assinatura. Quando não couber a assinatura na
> página 1 devido à quantidade de item, vamos mandar ela para a página 2". E os
> ajustes da prévia: "o pedido extra impresso deve seguir o formato exato do
> pedido do fornecedor; tem que poder mandar quantidade diferente para cada
> unidade selecionada; 2 produtos foram empurrados para baixo sem precisar;
> melhor um zebra cinza claro e branco no fundo das linhas".

**O que mudou, em resumo:**

- **Saiu do pedido SEMANAL impresso** a caixa "VALORES — conforme contrato
  nº ___" (produto × qtd × vl. unit. × valor) e o "VALOR TOTAL ESTIMADO"
  com a nota do espelho do contratos — o espaço volta para o que interessa
  na entrega: as assinaturas de recebimento das escolas.
- **Paginação por orçamento (mm calibrados na prévia impressa)**: a folha
  recebe **todos os itens que couberem** — acabou o limite fixo que
  empurrava produto para a folha 2 com espaço sobrando na folha 1 (o caso
  dos 2 produtos da prévia). Quando a matriz fica grande demais para a
  assinatura embaixo, a grade sai numa **folha própria** — com o mesmo
  cabeçalho, fornecedor e contrato, marcada "folha 2 de 2 — assinaturas".
  Nada de assinatura cortada ou espremida no rodapé.
- **Pedido EXTRA com quantidade POR UNIDADE**: no diálogo, cada destino
  marcado (CD e/ou escolas) vira uma **coluna da matriz de digitação** —
  cada unidade recebe a sua própria quantidade de cada produto (com a
  coluna TOTAL somando ao vivo). Acabou o "mesma quantidade para todos".
- **Pedido EXTRA impresso no FORMATO EXATO do pedido do fornecedor**: A4
  paisagem, mesmo cabeçalho e linha de fornecedor + contrato, MOTIVO e
  DESTINO em destaque, e a mesma **matriz produtos × destinos** (nomes
  verticais, coluna CD quando o estoque entra na conta, coluna TOTAL) com
  a mesma grade de assinatura — as unidades de destino assinam no
  recebimento e o CD tem a sua linha quando também recebe. Extras criados
  ANTES desta versão continuam imprimindo no formato antigo (são
  documentos históricos, com a quantidade única de sempre).
- **Zebra nas tabelas dos pedidos**: linhas alternadas em cinza claro e
  branco — em pedido com muitos itens, cada linha se lê de longo da folha
  sem se perder entre as vizinhas (a guia de despacho já tinha; agora o
  pedido do fornecedor também).
- **Na tela, nada mudou**: preços, valores e estimativas continuam no
  lançamento, na distribuição e nos relatórios (é onde o gestor decide).

**PASSO A PASSO** (esta versão **MUDA O BANCO** — 5 arquivos + 1 coluna):

1. Faça upload do `Alimenta-LRV-v0.25-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.25-patch.zip
   ```
2. Rode UMA VEZ o passo de banco (cria a coluna `perSchool` que marca os
   extras com quantidade por destino — nada é apagado):
   ```bash
   bun run db:push
   ```
3. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.25: pedido impresso sem valores — extra com quantidade por destino no formato do fornecedor, paginação por orçamento e zebra" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
4. Conferência rápida:
   - **Impressos › Pedido do fornecedor** — a folha sai com a matriz de
     quantidades (zebra) e as assinaturas embaixo (sem caixa de valores);
     um pedido cheio (20+ itens) mantém TODOS os itens na folha 1 e a
     folha 2 sai só com as assinaturas ("folha 2 de 2").
   - **Impressos › Pedido Extra Fornecedor** — marque o CD e/ou as
     unidades: a matriz de digitação aparece com uma coluna por destino;
     digite quantidades diferentes para cada uma e gere. O documento sai
     com a matriz por destino no mesmo formato do pedido semanal.

---

## Atualizando para a v0.24 (patch — no Codespace, ~4 min + 2 passos no Vercel)

> **A ponte do recebimento + a sincronização automática.** O pedido de
> 26/10: "o estoque tem que receber entrada sinalizada no pedido do contratos;
> quando o recebimento for dado lá, o controle adiciona como entrada do item; e
> o saldo cair lá tem que refletir aqui sem ninguém clicar".

**Como fica o fluxo (uma digitação só — a conferência continua sendo LÁ):**

1. **Vocês registram o pedido no contratos** → o empenho de lá cai na hora
   (como sempre foi).
2. **A entrega é conferida lá** (item a item: RECEBIDO/PARCIAL, quantidade e
   NF — como vocês já fazem).
3. **A partir desta versão, o LRV Alimenta enxerga isso sozinho**:
   - Item de produto **estocável** (Arroz, Feijão, Óleo…) → **ENTRADA no
     estoque CD automática**, com a NF e a semana do pedido — o estoquista
     para de digitar entrada para tudo que vem do contratos;
   - Item **perecível** (Banana, Melão…) → registrado como **entrega direta**
     às escolas, sem mexer no estoque (o consumo delas continua sendo
     digitado no Lançamento, como sempre);
   - Conferência **corrigida lá** (para mais ou para menos) → a diferença
     entra/da baixa aqui na próxima sincronização;
   - Pedido **cancelado lá** depois de recebido → a baixa aqui é desfeita
     (o contratos continua sendo a fonte da verdade).
4. **Quando sincroniza:** sozinha **todo dia de madrugada** (cron da Vercel),
   **ao abrir o sistema** (se a última passou de 2h — admin logado, com um
   aviso discreto), e **no botão "Sincronizar saldos"** (que continua lá,
   com o relatório completo e a nova seção de recebimentos).

**Telas novas:** o Estoque CD ganhou **"A caminho — pedidos no contratos"**
(o que está por chegar: produto, fornecedor, quanto falta, entrega prevista)
e **"Recebimentos do contratos"** (o que foi conferido lá: entrada criada /
entrega direta / fora do catálogo, com NF e semana). O histórico de
movimentos mostra a origem "Contratos (auto)" nas entradas automáticas.

**Aviso importante para o estoquista:** a entrada MANUAL continua existindo,
mas agora serve só para o que está FORA do contratos (doação, ajuste) —
digitar entrada de item que já veio pela ponte dobra o estoque. Se acontecer,
uma Perda/baixa corrige na hora.

**PASSO A PASSO** (esta versão **MUDA o banco** — cria a tabela `recebimentos`):

1. Faça upload do `Alimenta-LRV-v0.24-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.24-patch.zip
   ```
2. **Aplique o schema** (cria a tabela `recebimentos` — só isso, nada é
   alterado nem apagado):
   ```bash
   bun run db:push
   ```
3. **Configure o cron no Vercel** (1× só): projeto → **Settings →
   Environment Variables** → crie `CRON_SECRET` com qualquer segredo forte
   (ex.: 32 letras/números) → **Redeploy**. O `vercel.json` (que veio no
   patch) agenda a sincronização diária às 04h (horário de Cuiabá); sem o
   `CRON_SECRET` o agendamento NÃO roda (a sincronização na abertura e o
   botão continuam funcionando de qualquer forma).
4. Suba o commit (deploy):
   ```bash
   git add . && git commit -m "v0.24: ponte do recebimento — conferência do contratos vira entrada no estoque CD sozinha; sync automática (cron diário + abertura) e seção A caminho" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
5. Conferência rápida: abra o **Estoque CD** — as seções "A caminho" e
   "Recebimentos do contratos" aparecem (vazias até a primeira entrega ser
   conferida lá). Em **Cadastros › Fornecedores › Sincronizar saldos**, o
   relatório ganhou a seção "Recebimentos do contratos → estoque CD".

---

## Atualizando para a v0.23 (patch — no Codespace, ~2 min + deploy)

> **O fluxo do "Iogurte"** — organizar os produtos que ficaram DOIS (o antigo
> da planilha e o importado do contratos) sem perder a sincronização, e sem o
> bloqueio de nome que a lixeira causava.

**O caso:** no seu banco, "Iogurte Natural (850g)" (o antigo, da planilha) e
"IOGURTE NATURAL INTEGRAL" (o importado que nasceu da sincronização) são dois
produtos — eles não casaram porque são nomes diferentes, e está tudo certo.
Para ficar UM só, com o nome bonito e puxando saldo do contratos:

**O caminho recomendado (agora liberado):**

1. **Lixeira no antigo** ("Iogurte Natural (850g)"): ele tem história (itens
   licitados), então a lixeira DESATIVA em vez de apagar — de propósito (o
   histórico é a memória do sistema; apagar quebraria relatórios). Desativar
   tira ele da grade de lançamento e **deixa o NOME dele LIVRE**.
2. **Lápis no importado** ("IOGURTE NATURAL INTEGRAL"): renomeie para
   "Iogurte Natural (850g)", ajuste a categoria (ex.: Leite e Derivados) e a
   unidade, e salve. **Continua puxando saldo normalmente** — o elo com o
   contratos é o "Nome na licitação" gravado no ITEM do fornecedor
   ("IOGURTE NATURAL INTEGRAL"), que o renome não toca. Nem precisa
   sincronizar de novo para conferir: na próxima sincronização o item dele é
   atualizado normalmente (provado em teste: saldo 500 → 350 no mesmo item).
3. Se um dia quiser o antigo de volta: reative pelo lápis — se o nome já
   estiver ocupado por outro produto ativo, o sistema avisa e orienta
   (desativar um dos dois) em vez de criar linha duplicada na grade.

**O que mudou por baixo (para sustentar isso):**

- **Nome de produto INATIVO não bloqueia mais** (era a reclamação "a lixeira
  só desativa e isso impede de trocar o nome do outro"): criar ou renomear
  produto agora só conflita com OUTRO PRODUTO ATIVO na mesma categoria —
  inativo está fora da grade, não gera linha duplicada. Reativar um produto
  cujo nome já foi ocupado devolve aviso claro com instrução.
- **A sincronização só casa com produtos ATIVOS**: item do contratos que
  casaria com produto inativo nasce como produto NOVO ativo (visível e
  pedível) — o saldo nunca vai para um produto fora da grade. Se você
  desativar um produto que ainda tem empenho ativo lá, ele renasce na
  categoria IMPORTADOS DO CONTRATOS.
- **A lista "Aqui, mas sem empenho ativo" só lista itens de produto ATIVO**:
  item de produto desativado é página virada (o saldo dele congela), não é
  alerta. No seu banco, os 8 da lista caem conforme você for organizando.
- **Textos orientativos novos**: o diálogo da lixeira explica que desativa e
  que o nome fica livre; o campo "Nome na licitação" (lápis no item do
  fornecedor) ganhou descrição do que é e quando preencher — é o nome do item
  LÁ no contratos (a sync preenche sozinha; à mão só para item antigo que
  não está casando).

**PASSO A PASSO** (esta versão NÃO muda o banco — sem `db:push`):

1. Faça upload do `Alimenta-LRV-v0.23-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.23-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.23: fluxo do 'Iogurte' — lixeira libera o nome do produto antigo, importado renomeável sem perder a sync, e sincronização só casa com produtos ativos" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
3. Siga o caminho recomendado acima para cada caso de "antigo × importado"
   (Iogurte e os outros 7 da lista "sem empenho" que tiverem gêmeo importado
   — Brócolis, Carne de Ovino, Carne Suína, Linguiça, Nata, Ovos, Salsicha).
   Sincronize quando quiser para conferir: nada duplica, o importado
   renomeado continua atualizando.

---

## Atualizando para a v0.22 (patch — no Codespace, ~2 min + deploy)

> **Correções da primeira sincronização grande** (a que criou 78 itens e 4
> fornecedores novos). Os dados ficaram certos — o que corrigimos aqui é o
> RELATÓRIO e um seguro para a fase de renomear.

**O que mudou, em resumo:**

- **A lista "Aqui, mas sem empenho ativo" estava inflada**: na primeira
  corrida com criação automática, todo item que NASCEU na sincronização de
> um fornecedor NOVO (NABELLA, MARTINS, NH2, UGOLINI) também aparecia nessa
> lista — como se tivesse ficado de fora. Eram 32 falsos entre os 40
> listados (pareciam produtos duplicados: "Fubá Mimoso de Milho — MARTINS"
  nas duas listas ao mesmo tempo). **Nada estava duplicado no sistema** —
  saldos, produtos e pedidos sempre estiveram certos. Corrigido: a lista
  agora mostra só os itens de verdade (no seu banco, cai de 40 para ~8).
- **Renomear produto ANTIGO ficou seguro (o seguro do nome livre)**: até a
> v0.21, só os produtos que NASCIAM da sincronização tinham o nome da
> licitação gravado no item. Os ~74 produtos antigos que casam pelo nome
> não tinham — se você renomeasse um deles para o nome bonito, a próxima
> sincronização não achava mais e criava uma CÓPIA com o nome cru da
> licitação. Agora a sincronização grava o nome da licitação nesses itens
> na primeira vez que casa com eles (e o relatório avisa quantos foram
> protegidos). Depois disso, renomear qualquer produto pelo lápis é
> seguro — antigo ou novo.
- **Confirmações da sua primeira corrida (tudo certo, não mexer)**: a
> Ervilha verde congelada caindo de 6.500 para 59 é o saldo REAL do
> contratos (o 6.500 era número antigo da planilha); os 3 itens somados de
> 2 contratos (Mamão, Pimentão, Tomate da COOPERLAF) estão com a soma
> certa; alguns produtos novos vieram com saldo zero ou baixo porque o
> empenho de lá está no fim — eles aparecem no fim da lista de criados.

**PASSO A PASSO** (esta versão NÃO muda o banco — sem `db:push`):

1. Faça upload do `Alimenta-LRV-v0.22-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.22-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.22: corrige lista 'sem empenho ativo' do relatório (itens recém-criados de fornecedor novo) e grava nome da licitação em itens antigos (renomear seguro)" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
3. **Sincronize de novo**: Cadastros › Fornecedores › **Sincronizar saldos**.
   Ela não duplica nada — vai mostrar quase tudo "inalterado", a lista
   "Aqui, mas sem empenho ativo" com só os itens de verdade e a linha
   "Nome da licitação gravado em N itens antigos" (a proteção do renomear).
4. Pode seguir com a organização (renomear, ajustar categoria, inativar o
   que não serve) — agora também nos produtos antigos, sem medo de criar
   cópia.

---

## Atualizando para a v0.21 (patch — no Codespace, ~2 min + deploy)

> **O catálogo vem do contratos** — produtos que só existem lá nascem
> sozinhos aqui com o nome exato da licitação, e o nome bonito fica livre:
> renomeie uma vez pelo lápis e a sincronização continua casando.

**O que mudou, em resumo:**

- **Produtos novos nascem sozinhos**: até a v0.20.1, item do contratos sem
  produto equivalente aqui ficava listado como "no contratos, mas sem
  produto equivalente" e alguém tinha que criar com o nome exato da
  licitação à mão. Agora a própria sincronização cria o produto (nome
  exato da licitação, unidade e preço de lá) na categoria de chegada
  **IMPORTADOS DO CONTRATOS** — que aparece no fim da grade de lançamento.
  O relatório ganhou o contador **"produtos novos"** e a lista deles.
  Criar produto à mão ficou para caso estritamente especial.
- **O nome do produto ficou LIVRE** (o ajuste de estética, uma vez só):
  todo item que nasce da sincronização guarda o nome cru da licitação no
  campo **"Nome na licitação"** do item do fornecedor (o DE_PARA que já
  existia). Por isso dá para **renomear o produto pelo lápis à vontade** —
  "ACUCAR CRISTAL" vira "Açúcar cristal" — que a sincronização continua
  encontrando e atualizando o saldo. Renomear NÃO cria cópia.
- **Nomes casam mesmo com pontuação diferente**: o nome da licitação vem
  com vírgula, hífen e parêntese onde o catálogo antigo não tinha
  ("ERVILHA VERDE, CONGELADA" = "Ervilha verde congelada"). O casamento
  de nomes agora ignora pontuação, maiúsculas e acentos — conferido
  contra o catálogo inteiro: nenhuma colisão.
- **Itens antigos sem empenho lá**: o relatório continua listando
  "Aqui, mas sem empenho ativo no contratos". Se o item de lá for o mesmo
  produto com outro nome, preencha o campo **"Nome na licitação"** do
  item antigo (lápis na lista do fornecedor) que a próxima sincronização
  passa a casar com ele — o saldo vem para o item antigo e nada é criado
  à toa.

**PASSO A PASSO** (esta versão NÃO muda o banco — sem `db:push`):

1. Faça upload do `Alimenta-LRV-v0.21-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.21-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.21: sincronização cria produtos do contratos sozinha (categoria IMPORTADOS DO CONTRATOS) e nome do produto fica livre para renomear" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
3. **Sincronize**: Cadastros › Fornecedores › **Sincronizar saldos** — os
   produtos que só existiam lá (a lista dos ~80 que estava saindo no
   relatório) nascem sozinhos, com saldo, preço e fornecedor.
4. **Organize com calma (uma vez só)**, em Cadastros › Produtos, categoria
   IMPORTADOS DO CONTRATOS:
   - **Renomeie** para o nome bonito (livre — o nome da licitação fica
     gravado no item do fornecedor);
   - **Ajuste a categoria** de cada um para a certa (eles nascem todos na
     categoria de chegada);
   - **Inative** pelo lápis o que não vai usar (item sem saldo ou sem
     previsão de pedido) — some da grade e pode voltar quando quiser.

> **Dica para os itens repetidos** (ex.: "Manteiga (500g)" antigo ao lado
> do novo "MANTEIGA - COM SAL" com saldo): o novo já vem com o saldo
> certo — renomeie-o, ajuste a categoria e **inative ou zere o antigo**.
> Se preferir manter o item antigo (histórico dele intacto), preencha o
> campo "Nome na licitação" do item antigo **antes** de sincronizar e o
> saldo vem para ele, sem criar o novo.

---

## Atualizando para a v0.20.1 (patch — no Codespace, ~2 min + deploy)

> **Correção da sincronização** — resolve o erro `P2002` (constraint
> `productId+supplierId`) que apareceu ao clicar em "Sincronizar saldos" na
> v0.20, e aproveita para deixar o espelho mais limpo.

**O que mudou, em resumo:**

- **A causa do erro**: o sistema de contratos pode ter o **mesmo produto com o
  mesmo fornecedor em 2 contratos** (ex.: fornecedor com contratos 105 e
  161). A v0.20 criava um registro por linha e o banco recusava a duplicidade.
  Agora essas linhas **somam** — é o saldo total daquele fornecedor para
  aquele produto, igual ao que o lançamento já usava. O relatório passa a
  mostrar a seção "Somados de 2+ contratos do mesmo fornecedor", com os
  números dos contratos.
- **Preço do item somado**: quando os 2 contratos têm preços licitados
  diferentes, o preço do item passa a ser o **efetivo** (saldo em R$ ÷ saldo
  em unidades — o mesmo `preco_efetivo_rs_un` do SQL de conferência).
- **Fornecedores não duplicam mais**: o nome do contrato lá é razão social
  ("FRUTAS TAKAHASHI LTDA") e aqui era nome curto ("Frutas Takahashi") — a
  v0.20 criaria um segundo fornecedor. Agora a razão social **casa** com o
  fornecedor já cadastrado (o nome mais específico ganha).
- **Limpeza automática do resíduo**: a tentativa que falhou deixou
  fornecedores órfãos (sem pedido e sem item licitado) no banco — alguns
  duplicando fornecedores legítimos. A próxima sincronização remove essas
  cópias sozinha e o relatório lista o que removeu ("Fornecedores duplicados
  removidos"). Fornecedores órfãos sem duplicata (ex.: "NABELLA ... LTDA")
  são **aproveitados**, não recriados.
- Confirmação do saldo (conferido com o SQL lá): **saldo em unidades =
  `saldo_quantidade`** e **saldo em R$ = `saldo_disponivel`** — já era assim;
  segue igual.

**PASSO A PASSO** (esta versão NÃO muda o banco — o `db:push` da v0.20 já
resolveu tudo):

1. Faça upload do `Alimenta-LRV-v0.20.1-patch.zip` e descompacte por cima da
   raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.20.1-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.20.1: corrige P2002 da sincronização (soma por fornecedor), casa razões sociais e limpa fornecedores duplicados" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
3. **Sincronize de novo**: Cadastros › Fornecedores › **Sincronizar saldos** —
   agora completa e mostra o relatório inteiro (inclusive os itens somados de
   2+ contratos e os fornecedores duplicados removidos, se houver).

---

## Atualizando para a v0.20 (patch — no Codespace, ~4 min + deploy)

> **Versão do saldo real do contratos** — os saldos deixam de ser número de
> demonstração e passam a vir dos **empenhos ativos do sistema de contratos**
> (mesmo Supabase), com **soma quando o produto tem 2 fornecedores** e
> **preço/valor por fornecedor** (2 fornecedores = 2 valores diferentes, cada
> pedido sai com o preço dele).

**O que mudou, em resumo:**

- **Botão "Sincronizar saldos"** em Cadastros › Fornecedores: lê os empenhos
  ativos do contratos e atualiza o espelho local — saldo por fornecedor em
  unidade **e em R$**, teto licitado e preço licitado. Depois de registrar
  pedidos LÁ, é só clicar AQUI para tudo (lançamento, distribuição, pedidos)
  ficar em dia com o contrato. O relatório da sincronização mostra o que veio,
  o que mudou e o que ficou de fora (e por quê).
- **Por que o saldo estava "errado" até aqui**: os números vinham do seed de
  demonstração (a planilha FORNECEDOR nunca trouxe saldos reais — chegaram
  nulos e eram preenchidos com valores fictícios plausíveis). A partir desta
  versão a fonte da verdade é o contratos, via sincronização.
- **Produto com 2 fornecedores = SOMA**: a coluna "saldo" do lançamento mostra
  a soma dos fornecedores (com selo "2 forn. · soma") e o tooltip traz a
  composição: "COOPERLAF: 6.250 (R$ 56.875) · R$ 9,10/kg — M.A.E: 6.250 …".
- **2 fornecedores, 2 valores**: o R$ estimado do lançamento usa a **média**
  dos preços licitados e a linha mostra a **faixa** ("ref. R$ 8,75–9,10")
  quando os preços divergem; a distribuição mostra o preço de cada fornecedor
  no chip (para privilegiar o mais barato no corte). Valores em R$ ficam na
  TELA (lançamento, distribuição, relatórios) — desde a v0.25 os pedidos
  IMPRESSOS (semanal e extra) saem SEM valores: é documento de conferência
  de quantidade; o espaço foi devolvido às assinaturas — quando a matriz é
  grande demais para a grade de assinatura, ela sai numa folha própria
  ("folha 2 de 2", com o mesmo cabeçalho).
- Itens que existem aqui mas NÃO têm empenho ativo no contratos aparecem no
  relatório da sincronização ("Aqui, mas sem empenho ativo") — o saldo deles
  não muda sozinho: zere ou inative pelo lápis se for resquício da planilha.

**PASSO A PASSO** (esta versão TEM mudança de banco — 1 coluna nova):

1. Faça upload do `Alimenta-LRV-v0.20-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.20-patch.zip
   ```
2. Rode **uma vez** o push do banco (adiciona a coluna `balanceMoney` — saldo
   em R$ do contratos; é adição segura, não apaga nada):
   ```bash
   bun run db:push
   ```
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.20: saldos reais do contratos (sincronização), soma com 2 fornecedores e preço/valor por fornecedor" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.
4. **Primeira sincronização**: Cadastros › Fornecedores › **Sincronizar
   saldos** → confira o relatório (lidas/atualizadas/criadas e as listas de
   fora). Recomenda-se sincronizar sempre depois de registrar pedidos no
   sistema de contratos.

---

## Atualizando para a v0.19 (patch — no Codespace, ~3 min + deploy)

> **Versão do prazo de fechamento** — o prazo agora vale até as **15h, horário
> de Cuiabá** (antes o servidor gravava 17h no fuso dele, que é UTC — ou seja,
> 13h de Cuiabá: o aviso de "fechamento atrasado" estourava 2h antes do
> combinado).

**O que mudou, em resumo:**

- **Regra única**: fechamento da semana sempre às **15h de Cuiabá (UTC−4) =
  19h UTC** — no calendário gerado, na edição manual de datas (Cadastros) e
  no seed. Mato Grosso não tem horário de verão, então é fixo o ano todo.
- **As semanas que já existem se corrigem sozinhas**: ao abrir qualquer tela
  que mostra prazo (Iniciar, Calendário, Cadastros), o sistema sobe o prazo
  antigo (13h de Cuiabá) para 15h — uma vez só, sem passo manual. O aviso
  "fechamento atrasado" que aparecia 2h mais cedo simplesmente para de
  aparecer antes da hora.
- **Rótulos atualizados**: a barra do topo e os Cadastros agora mostram
  "fecha dd/mm **15h**"; o diálogo de ajuste de datas explica "prazo às 15h,
  horário de Cuiabá".
- A contagem regressiva do card "Semana em andamento" (Iniciar) segue o mesmo
  instante de sempre — agora na hora certa.

1. Faça upload do `Alimenta-LRV-v0.19-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.19-patch.zip
   ```
2. **NÃO precisa** rodar `db:push` (o banco não mudou nesta versão) nem seed —
   a correção dos prazos antigos acontece sozinha no primeiro acesso.
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.19: prazo de fechamento às 15h de Cuiabá (19h UTC) em todo o sistema, com correção automática das semanas existentes" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

---

## Atualizando para a v0.18 (patch — no Codespace, ~3 min + deploy)

> **Versão da página inicial** — o antigo "Painel" vira **Iniciar** e passa a
> responder a primeira pergunta de todo dia: *"em que semana estamos e o que
> eu preciso fazer agora?"* A conferência de semana enviada ganha a mesma
> organização da grade de lançamento.

**O que mudou, em resumo:**

- **"Painel" agora é "Iniciar"** no menu (ícone de casa) e no título da
  página — é a porta de entrada do fluxo semanal, não só um painel de dados.
- **Card "Semana em andamento" no topo**: a semana que pede atenção agora
  (a aberta mais antiga — atrasada ou não; sem abertas, a fechada esperando
  distribuição; senão a última enviada, com as guias a confirmar). Mostra
  estado, contagem regressiva até o fechamento ("fecha em 2d 5h" ou
  "fechamento atrasado há…"), barra de progresso do lançamento
  (X escolas lançaram) e as ações diretas: Lançar/conferir, Fechar semana
  (Adm), Distribuir e enviar (Adm), Guias e pedidos e Detalhes.
- **Conferir semana enviada no formato do lançamento**: ao clicar numa semana
  já enviada no calendário, os itens de cada escola (abas "Por escola" e
  "Por item") vêm agrupados por categoria — faixas em caixa alta na MESMA
  ordem que a merendeira viu ao digitar (a ordem organizada pelo Adm nos
  Cadastros). Antes era uma lista sem ordem nenhuma.
- **Botão "Ver grade"** na conferência de semanas fechadas/enviadas: abre a
  grade completa (produtos × escolas, com TOTAL e saldo) em modo somente
  leitura — a mesma tela do lançamento, sem campo de digitação.
- **Card "Próximas semanas"** no lugar do aviso estático "Sistema de
  contratos": as 4 próximas semanas com data, estado e prazo de fechamento;
  um clique abre a conferência. (A integração com o contratos continua
  planejada — quando existir, volta pro painel com conteúdo de verdade.)
- Painel de conferência um pouco mais largo (leitura mais confortável dos
  itens com as faixas de categoria).

1. Faça upload do `Alimenta-LRV-v0.18-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.18-patch.zip
   ```
2. **NÃO precisa** rodar `db:push` (o banco não mudou nesta versão) nem seed.
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.18: Painel vira Iniciar com semana em andamento em destaque, conferência de semana enviada no formato do lançamento, botão Ver grade e próximas semanas" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

---

## Atualizando para a v0.17 (patch — no Codespace, ~3 min + deploy)

> **Versão de acabamento** — 2 correções de bugs reais (edição de escola e o
> "quem digitou ?"), conferência cega e pedido extra em transação, e uma leva
> de melhorias de consistência que a 2ª leitura completa do sistema apontou.

**O que mudou, em resumo:**

- **Corrigido: editar escola dava erro 500** desde a v0.14 (o mesmo bug do
  produto que a v0.16 corrigiu — nas escolas tinha ficado). Agora o lápis
  salva normal.
- **"Quem digitou" volta a aparecer** — o lançamento gravava o nome onde a
  leitura esperava o ID, e exibia "?" para itens digitados pelo app. Padronizado:
  autoria (quem digitou / conferiu / confirmou despacho) guarda o ID e a tela
  mostra o nome — inclusive nas guias impressas ("por …") e na coluna "por" do
  Estoque, onde as reservas mostravam um código ilegível.
- **2ª digitação (conferência cega) e resolução de divergências em transação** —
  a conferência inteira de uma escola entra de uma vez (ou tudo muda, ou nada
  muda); antes cada item era um comando isolado.
- **Pedido extra em transação** — pedido + todos os itens de uma vez (antes,
  uma queda no meio deixava o pedido criado sem os itens).
- **Inventário duplicado pede confirmação** — lançar inventário de um produto
  que já teve inventário nas últimas 24h faz o sistema perguntar antes
  (inventário SOMA ao físico; contar 2× por engano dobrava o saldo). É só
  confirmar se for contagem nova de verdade.
- **Produto com nome repetido na mesma categoria é recusado** (criar e editar)
  — antes nasciam 2 linhas iguais na grade, uma sem história.
- **Auditoria: busca ignora maiúsculas/minúsculas** ("fechar" agora acha
  "FECHAR").
- **Debaixo do capô**: painel e pedidos com menos consultas ao banco (fim dos
  N+1), painel usando o MESMO motor de saldo do Estoque (1 implementação da
  verdade), e o build do sistema voltou a quebrar quando há erro de tipo
  (a válvula que estava aberta fechou — erros de tipo não passam mais
  despercebidos).
- **Corrigido de carona**: as setinhas de reordenar PRODUTO dentro da categoria
  estavam quebradas desde a v0.16 (devolviam "nada para atualizar" sem tocar na
  tela) — voltaram a funcionar.

1. Faça upload do `Alimenta-LRV-v0.17-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.17-patch.zip
   ```
2. **NÃO precisa** rodar `db:push` (o banco não mudou nesta versão) nem seed.
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.17: edição de escola ok, autoria padronizada, conferência/resolução/pedido extra em transação, inventário com confirmação, produto duplicado bloqueado, busca da auditoria insensível a caixa" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

---

## Atualizando para a v0.16 (patch — no Codespace, ~3 min + deploy)

> **Versão de robustez + organização** — nada muda no dia a dia de quem lança
> pedido; o que muda é a segurança contra imprevistos (e alguns atalhos novos
> nos Cadastros). Fruto da leitura completa do sistema: 3 melhorias internas
> importantes, a trava no seed e os itens verdes da lista.

**O que mudou, em resumo:**

- **Operações grandes agora são atômicas** (tudo-ou-nada): fechar semana,
  reabrir, distribuir, confirmar despacho, guia suplementar, preparar ano e
  deslocar semanas do recesso. Antes, se algo caísse no meio, ficava pela
  metade (reserva dupla ou baixa incompleta). De quebra, o clique duplo em
  “fechar semana” (ou a 2ª aba aberta) não reserva 2× — quem chega primeiro
  fecha, o outro recebe “semana não está aberta”.
- **Conta desativada perde o acesso na hora** — antes, quem foi desativado
  continuava usando por até 8h (o tempo do login). Agora cada uso confere a
  conta (e o papel ATUAL: promoveu alguém, vale sem re-login). Se sua
  sessão terminar, o sistema volta para o login com um aviso amigável.
- **Backup completo** — novo botão **“Backup JSON”** no topo dos Cadastros
  (só Adm). Baixa TUDO (cadastros, semanas, lançamentos, estoque, pedidos,
  guias e auditoria) num arquivo só. **Recomendação: baixar 1× por semana e
  guardar no OneDrive/pendrive da secretaria** — o Supabase grátis não tem
  restauração automática; esse arquivo é o plano B. Para restaurar, me
  mande o arquivo (não importar na mão).
- **Seed com trava de confirmação** — `bun run seed` agora MOSTRA o que o
  banco tem e pede para digitar `APAGAR` antes de limpar (banco vazio segue
  direto; para rotina de teste: `SEED_FORCE=1 bun run seed`). Acabou o
  risco de rodar sem querer e perder tudo.
- **Excluir fornecedor** (lixeira no card): sem histórico exclui de vez; com
  histórico **inativa** o fornecedor **e os itens licitados dele** (saem da
  distribuição e da grade; pedidos antigos intactos). Para voltar: editar o
  fornecedor e religar os itens um a um.
- **Renomear categoria em lote** (ícone de etiqueta no título da categoria):
  todos os produtos passam para o novo nome de uma vez; se já existir uma
  categoria com esse nome, **as duas se juntam**.
- **Auditoria com filtros de verdade** — ação, usuário, entidade e busca
  livre (ex.: digitar “reabrir” ou o nome de alguém), aplicados no servidor.
- **Produto Ativo/Inativo** (botão de energia na linha do produto — pedido
  seu): desativar tira o produto da grade de lançamento e das novas guias —
  perfeito entre uma licitação e outra, sem poluir a digitação das escolas.
  Reativar é um clique. No Estoque CD, o produto inativo **continua
  aparecendo enquanto tiver saldo** (o CD não perde a prateleira de vista) e
  some quando zerar. O histórico nunca é apagado.
- **Corrigido: editar produto dava erro 500** desde a v0.14 (a tela mandava
  campos a mais no salvamento) — agora edita normal.

1. Faça upload do `Alimenta-LRV-v0.16-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.16-patch.zip
   ```
2. **NÃO precisa** rodar `db:push` (o banco não mudou nesta versão) nem seed.
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.16: operações atômicas, sessão revalidada, backup completo, seed com confirmação, produto ativo/inativo, fornecedor com histórico, renomear categoria, filtros na auditoria" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

> 💡 Sobre as senhas padrão (lembrete da leitura do sistema): se ainda não
> trocou as 6 senhas que vieram do seed (`Admin@2026` etc.), vale conferir em
> Cadastros → Usuários — tentar entrar com a padrão é o teste mais rápido.

---

## Atualizando para a v0.15 (patch de correção — no Codespace, ~2 min + deploy)

> **Conserta o erro de conexão que apareceu ao testar a v0.14** — aquela
> mensagem do banco nos logs: *"max clients reached ... pool_size: 15"*
> (EMAXCONNSESSION). **Nenhum dado foi afetado** — era o banco recusando
> conexões novas, não um problema de cadastro.

**O que aconteceu, em resumo:** o Supabase aceita no máximo **15 conexões
abertas ao mesmo tempo**. Sem ninguém perceber, o sistema reservava um
> número alto de conexões em CADA lugar que roda — o terminal de testes do
> Codespace, o `db:push` e cada função do site na Vercel, cada um com as suas.
> Testando a v0.14 com tudo isso junto, o teto estourou e o banco passou a
> recusar (`max clients reached`) — e como TUDO depende do banco, as telas
> pararam de carregar em qualquer página.

**A correção:** agora cada lugar usa pouquíssimas conexões (o terminal de
> testes, 3; cada função na Vercel, 1) e, quando todas estão ocupadas, a
> consulta **espera em fila** em vez de dar erro. O sistema inteiro cabe
> folgado nos 15 — mesmo com o site no ar, o terminal aberto e o `db:push`
> rodando ao mesmo tempo. De quebra, o terminal parou de encher de linhas
> `prisma:query` — agora só aparece o que importa (avisos e erros).

1. Faça upload do `Alimenta-LRV-v0.15-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.15-patch.zip
   ```
2. **NÃO precisa** rodar `db:push` (o banco não mudou nesta versão) nem seed.
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) — **isso já libera as conexões
   velhas que ficaram presas** — e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.15: corrige erro de conexão com o banco — limite de conexões por processo" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

> 💡 Duas dicas para não ver esse erro de novo: (1) deixe **um só** terminal
> com `bun run dev` rodando — cada terminal extra segura conexões à toa;
> (2) se a mensagem voltar um dia (raro), espere uns 5 minutos que as
> conexões paradas se soltam sozinhas — ou reinicie o dev.

---

## Atualizando para a v0.14 (patch — no Codespace, ~3 min + deploy)

> **Cadastros completos** — agora dá para **ordenar as categorias** (as setinhas
> do título da categoria), criar **produto novo**, **editar o fornecedor**
> inteiro (nome, CNPJ, e-mail, telefone, contrato), **excluir escola e produto**
> com verificação de histórico, **buscar** nas abas Escolas e Usuários,
> **deslocar uma semana e todas as seguintes** de uma vez no Calendário, e
> **exportar tudo em XLSX** (6 abas).

1. Faça upload do `Alimenta-LRV-v0.14-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.14-patch.zip
   ```
2. **ESTA VEZ PRECISA** rodar `bun run db:push` UMA vez (cria a tabelinha
   `Setting`, que guarda a ordem das categorias — é aditivo e não toca em
   nenhum dado existente):
   ```bash
   bun run db:push
   ```
   ⚠️ **NÃO rode `bun run seed`** — o seed zera o banco.
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.14: cadastros completos — ordem de categorias, novo produto, fornecedor editável, exclusão com histórico, busca, calendário em lote, XLSX" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

**O que mudou:**

- **Produtos — ordem das CATEGORIAS** (o que faltava): o título de cada
  categoria ganhou as próprias setinhas ↑/↓. A ordem escolhida vale em TODO o
  sistema — **grade de lançamento, estoque do CD, relatórios e impressos**
  leem a mesma lista (é o mesmo mecanismo da ordem dos produtos do v0.13,
  agora para as categorias). Categoria nova digitada no cadastro nasce no fim
  da lista; com uma busca ativa as setinhas ficam ocultas (igual às dos
  produtos).
- **Produtos — botão “Novo produto”** — nome, unidade, categoria (escolhe uma
  existente na lista ou digita uma nova), origem AF/mercado, estocável, código do CD,
  marca aprovada e preços de referência. O produto nasce no **fim da
  categoria** — dali a posição é ajustada com as setinhas.
- **Fornecedores — edição completa** — o lápis no cartão abre **nome, CNPJ,
  e-mail, telefone, contrato nº, marcação AF e ativo/inativo**. CNPJ, e-mail e
  telefone aparecem no cartão e no XLSX. A edição rápida do contrato nº
  continua lá (campo inline) e os itens licitados continuam clicáveis.
- **Escola e produto — excluir com verificação de histórico** — a lixeira
  pergunta antes: **sem histórico** (nenhum lançamento, guia, movimento ou
  licitação) exclui de vez; **com histórico** o botão vira **“Inativar”**
  (escola) / **“Desativar”** (produto) — o que tem movimento no sistema não se
  apaga, se desativa, e pode ser reativado depois. O diálogo mostra exatamente
  o que existe (ex.: “14 lançamentos, 3 guias”).
- **Busca nas abas Escolas e Usuários** — a mesma lupinha dos produtos:
  escolas por nome, contato ou rota; usuários por nome ou email.
- **Calendário — deslocar semana e as seguintes** — no diálogo de datas entrou
  a opção **“Deslocar também as semanas seguintes deste ano”**: no recesso,
  em vez de arrastar semana por semana, você move UMA e todas as seguintes
  andam os mesmos dias (as datas relativas — fechamento, vans, entrega —
  andam junto). O toast confirma: “15 semanas seguintes deslocadas em 14 dias”.
- **Exportar XLSX** — botão no topo de Cadastros baixa **uma planilha com 6
  abas**: Escolas, Produtos (na ordem das categorias), Itens licitados,
  Fornecedores, Usários (com escolas atribuídas) e Calendário do ano — pronto
  para conferência, backup ou mandar para a Secretaria.

---

## Atualizando para a v0.13 (patch — no Codespace, ~2 min + deploy)

> **Cadastros + Usuários + Auditoria** — botão de **nova escola**, setinhas de
> ordem de produto **consertadas**, contas com **edição completa e exclusão**,
> papel renomeado de "Gestor" para **"Adm"** (e o Adm também pode ter escolas
> atribuídas), "Estocista" → **"Estoquista"**, e a **Auditoria** ficou
> minimalista, no rodapé ao lado do Sair e **aberta a todos os usuários**.

1. Faça upload do `Alimenta-LRV-v0.13-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.13-patch.zip
   ```
2. **NÃO precisa** rodar `db:push` (o banco não mudou) nem seed.
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.13: cadastros — nova escola, ordem de produtos, usuários editáveis, Adm, auditoria de todos" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

**O que mudou:**

- **Escolas — botão “Nova escola”** — cria unidade com fase, rota, alunos
  (parcial + integral), refeições/dia, contato, telefone, CC das merendeiras e
  marcação de unidade de produção (padaria). O **total de alunos agora é
  automático** (parcial + integral) — inclusive ao editar uma escola que já
  existia. No topo da lista: quantas unidades ativas e o total de alunos da rede.
- **Produtos — ordem consertada** — as setinhas ↑/↓ não tinham efeito visível
  porque a lista era ordenada por nome. Agora a lista vem **agrupada por
  categoria** (na mesma ordem da grade de lançamento e dos impressos) e as
  setinhas trocam o produto de lugar **dentro da categoria** — o clique sempre
  reflete na tela e a nova ordem sai no papel. Durante uma busca as setinhas
  ficam ocultas (mover sem ver o vizinho confundiria).
- **Usuários — editar e excluir** — o lápis abre a edição de **nome, email,
  papel e senha**; a lixeira exclui a conta (com confirmação). Proteções:
  ninguém exclui a própria conta, o sistema nunca fica **sem um Adm ativo** e
  email duplicado é recusado. A aba continua visível **somente para o Adm**.
- **“Gestor” → “Adm”** em todo o sistema (menu, cadastros, avisos e telas de
  bloqueio) — e o **Adm também pode ter escolas atribuídas** (botão “Escolas”,
  igual ao da nutrição: organizacional, não trava nada).
- **“Estocista” → “Estoquista”** — grafia corrigida em todos os lugares.
- **Auditoria** — página minimalista (lista limpa, sem molduras), **visível
  para todos os usuários** logados, e o atalho saiu do menu principal: agora
  fica no **rodapé da barra lateral, ao lado do Sair**. A trilha continua
  append-only — nem o Adm apaga registro.

---

## Atualizando para a v0.12 (patch — no Codespace, ~2 min + deploy)

> **Ajustes nos Relatórios** — tabelas ordenáveis por coluna, valores de
> **Agricultura Familiar removidos** (o gasto real de AF tem fonte de recurso
> e dotação — isso mora no sistema de contratos; aqui a estimativa ficaria
> falsa) e XLSX turbinado.

1. Faça upload do `Alimenta-LRV-v0.12-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.12-patch.zip
   ```
2. **NÃO precisa** rodar `db:push` (o banco não mudou) nem seed.
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.12: relatórios ordenáveis, sem gasto AF, XLSX melhorado" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

**O que mudou:**

- **Tabelas ordenáveis por coluna** — clique no título de qualquer coluna
  (ex.: **Custo total** ou **R$/aluno-dia** no ranking) para ordenar de maior
  para menor; clique de novo para inverter. Vale para o ranking, a tabela por
  produto (inclusive por semana/mês) e a matriz Produto × unidade (inclusive
  pela coluna de uma escola — ordena os itens pelo consumo dela). Linhas com
  "—" (padaria, sem aluno/dia) ficam sempre no fim. Na tabela por produto e
  na matriz, um chip **“✕ ordenação”** devolve o agrupamento por categoria.
- **Gasto com Agricultura Familiar REMOVIDO** — card, porcentagem, parte verde
  das barras de categoria, coluna do XLSX e coluna da impressão. Motivo: este
  sistema não conhece a fonte de recurso nem a dotação — quem tem essa
  informação é o sistema de contratos. O selo **AF/mercado** ao lado do nome
  do produto continua (é a origem do cadastro, não é gasto).
- **XLSX melhorado** (verificado baixando e abrindo o arquivo de verdade):
  nova aba **Resumo** com os números dos cards; **larguras de coluna** em todas
  as abas; **autofiltro** na aba Por produto (filtrar por categoria direto no
  Excel); rodapé **CUSTO ESTIMADO** por semana/mês na aba Por produto; aba Por
  categoria com o **principal item** de cada categoria; sem coluna de AF.
- **Card novo no lugar do AF**: **custo médio por semana** (mensal) ou **por
  mês** (semestral/anual) — custo total ÷ colunas com lançamento.
- **Categorias com o principal item** — cada barra mostra qual item puxou o
  gasto daquela categoria (na tela, no XLSX e na impressão).

---

## Atualizando para a v0.11 (patch — no Codespace, ~2 min + deploy)

> **Repaginação completa dos Relatórios** — a página foi refeita de cima a baixo
> com o que realmente importa: consumo e **custo** por item, por categoria e por
> escola, para mês, semestre e ano — com filtro de 1, várias ou todas as unidades.

1. Faça upload do `Alimenta-LRV-v0.11-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.11-patch.zip
   ```
2. **NÃO precisa** rodar `db:push` (o banco não mudou) nem seed.
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.11: relatórios novos — consumo, custos, categorias e ranking" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

**O que a página de Relatórios tem agora:**

- **Mensal** — quantitativo de cada item no geral (colunas por semana) · matriz
  **Produto × Unidade** (quanto cada escola usou de cada item, com o custo por
  escola na última linha) · **custo por aluno/dia** e **custo por refeição**
  de cada escola no ranking
- **Semestral** — total de cada item no semestre (colunas por mês) · por escola,
  todas juntas ou consulta separada · **% de uso por categoria** (Hortaliças e
  Legumes, Frutas e Polpas, Doces e Manteiga…)
- **Anual** — custo financeiro estimado (com o valor de cada semestre) ·
  investimento por categoria · quantidade de cada item no ano (1º/2º sem) ·
  consumo de cada escola por item · **ranking de escolas por gasto** com custo
  por refeição, custo por aluno/dia e custo total por semestre e no ano
- **Agricultura Familiar** — quanto (R$ e %) foi investido em AF, com a régua do
  **mínimo legal de 30%** (FNDE) — em destaque no resumo e dentro das barras de
  categoria (parte verde = AF)
- **Custo por semana/mês** — gráfico de barras com o valor estimado de cada
  semana (no mensal) ou de cada mês (no semestral e anual)
- **Filtro de unidades** — o seletor ao lado do período agora deixa marcar **uma,
  várias ou todas** as escolas (antes era só uma ou todas); clicar numa linha do
  ranking também filtra só aquela escola
- **XLSX** — exporta 4 abas (Por produto, Produto × escola, Por escola, Por
  categoria) · **Imprimir** — relatório A4 **paisagem** com a mesma identidade
  dos pedidos (brasão, cabeçalho oficial), ranking, tabela por produto e a
  matriz produto × unidade
- **Bugs das tabelas antigas corrigidos**: colunas de semana desalinhadas (cada
  linha só tinha as próprias semanas — os números podiam aparecer na coluna
  errada); valor estimado calculado com o preço do semestre errado no relatório
  anual; "quantidade total" que somava kg com unidade com litro (número sem
  sentido — saiu, como no Estoque CD). Os custos são **estimados**:
  quantidade × preço licitado (média das licitações ativas do item; preço de
  referência do cadastro quando o item não tem licitação).

> 💡 **Como os números são calculados** (bom saber ao apresentar para a Secretaria):
> custo/aluno/dia = custo ÷ (alunos × dias letivos da escola) — contando só as
> semanas em que aquela escola lançou pedido; custo/refeição = custo ÷ refeições
> (refeições/dia da escola × dias letivos). A padaria aparece no custo e no
> custo/refeição, mas não no custo/aluno/dia (não tem alunos).

---

## Atualizando para a v0.10 (patch — no Codespace, ~2 min)

> Botões com nomes claros, pedido extra com **destino** (quem vai receber) e
> impressão igual à do pedido semanal; Estoque CD sem números sem sentido.

1. Faça upload do `Alimenta-LRV-v0.10-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.10-patch.zip
   ```
2. Este patch **mexe no banco** (campo novo "destino" do pedido extra) — rode **UMA vez**:
   ```bash
   bun run db:push
   ```
   (É só acrescentar uma coluna — **não perde nada** do que já está cadastrado.)
3. Reinicie o dev (`Ctrl+C` e `bun run dev`) e suba o commit (deploy no Vercel):
   ```bash
   git add . && git commit -m "v0.10: destino do pedido extra + impressão paisagem + contagens do estoque" && git push
   ```
   No Vercel: aguarde **Ready** e abra com `Ctrl+F5`.

**O que mudou na v0.10:**

- **Botões renomeados** na tela Impressos: "Pedido Extra Fornecedor" (pedir fora
  do ciclo) e "Pedido Extra Estoque" (o antigo "Lançamento extra" — acréscimo
  pós-despacho que baixa do estoque)
- **Pedido extra com destino**: ao gerar, o sistema pergunta **quem vai receber** —
  o CD (reposição de estoque) e/ou as escolas/unidades, podendo marcar mais de
  uma. O destino sai impresso no documento e fica gravado na auditoria
- **Impressão do pedido extra**: agora em A4 **paisagem** com a mesma cara do
  pedido semanal (cabeçalho, contrato nº, tabela) + quadro de DESTINO em
  destaque + grade de assinatura das unidades de destino no recebimento
- **Estoque CD**: o cabeçalho mostra contagens que dizem algo — **itens no
  catálogo**, **em falta (disponível ≤ 0)** e **itens a despachar**. As somas
  antigas ("físico total 1.145.199") somavam kg com unidade com litro e não
  informavam nada — saíram

---

## Atualizando para a v0.9.1 (patch — no Codespace, ~2 min + deploy)

> Correção para o **Vercel**: depois da v0.9, a página de Impressos podia dar erro
> `Unknown argument isExtra` **só na nuvem** (no Codespace funcionava normal). O banco
> não tem nada errado — o que aconteceu foi o build do Vercel reutilizar do cache um
> cliente Prisma gerado a partir do schema **antigo**. A correção obriga a regeração
> dele em todo build.

1. Faça upload do `Alimenta-LRV-v0.9.1-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.9.1-patch.zip
   ```
2. **NÃO precisa** rodar `db:push` (o schema não mudou) nem seed.
3. Confira e suba — o push dispara o deploy novo no Vercel:
   ```bash
   git status
   git add . && git commit -m "v0.9.1: regenerar cliente Prisma em todo build" && git push
   ```
   > Se o `git status` mostrar `prisma/schema.prisma` ou `src/...` como modificados,
   > o push da v0.9 não tinha sido concluído — deixe tudo no mesmo commit (é o que
   > faltava subir).
4. No painel do Vercel, aguarde o deploy ficar **Ready** (aba Deployments — o build
   leva 2 a 4 min) e depois abra o sistema com **`Ctrl+F5`** (recarrega sem cache do
   navegador). A página de Impressos volta a carregar e o botão "Pedido extra" funciona.

**O que mudou:** uma linha em `package.json` — `"postinstall": "prisma generate"` —
que roda automaticamente em **todo build** (nuvem e local), garantindo que o cliente
Prisma seja sempre gerado do schema atual. É a configuração que a própria Prisma
recomenda para deploys no Vercel.

---

## Atualizando para a v0.9 (patch — no Codespace, ~2 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.9-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.9-patch.zip
   ```
2. Este patch **mexe no banco** (campos novos do pedido extra) — rode **UMA vez**:
   ```bash
   bun run db:push
   ```
   (É só acrecentar colunas — **não perde nada** do que já está cadastrado.)
3. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.

## O que mudou na v0.9 (pedido extra de fornecedor + impressão do pedido ajustada)

- **Pedido extra de fornecedor (novo)**: botão "Pedido extra" na tela de
  Impressos (só para o gestor). Escolhe o fornecedor, digita as quantidades nos
  **itens licitados dele**, descreve o motivo (obrigatório) e pronto — gera o
  documento **PEDIDO EXTRA DE INSUMOS** em A4 retrato, com a mesma cara dos
  outros (brasão, contrato nº), o motivo em destaque, **2 linhas em branco**
  para anotar à mão e campos de assinatura (solicitação × entrega). Ele fica
  num card tracejado na aba "Pedidos por fornecedor", separado dos pedidos
  da semana — **não mexe nos pedidos REV** e vai para a auditoria com o motivo.
- **Lançamento extra do estoque — o par do pedido extra**: quando a compra
  extra chega, o recebimento continua sendo registrado em **Estoque › Entrada**
  (com nota fiscal) — esse caminho já existia e segue igual. Ou seja: o
  "Pedido extra" pede, o "Lançamento extra" (Estoque › Entrada, ou a guia
  suplementar quando é despacho para escola) recebe.
- **Ordem das escolas na impressão**: as colunas (e a grade de assinaturas)
  agora saem na ordem que a rede usa: **Creches → Infantil → Regular →
  Integral → Interior → Produção**. A ordem é lida do nome da escola
  ("Creche…", "Cei…", "Pré-Escola…", "Fund. Regular…", "Fund. Integral…",
  "Interior…", Padaria) — se o cadastro da fase estiver desatualizado, o
  documento sai certo do mesmo jeito.
- **Saiu a linha "TOTAL POR ESCOLA"** da impressão — somar itens diferentes
  (kg + unidades + maços…) não dizia nada. A coluna TOTAL de cada produto
  continua, que é a que importa para o fornecedor separar o pedido.
- **Fim do espaço morto depois do TOTAL**: as colunas de escola agora dividem
  a folha INTEIRA. Com 26 escolas, cada coluna sai com ~8,7mm (antes 8mm
  travados, sobravam uns 19mm em branco na ponta direita) — número mais
  folgado para ler e marcar.
- **Nova rotina de teste (mais rápida e sem enrolação)**: troquei o jeito de
  validar as mudanças. Agora é **um comando só** (`bash scripts/valida.sh`)
  que roda o build de produção contra um banco de teste com as 26 escolas
  reais e confere **33 pontos objetivos** — API, medidas em milímetros no
  documento, número de páginas e orientação dos PDFs — com **timeout fixo em
  cada etapa e sem repetição em loop**. A rodada completa desta versão
  passou nas 33 verificações de uma vez.

## Atualizando para a v0.8 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.8-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.8-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).
   (Este patch **não mexe no banco** — nada de `db:push` desta vez.)

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.

## O que mudou na v0.8 (guia de despacho: paisagem com as 2 vias lado a lado + despacho de rota em 1 clique)

- **Folha em paisagem, cada comprovante num lado**: a guia de despacho agora sai
  em **A4 paisagem** com as 2 vias **lado a lado** — a da esquerda fica na
  escola, a da direita com o conferente do CD. É só cortar na linha tracejada
  do meio (tem tesourinha). Cada via ganha a **altura inteira da folha**, então
  sobra espaço para itens, linhas de reserva e assinatura sem aperto.
- **Tabela mais limpa**: saiu a coluna "Marca aprovada"; o **OK foi para a
  direita, ao lado da quantidade** — a caixinha fica na ponta do dedo na hora
  de conferir.
- **2 linhas em branco por padrão**: logo abaixo dos itens, sempre saem duas
  linhas vazias com a caixinha de OK — para anotar à mão algo que precise
  entrar em cima da hora.
- **Por que "Guia de Despacho 01" nas duas vias?** Não é erro: o número é da
  **guia** (as duas vias são o mesmo documento, como as vias de uma nota
  fiscal — as duas têm que ter o mesmo número para poderem se referir à
  mesma entrega). Agora está escrito "GUIA DE DESPACHO **Nº** 01" para ficar
  claro, e a tarja preta segue identificando qual via é qual.
- **Assinatura com folga**: aumentei o espaço entre a tabela e os campos de
  assinatura (uns 3 mm) — a assinatura não invade a tabela sem querer.
- **"Confirmar despacho" continua existindo — e agora entende o porquê**: esse
  botão é o momento em que o **estoque do CD é baixado** (o caminhão saiu de
  verdade). Sem ele, o estoque ficaria para sempre "a despachar". Para não
  ficar clicando guia por guia, criei o botão **"Despachar rota inteira"** no
  cabeçalho de cada rota: **1 clique confirma todas as guias pendentes da
  rota** e baixa o estoque de uma vez. O selo âmbar dos cards agora diz
  "a despachar" (antes "a confirmar").
- **Lançamento extra mais seguro**: a guia suplementar (acréscimo
  pós-despacho) agora **nasce já despachada** — a baixa do estoque acontece
  na hora em que ela é criada, como sempre foi, e o botão "Confirmar
  despacho" não aparece mais nela (se aparecesse e alguém clicasse, o
  estoque baixaria duas vezes).
- Tudo testado no pior caso: guia suplementar com **22 itens em 1 folha**
  paisagem, e o lote completo (cada guia numa folha própria) — nada vaza,
  nada corta.

## Atualizando para a v0.7.1 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.7.1-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.7.1-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).
   (Este patch **não mexe no banco** — nada de `db:push` desta vez.)

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.

## O que mudou na v0.7.1 (medidas da guia do fornecedor + guia de despacho com a mesma cara)

- **Medidas da guia do fornecedor no milímetro** (como você pediu): coluna
  **Produto com 3,5 cm** (era 6,2 cm) — nome comprido agora quebra em 2-3
  linhas em vez de ser cortado — e **colunas de escola com 0,8 cm**, com as
  quantidades alinhadas ao centro, logo abaixo do nome vertical.
- **Pedido com poucas escolas** (fornecedor pequeno): as colunas de escola
  esticam um pouco (até 1,8 cm) para a matriz preencher a folha em vez de
  ficar amontoada num canto — com 26/27 escolas a coluna sai exatamente
  0,8 cm, como você mediu na régua.
- **Guia de despacho com a mesma identidade do pedido**: brasão + PREFEITURA
  MUNICIPAL DE LUCAS DO RIO VERDE no cabeçalho, 100% preto e branco, título
  GUIA DE DESPACHO com a data de despacho, escola e rota em destaque, e a via
  identificada numa **tarja preta** (1ª VIA — ESCOLA / 2ª VIA — CONFERENTE
  DO CD). Continua sendo 2 vias na mesma folha, com linha de corte para
  recortar.
- **Guia com muitos itens** (escola que pede quase tudo do estoque): a partir
  de 17 itens a guia compacta sozinha (letra um degrau menor, linha mais
  justa) para as 2 vias continuarem cabendo na mesma folha — testada com 22
  itens em 1 página.
- O rodapé duplicado da guia saiu (a identidade ficou por conta do
  cabeçalho, que já traz prefeitura e data) — a folha ganhou espaço para os
  itens.

## Atualizando para a v0.7 (patch — no Codespace, ~2 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.7-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.7-patch.zip
   ```
2. **Este patch muda o schema** (coluna nova "contrato nº" no fornecedor) — rode:
   ```bash
   bun run db:push
   ```
   (só adiciona a coluna — nenhum dado é perdido nem alterado)
3. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.

## O que mudou na v0.7 (pedido do fornecedor: tela + guia de impressão nova)

- **Tabela de pedidos na tela consertada.** O cabeçalho era montado com as
  escolas do primeiro produto da lista — quando uma escola não pedia esse
  produto, as colunas desalinhavam (número sem nome, como você viu). Agora a
  tabela mostra **todas as escolas do pedido** (união dos produtos), com o
  nome em até 3 linhas (passe o mouse para ver o completo), coluna Produto e
  TOTAL congeladas na rolagem e uma linha de total por escola no pé.
- **Guia de impressão do fornecedor redesenhada — 1 folha, deitada (A4
  paisagem), preto e branco.** Feita para comportar as 26/27 escolas numa
  única folha:
  - **Brasão da prefeitura** + cabeçalho institucional no topo (ar de
    documento oficial);
  - **Contrato nº** em destaque no canto direito (vem do cadastro do
    fornecedor; se estiver vazio, sai uma linha para preencher à mão);
  - matriz **produtos × escolas** com o nome das escolas na vertical,
    completo (acabou o “02 APAE” — sem números na frente), TOTAL por
    produto e linha TOTAL POR ESCOLA;
  - embaixo, quadro de **RECEBIMENTO** com um campo de assinatura + data
    para **cada escola** — pequenos, organizados em colunas;
  - se um pedido tiver muitos produtos (>14), a matriz compacta sozinha;
    se ainda assim não couber, o quadro de assinaturas vai inteiro para a
    folha seguinte — nunca é cortado no meio.
- **Contrato nº por fornecedor**: Cadastros → Fornecedores → campo "Contrato
  nº" em cada card (salva ao sair do campo). Sai no cabeçalho do pedido
  impresso e como selo no card da tela.
- **Brasão**: `public/brasao-lrv.png` (versão oficial, fundo transparente,
  boa para P&B). Se a assessoria tiver um arquivo melhor, é só substituir
  esse arquivo com o mesmo nome.
- **Correção invisível na impressão**: o documento de impressão agora é
  montado fora da tela do sistema — nada da interface (tabelas, colunas
  congeladas) vaza para o papel em nenhuma impressão (pedidos, guias e
  relatórios).

## Atualizando para a v0.6.10 (ciclo do contrato — no Codespace, ~2 min)

O que a sincronização com o contratos passa a fazer (pedido do gestor em 02/12/2026). O patch é **cumulativo**: já contém tudo da v0.6.9, pode ser aplicado sobre a v0.6.8 ou sobre a v0.6.9.

1. **Preço na coluna do semestre certo** — o preço do contrato era gravado sempre no “Preço 1º sem”. Agora vai para a coluna do semestre de hoje (fev–jul = 1º semestre, ago–jan = 2º semestre). Na primeira sincronização depois do patch são reparados, de uma vez só, os itens criados neste semestre: (a) os que estavam com o preço só no 1º sem ganham o valor no 2º sem e o 1º sem vai a zero (83 itens no backup de 02/12); (b) os itens de planilha que já tinham o 2º sem e ficaram com 1º sem = 2º sem = preço do contrato recebem de volta o 1º sem do produto (71 itens no backup de 02/12) — é o bloco **Preço 1º sem recuperado do produto** do relatório.
2. **Contrato vencido não é saldo** — o contratos recusa pedido em contrato vencido; esse saldo deixa de entrar na soma aqui e some da grade. Contrato prorrogado lá volta a valer sozinho.
3. **Item que o contratos tirou sai da grade** — item licitado ativo cujo par (produto × fornecedor) não veio do contratos é **desativado**, quando (a) ele nasceu da sincronização (contrato vencido ou excluído lá, fornecedor fora do item) ou (b) é item de planilha antiga de um produto que hoje existe no contratos com outros fornecedores — é o caso da *Carne de Ovino × Primavera*, que só o Jeison tem lá. **Nada é apagado**: o par voltando ao contratos, o item reativa sozinho, com a capacidade semanal dele. Item que **você** desativou à mão continua inativo, como sempre.
4. **Troca de fornecedor não cria produto** — mesmo item com fornecedor novo → nasce só o item licitado do par novo, dentro do mesmo produto. Produto novo só nasce quando o **nome** do item no contrato não casa com nenhum produto ativo (pelo nome ou pelo “nome na licitação”); aí a aba Vínculos aponta a duplicata provável e “manter este” junta tudo no produto certo.
5. **Nº do contrato do fornecedor vem do contratos** — a cada sincronização, todos os contratos não vencidos do fornecedor (COOPERLAF: `103/2026 · 111/2026`). O que estiver digitado à mão em fornecedor que não está no contratos não é tocado.
6. **Relatório sem falso “atualizado”** — item com saldo em R$ igual a zero entrava em “atualizados” e em “mudanças de saldo 0 → 0” em toda sincronização (39 itens por corrida no backup de 02/12). Agora a segunda sincronização seguida fica com 0 atualizados.

### Como aplicar (no Codespace, ~2 min)

```bash
cd /workspaces/Alimenta-LRV
unzip Alimenta-LRV-v0.610-patch.zip -d .
bun run build
git add -A && git commit -m "v0.6.10: ciclo do contrato (semestre do preço, contrato vencido, item fora do contratos, nº do contrato)" && git push
```

NÃO rode `bun run seed` na atualização — o seed zera o banco. NÃO é preciso `bun run db:push`: este patch não muda o banco (a lista dos itens desativados pela sincronização vai em `Setting`, que já existe).

### Depois de aplicar: leia o relatório da primeira sincronização

1. Entre como Adm e sincronize (aba Vínculos ou o botão de sincronizar). O relatório ganhou quatro blocos: **Desativados**, **Reativados**, **Contratos vencidos** e **Nº do contrato atualizado nos fornecedores**.
2. Em “Desativados”, confira se algum item que você ainda usa saiu da grade. Se saiu, é porque o contratos não tem mais o par (produto × fornecedor) em contrato válido — resolva **lá** (empenho, contrato novo, prorrogação); na sincronização seguinte o item volta sozinho. A lista de “Aqui, mas sem empenho ativo” passa a mostrar só item de planilha de produto que não está no contratos.
3. Na lista de itens de cada fornecedor, o preço do contrato deve estar na coluna **2º sem** (hoje). O 1º sem fica vazio nos itens criados pela sincronização depois de agosto; nos itens de planilha antiga fica o 1º sem da planilha (o mesmo do produto). A estimativa do lançamento não muda: ela já usava o preço do contrato.

### Como o sistema se comporta quando a licitação vencer (resumo)

| Situação lá no contratos | O que acontece aqui |
| --- | --- |
| Contrato venceu, ninguém renovou | Itens daquele contrato saem da grade (desativados), saldo não conta; aparecem em “Contratos vencidos” |
| Mesmo item, mesmo fornecedor, contrato novo | Itens **reativam** com a capacidade e o histórico; preço na coluna do semestre corrente |
| Mesmo item (mesmo nome), fornecedor novo | Só nasce o item licitado do fornecedor novo, dentro do mesmo produto — nenhum produto novo |
| Mesmo item com outro nome no contrato | Nasce produto importado; a aba Vínculos aponta a duplicata e “manter este” junta (ou preencha o “nome na licitação” do item para casar de vez) |
| Estocável (CD) | Uma linha por produto, saldo zero (estoque é físico); fornecedor diferente só troca o vínculo |
| Perecível com 2 fornecedores (ex.: carne em isca) | Um item licitado por fornecedor, cada um com o seu saldo; a distribuição respeita o saldo de cada item |

## Atualizando para a v0.6.9 (patch da auditoria total de 02/12/2026)

Correções da auditoria completa da base v0.6.8 (relatório `Auditoria-v068-relatorio.md`):

1. **Ponte do recebimento reativada** — desde 13/11 a sincronização falhava ao ler os pedidos do contratos (consultava a tabela `Recebimento`, que na verdade se chama `recebimentos` no schema `controle`) e desligava a fase 2 em silêncio: recebimento de CD sinalizado lá **não virava entrada** no estoque daqui. A trilha mostrava `SYNC_SALDOS … recebimentos='ponte indisponível'` em toda corrida.
2. **Saída de estoque sem trava** — `Perda`/`Baixa` (tela Estoque) e a **guia suplementar** aceitavam quantidade acima do saldo e deixavam o físico negativo sem aviso. Agora respondem 422 com o saldo disponível. Entrada e devolução seguem livres.
3. **Corpos malformados** — JSON inválido em pedidos, estoque, distribuição, atribuições e bandeja respondiam HTTP 500; agora respondem 400. Quantidade de movimento só aceita número (ou texto numérico).
4. **Trilha de auditoria** — as ações da aba Vínculos (está correto, reabrir par, deixar de ignorar, mesclar) e o reset apareciam com o nome cru; agora têm rótulo e frase.
5. Pequenos: o backup JSON informa a versão certa; excluir produto também confere guias de despacho; “deslocar semanas seguintes” no calendário não cruza a fronteira do ano; `db-v051.sql` ganha o prefixo `controle.`; arquivo `.env.example` incluído.

### Como aplicar (no Codespace, ~2 min)

```bash
cd /workspaces/Alimenta-LRV
unzip Alimenta-LRV-v0.69-patch.zip -d .
bun run build
git add -A && git commit -m "v0.6.9: ponte do recebimento, trava de estoque e robustez (auditoria v0.6.8)" && git push
```

NÃO rode `bun run seed` na atualização — o seed zera o banco. NÃO é preciso `bun run db:push`: este patch não muda o banco.

### Depois de aplicar: a primeira sincronização (importante)

1. Entre como Adm e sincronize (aba Vínculos ou o botão de sincronizar). A resposta da trilha passa a mostrar `recebimentos` com contagem em vez de “ponte indisponível”.
2. **Os recebimentos de CD sinalizados no contratos DEPOIS de 13/11 nunca viraram entrada aqui.** Na primeira sincronização eles entram todos de uma vez (nota “Contratos · Semana …”). Se o estoquista lançou alguma dessas entradas à mão nesse período, ela vai contar duas vezes: compare as entradas manuais desde 13/11 com as que a sincronização criar e ajuste a diferença — o caminho mais seguro é fazer a **contagem física do CD logo depois** da primeira sincronização.

## Atualizando para a v0.6.8 (patch + reset de testes — no Codespace, ~5 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.
> São duas partes: as correções (valem sozinhas, ao reiniciar) e o **reset de
> testes** — um comando que você roda **uma única vez**, com o sistema parado.

1. Faça upload do `Alimenta-LRV-v0.68-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.68-patch.zip
   ```
2. **Pare o dev** (`Ctrl+C` no terminal do `bun run dev`). O reset só roda com o
   sistema parado — ninguém pode estar gravando enquanto as tabelas são limpas.
3. **Veja o plano primeiro** (não altera nada — só imprime o que seria feito no
   SEU banco, com o nome de cada produto que sai e de cada um que fica):
   ```bash
   bun prisma/reset-testes.ts
   ```
4. Se os números do plano fizerem sentido, rode de verdade:
   ```bash
   bun prisma/reset-testes.ts --confirm
   ```
   Antes de apagar qualquer coisa o script grava uma cópia completa do banco em
   `backups/antes-reset-<data-e-hora>.json`. A pasta precisa ficar fora do git
   (o arquivo traz as senhas criptografadas dos usuários — não compartilhe):
   se a linha `backups/` ainda não estiver no `.gitignore`, o próprio script a
   acrescenta e avisa.
5. Suba o dev de novo (`bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`.

### O que o reset apaga e o que ele deixa

Pedido do gestor (02/12): "resetar o sistema — pedidos lançados, Distribuição e
produtos cadastrados manualmente — é a única vez". O reset apaga o que foi
**feito de teste** e deixa o que é **cadastro**. Números do backup de 02/12:

| Apaga | Fica |
| --- | --- |
| Lançamentos das escolas (1.368) e encaixes (961) | Produtos ativos (197), com o nome que você deu |
| Pedidos aos fornecedores (66 pedidos, 1.121 itens) | Fornecedores e itens licitados (157) |
| Guias de despacho (46 guias, 134 itens) | Escolas, usuários, calendário |
| Movimentações do estoque CD (1.234) e a contagem | Registro de recebimentos (1.767) — a entrega antiga não entra de novo |
| Os 35 produtos inativos ("ficam lá ocupando espaço") | Auditoria e configurações |

As 9 semanas fechadas ou enviadas voltam a **ABERTA**. Os 35 inativos são
resolvidos sozinhos: 17 têm um gêmeo ativo com o mesmo nome e são **mesclados**
nele (o gêmeo herda o vínculo, a marca CD e o código do contrato); 18 não têm
gêmeo, são **excluídos** e os nomes crus deles entram na lista de ignorados do
contratos (era o "excluo e ele volta"). Os **8 itens de fornecedor de
estocáveis** que a v0.6.7 tinha desligado voltam a ficar ativos. O estoque CD
começa em **zero** — o inventário que estava lá era de demonstração.

Os **54 produtos cadastrados à mão ficam** (azeite de dendê, macarrões sem
glúten, fórmulas infantis…): eles são o catálogo do CD, e apagá-los devolveria
os mesmos itens com o nome cru do contrato. Se ainda assim quiser apagá-los,
use a bandeira `--apagar-manuais`. Bandeiras do comando:

| Bandeira | Efeito |
| --- | --- |
| `--apagar-manuais` | apaga também os 54 produtos à mão (o código do contrato e a marca CD deles se perdem) |
| `--manter-estoque` | não zera o estoque físico: mantém inventário, entradas, despachos e a contagem; apaga só as reservas. Não use agora — o estoque atual é de demonstração |
| `--forcar` | permite um segundo reset (a primeira execução grava a trava `resetTestesEm`) |

### Depois do reset, na ordem

1. **Contagem física** — em **Estoque CD › Contagem física**. O estoque de cada
   estocável está em zero; a contagem registra o que de fato existe na prateleira.
2. **Sincronizar saldos** — em **Cadastros › Vínculos** (ou Fornecedores). A
   sincronização casa os itens do contratos com os produtos limpos; para os
   estocáveis cria ou atualiza o vínculo e **não** traz saldo (o saldo deles é
   o físico). Ela também roda sozinha quando um gestor abre o sistema com a
   última sincronização passada de 2h.
3. **Duplicatas prováveis** — em **Cadastros › Vínculos**. No backup de 02/12
   sobram 26 pares, quase todos "produto seu × nome cru do contrato" (o
   primeiro é justamente *Azeite de dendê (200ml)* × *AZEITE DE DENDÊ
   EXTRAVIRGEM*). Em cada par: **manter este** no produto que deve ficar (o
   outro sai do catálogo e o nome cru dele não volta) ou **está correto**
   quando são dois itens de verdade (*CACAU EM PÓ* × *CHOCOLATE EM PÓ*,
   *Manteiga* × *Couve Manteiga*).

## O que mudou na v0.6.8 (estocável com vínculo sem saldo + importado que não volta + reset de testes)

- **Estocável (CD) tem vínculo com o contratos, mas não puxa saldo de lá**
  (correção da regra da v0.6.7, pedido do gestor em 02/12). O item de contrato
  que aqui é estocável **precisa** do vínculo: é por ele que a entrega que o
  operário sinaliza lá (pedido conferido) casa com o produto do CD, e é o nome
  cru guardado no vínculo que segura o casamento quando você renomeia o
  produto. O que ele **não** faz é enxergar o saldo do contrato: o saldo do
  estocável fica **zero** e o estoque dele é só físico — entra pela
  sinalização de entrega (ENTRADA quando o pedido é conferido lá, BAIXA se a
  conferência for desfeita ou corrigida para menos), sai pelo despacho às
  escolas e pelas perdas; a contagem física corrige o saldo. O perecível segue
  como sempre (saldo = contratos). O gatilho é um
  só: a marca **CD/estocável** do produto — marque ou desmarque na aba
  Produtos e a próxima sincronização já obedece. A aba Vínculos mostra o selo
  "N CD com vínculo (entrega)" para você conferir.
- **Importado excluído não volta mais** ("quando eu excluo um produto que vem
  importado do contrato ele fica voltando"). Causa: o importado tem vínculo
  com o contratos, e a lixeira tratava o vínculo como "histórico" — em vez de
  excluir, só escondia. Produto inativo não casa com o contratos, então a
  linha de lá não achava ninguém e **nascia de novo** com o nome cru (no seu
  banco havia cinco "CARGA DE GAS ENGARRAFADO P45"). Agora excluir **exclui de
  verdade**, e excluir ou inativar um produto importado grava os nomes crus
  dele numa lista de **ignorados**: a sincronização pula aquela linha do
  contratos em vez de criar o produto de novo. A lista aparece na aba Vínculos,
  bloco **Ignorados do contratos**, com botão de **reverter** (o produto volta
  a nascer na sincronização seguinte). Nome que passa a casar com um produto
  ativo sai da lista sozinho.
- **"Manter este" nas duplicatas**. A lista de **Duplicatas prováveis** passou
  a achar também gêmeos pelo **nome base** (nome sem embalagem, tamanho e
  marca: *Azeite de dendê (200ml)* e *AZEITE DE DENDÊ EXTRAVIRGEM*) — a régua
  antiga só via nome igual ou "um contém o outro". Cada lado do par ganhou o
  botão **manter este**: mescla os dois — o que fica recebe o vínculo (o item
  de fornecedor com o nome cru), a marca CD e o código do contrato quando
  faltam; estoque físico, recebimentos e histórico acompanham o que fica; o
  nome descartado não volta pela sincronização. Quando os dois são itens de
  verdade, **está correto** continua sendo o botão. A lista **Sem vínculo com
  o contrato** ganhou o botão de mesclar para o mesmo caso (produto seu sem
  vínculo × gêmeo vindo do contratos).
- **Reset de testes** (`bun prisma/reset-testes.ts`): apaga lançamentos, encaixes,
  pedidos, guias, estoque e contagens; reabre as semanas; mescla os inativos
  com gêmeo ativo, exclui os sem gêmeo (com os nomes na lista de ignorados) e
  reativa os itens de fornecedor de estocáveis. Simulação antes de executar,
  backup automático antes de apagar e trava de uso único — detalhes em
  "Atualizando para a v0.6.8", acima.
- **Um nome para consertar à mão**: o produto ativo *Condimento: Açafrão (30g*
  está sem o parêntese final (o gêmeo inativo, com o nome certo, é mesclado
  nele no reset). Renomeie na aba Produtos — o vínculo não quebra.

## Atualizando para a v0.6.7 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.67-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.67-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`.

## O que mudou na v0.6.7 (fechamento do ciclo de vínculos)

- **"Está correto" na duplicata** (pedido do gestor: "a coxa s/ osso e a coxa
  são dois itens, mas eu não consigo marcar que está certo"). Cada par da
  lista ganhou o botão **✓ está correto**: grava a sua conferência (Setting
  `dupOk` + auditoria) e o par **sai da lista** — deixa de incomodar para
  sempre. Com o interruptor **"mostrar pares confirmados"** você revisa o que
  confirmou e pode **reabrir** qualquer par. Nada de vínculo muda ao
  confirmar — é a sua opinião registrada.
- **Estocável CD NÃO casa mais com o contratos** — *regra revogada na v0.6.8:
  o estocável volta a casar (precisa do vínculo para a entrega), só não recebe
  o saldo do contrato; o ícone "desligar" saiu.* Na v0.6.7 a ideia era (regra
  do gestor, depois corrigida: lá o
  estocável controla PEDIDO, aqui só estoque físico — vínculo duplica
  informação e puxa saldo de contratos para dentro do estoque): a
  sincronização **pulava** qualquer linha do contratos que batesse com
  estocável ativo (por nome do produto OU pelo nome na licitação gravado) e
  devolvia no relatório `estocaveisPulados`. Os vínculos que já existiam
  apareciam na aba Vínculos com o selo vermelho **estocável CD com vínculo** e
  o ícone **desligar**: o produto seguia para o estoque, só perdia o espelho
  do contrato.
- **Inativo que não sumia, sumiu**: a grade de Produtos agora **esconde os
  inativos por padrão** (interruptor "mostrar inativos (N)" traz de volta).
  E a lixeira do duplicado antigo **exclui de verdade** agora: licitação
  deixou de ser "histórico" (item de fornecedor apaga junto com o produto) —
  trava de verdade é entrada/movimentação/guia/contagem/pedido de fornecedor
  (essa checagem ganhou os pedidos CD, que faltavam).
- **"Vem do contrato" na própria grade**: todo produto com vínculo vivo
  ganha o selo verde **contrato** na linha da grade de Produtos — o tooltip
  mostra o fornecedor e **o nome cru que casa lá** (o DE_PARA). A resposta
  da "Abobrinha" agora aparece onde você estiver, não só na aba Vínculos.

## Atualizando para a v0.6.6 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.66-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.66-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`.

## O que mudou na v0.6.6 (aba Vínculos de contrato)

- **Cadastros › Vínculos — o raio-X de quem vem do contrato** (pergunta do
  gestor: "como sei que a Abobrinha é o item do contrato se eu já renomeei e
  mudei a categoria?", "o gás do meu estoque e o gás do contrato estão os dois
  ativos — qual vale?"). Para cada vínculo a aba mostra AO VIVO: produto local,
  fornecedor, **o nome cru que casa no contratos (DE_PARA)** e o saldo em
  unidade / R$ / teto licitado, com três flags: **sem nome na licitação**
  (renomear o produto quebraria o casamento — corrigir pelo lápis na própria
  linha), **saldo 0** (esses itens bloqueiam a confirmação na bandeja até
  haver empenho novo lá) e **fora do contratos** (o saldo NÃO veio da última
  sincronização — planilha antiga ou contrato encerrado; o espelho dele parou
  de se atualizar). Busca por produto/fornecedor e filtro **só pendências**
  (padrão) — com tudo verde, o sync está sadio.
- **Sem vínculo, separado por natureza**: **perecível** sem vínculo é RISCO
  (se for pedido, a bandeja sai com o nome do produto e pode não casar lá) e
  fica sempre visível, com marca de "em uso" (pedidos das últimas 8 semanas);
  **estocável CD** sem vínculo é NORMAL (compra/estoque próprio, nunca sai na
  bandeja, saldo válido = o físico) e só aparece com o interruptor. Lixeira
  na linha, com confirmação — o histórico fica intacto.
- **Duplicatas prováveis** — pares de produtos ATIVOS que parecem o mesmo
  item: mesmo nome normalizado, um nome contém o outro, ou compartilham um
  **identificador único com número** ("p45" — exatamente o caso do gás;
  tamanho de embalagem tipo "500g" NÃO conta, é coincidência de pacote). A
  regra: mantém o que casa com o contrato e lixeira o outro — 1 clique com
  confirmação. A noção de "mesmo nome" é a MESMA função norm() da
  sincronização: a tela nunca trata como duplicata um par que o sync considera
  distinto.
- **Sincronizar saldos também está aqui**: corrigiu DE_PARA, lixeirou o
  gêmeo, renomeou o importado → clicou, sincronizou, os flags viram na hora.

## Atualizando para a v0.6.5 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.65-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.65-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`.

## O que mudou na v0.6.5 (planilha da baixa em formato matriz)

- **A planilha do Betha agora é UMA matriz condensada** (ajuste pedido pelo
  gestor depois de usar a v0.6.4): **coluna A = produto, B = código e da
  coluna C em diante UMA COLUNA POR ESCOLA**, com a quantidade pedida por
  cada uma no período — sem coluna de unidade, só o essencial para a baixa.
  Zero fica em branco — o olho só encontra o que tem pedido. Última coluna =
  TOTAL do produto. As duas abas de lista da v0.6.4 (“por escola” e “por
  produto”) saíram: a matriz responde o que elas respondiam de forma mais
  legível. A aba “Sem código” continua, só quando existe pendência.
- **Período sem pedido não exporta mais planilha vazia**: avisa (“Nenhum
  pedido lançado em …”) e mantém o popover aberto para escolher outro recorte.

## Atualizando para a v0.6.4 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.64-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.64-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`.

## O que mudou na v0.6.4 (baixa no Betha + marca do produto)

- **Export Betha na tela Relatórios.** Botão novo **Betha** ao lado do XLSX: o
  auxiliar administrativo ou o estoquista escolhe **por semana** ou **mês
  completo** (com ano e mês próprios do popover, independentes da aba ativa) e
  sai a planilha `baixa-betha-<período>.xlsx` com o que a baixa precisa:
  **nome do produto, código e quantidade pedida POR ESCOLA**. Quatro
  abas: “Betha · por escola” (escola a escola), “Betha · por produto” (com
  autofiltro), “Betha · matriz” (produto × escola para conferência) e
  “Sem código”. A fonte é a mesma do relatório de consumo (os lançamentos das
  escolas) e o export vale **sempre para todas as unidades com pedido** — o
  filtro de unidades da tela não encolhe a baixa por engano.
- **O código do item agora é do Betha também.** O campo do cadastro que antes
  era só “Código (CD)” virou **“Código (CD / Betha)”**, com a dica de preencher
  para TODO item — estocável ou não (hortaliça, fruta, carne também precisam de
  código para a baixa). Itens usados no período que estão sem código saem com a
  célula vazia no export e listados na aba “Sem código”, com aviso na hora do
  download.
- **Marca aprovada em mais lugares (sem poluir).** Já existia no cadastro, no
  CSV de cadastros, no selo do lançamento e na guia impressa. Agora também: na
  tela **Estoque CD** (mesma linha da categoria, texto discreto) e como coluna
  **“Marca”** no XLSX “Por produto” do relatório de consumo. Na tela do
  relatório não entrou de propósito — é informação secundária.

## Atualizando para a v0.6.3 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.6.3-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.6.3-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`.

## O que mudou na v0.6.3 (fresta definitiva + lançamento em equipe)

- **A fresta entre TOTAL e saldo acabou de vez.** Restava um fio entre as duas
  colunas congeladas: o separador do TOTAL era uma borda **translúcida** (60% de
  opacidade) exatamente na fronteira com o saldo — a tabela passava por trás
  dele — e o arredondamento subpixel da tabela abria ainda um resquício. Agora
  o separador é uma borda **opaca** própria da coluna saldo, que cobre a
  fronteira em qualquer cenário de largura/zoom.
- **Lançamento em equipe: o que um lança aparece para o outro.** Testando com 2
  logins ao mesmo tempo, o que uma pessoa lançava só aparecia para a outra
  depois de sair e entrar na página. Agora o Lançamento se atualiza
  **silenciosamente a cada 15 segundos** (e na hora em que a janela volta ao
  foco) — balões de escolas, badges de conferência, TOTAL/saldo e a aba
  Conferência (todas as escolas) inclusive.
- **E sem atrapalhar quem está digitando** (a preocupação com “atualizar
  constante”): a atualização **não roda** enquanto alguém digita uma
  quantidade (campo focado), enquanto um diálogo está aberto (conferência
  cega, fechamento) ou com a aba oculta; o que foi digitado e ainda não salvou
  **sempre vence** o servidor (nada é sobrescrito); e a atualização não toca
  na seleção de escolas, na busca, no scroll nem no foco — só nos dados.

## Atualizando para a v0.6.2 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.6.2-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.6.2-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`.

## O que mudou na v0.6.2 (fresta das colunas congeladas + “remover item”)

- **Fresta entre TOTAL e saldo sumiu.** O cálculo da largura mínima da tabela
  não contava as duas colunas congeladas; o navegador espremia a coluna saldo
  para menos de 88 px e a TOTAL (pregada em `right: 88px`) descolava dela —
  abria uma fresta por onde a tabela rolava por trás, “meio bugada”. Agora a
  largura mínima inclui as duas colunas e nenhuma delas pode encolher abaixo
  do tamanho do encaixe (104 + 88 px).
- **O botão “remover item” funciona.** Bug de variável sombreada: o clique
  gravava a escolha na chave `undefined` em vez do produto — o botão nunca
  ficava selecionado e o item nunca saía. Corrigido (o mesmo bug podia afetar
  qualquer escolha nos itens “fora da 2ª digitação”).
- **Resolução de divergências mais clara.** A lista agora vem em dois grupos
  com cabeçalho (“valores diferentes — escolha o valor final” e “digitados só
  na 1ª — ficaram de fora da 2ª digitação”) e a escolha virou um segmento de
  chips com o **valor na frente** e a origem do lado (1ª / 2ª / manter):
  selecionado fica preenchido com ✓, “remover item” aparece com lixeira em
  vermelho, e “outro valor…” abre o campo **sem zerar** a escolha atual.
  Item digitado só na 2ª (não existia na 1ª) agora oferece “remover item”
  em vez de um confuso “usar 1ª · 0”.

## Atualizando para a v0.6.1 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.6.1-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.6.1-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`.

## O que mudou na v0.6.1 (conferência e fechamento)

- **Concluir a 2ª digitação sem digitar não dá “tudo certo”** — antes, apertar
  “Concluir conferência” com o formulário vazio retornava zero divergências e a
  tela dizia “Tudo confere” para uma conferência que não houve. Agora o botão só
  liga com ao menos 1 item digitado; e se uma submissão vazia chegar ao servidor
  (outra aba, API), ele devolve **todos os itens da 1ª como “não digitados na 2ª”**.
- **A 2ª digitação fica salva.** O servidor já gravava os valores (`quantity2`) no
  submit, mas reabrir o diálogo zerava o formulário “como se não tivesse salvo”.
  Agora reabrir **retoma os valores digitados** — dá para conferir metade hoje e
  continuar amanhã de onde parou.
- **Colunas TOTAL e saldo congeladas na Conferência.** Com as 26 escolas lado a
  lado a tabela rola ~2500 px e o total da semana sumia da vista. As duas últimas
  colunas agora ficam presas à direita (cabeçalho, corpo e rodapé de R$).
- **Escola sem conferência TRAVA o fechamento.** “Não deixar fechar o pedido sem
  que toda escola com quantidade esteja conferida”: passou de lembrete para
  trava dura — não existe “fechar mesmo assim” para isso (o `acknowledge` não
  passa por cima no servidor). O botão vira “Conferir as escolas primeiro”.
- **Item sem saldo é aviso, não trava.** “Com avisos, deve poder gerar pedido de
  item que ainda não tem saldo” (empenho ainda não saiu): o fechamento mostra o
  aviso e o pedido sai na distribuição com os sliders livres. Só não gera pedido
  quem não tem **nenhum fornecedor licitado** — o texto do aviso agora distingue
  os dois casos (“sem fornecedor licitado” × “acima do saldo”).

## Atualizando para a v0.6 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.6-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.6-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`.

## O que mudou na v0.6 (Distribuição — reformulada)

- **Acabaram as cotas em kg.** Não existe mais “cota por fornecedor” para digitar nem
>  slider de quantidade — o único limitador é o **saldo disponível do fornecedor**, e
>  ele é fixo: o sistema nunca deixa pedir mais do que o saldo permite.
- **Divisão em porcentagem com slider.** Em produtos com mais de um fornecedor, um
>  slider define **quanto por cento do pedido vai para cada um** — ex.: melão com
>  300 kg e saldo em 2 fornecedores: 30% para um (90 kg), o resto para o outro.
>  Arrastar um fornecedor redistribui o restante entre os demais, proporcional ao
>  saldo de cada um.
- **O slider respeita o saldo sozinho**: não dá para pôr 100% num fornecedor que
>  não tem saldo para o pedido inteiro — o controle simplesmente para no máximo
>  que o saldo dele permite (e não deixa ir abaixo do mínimo que os outros não
>  conseguem absorver). Divisão padrão: proporcional ao saldo.
- **A escola continua inteira**: o sistema encaixa cada escola num fornecedor
>  sozinho, aproximando os percentuais escolhidos (por isso os kg reais podem
>  diferir um pouco do alvo — é o “aproximadamente”). Quem saiu com um fornecedor
>  na semana passada troca na próxima (rodízio), sem você mexer em nada.
- **Déficit avisado, não travado**: quando nem todos os saldos juntos cobrem o
>  pedido, o card mostra “saldos cobrem X de Y kg” e os sliders ficam livres — o
>  excedente vira pendência do fornecedor que receber.
- **Menos texto na tela**: sumiram “estocáveis vão direto nas guias do CD”, a nota
>  de rodízio, a “capacidade sugerida”, o encaixe manual por escola e os parágrafos
>  explicativos. Cada card agora é: produto, total, fornecedores com saldo/kg/% e o
>  slider.

## Atualizando para a v0.5.1 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.5.1-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.5.1-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial.
> Este patch **não muda o schema** — não precisa de `bun run db:push`. Só código de interface.

## O que mudou na v0.5.1 (Lançamento — aviso de saldo em dois escopos)

- **O aviso de “itens acima do saldo” agora respeita a sua grade.** Antes ele somava a
  semana inteira: você lançava 6 escolas, nenhuma excedia, e o aviso acendia mesmo
  assim — e ao clicar você caía numa linha que não estava vermelha na sua vista
  (o excedente vinha de outra escola) e ficava perdido. Agora são **dois avisos**:
- **Vermelho — “N itens acima do saldo na grade”**: soma **só das escolas que estão
  na sua grade** (o mesmo número da coluna TOTAL, ao vivo enquanto você digita).
  Clicar abre a **lista completa de itens** — cada um leva à linha dele, que estará
  vermelha. Nada de “2 itens” com só o primeiro aparecendo (a lista fechada era
  cortada por reticências).
- **Âmbar — “N itens acima do saldo fora da grade”**: excedente da semana causado
  por escolas que **não** estão na sua grade (não dá para resolver na vista atual).
  Clicar abre a lista com a soma da semana e **quais escolas contribuíram**, cada
  uma com a quantidade — clicar numa escola a traz para a grade na hora, e o item
  aparece nela para você conferir/ajustar.
- O fechamento da semana continua usando a soma de todas as escolas (nada mudou
  lá) — a barra é que passou a dizer **onde** o excedente está.

## Atualizando para a v0.5 (patch — no Codespace, ~1 min)

> Patch zip com só os arquivos que mudaram. Descompacte **por cima** da raiz do projeto.

1. Faça upload do `Alimenta-LRV-v0.5-patch.zip` e descompacte por cima da raiz:
   ```bash
   unzip -o Alimenta-LRV-v0.5-patch.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial
> (serve para recomeçar do zero, não para atualizar).
> Este patch **não muda o schema** — não precisa de `bun run db:push`. Só código de interface.

## O que mudou na v0.5 (Lançamentos — fim do scroll duplo)

- **Acabou o scroll da página**: a casca do app agora tem altura fixa — o documento
  nunca mais rola. Na página de Lançamento, **só a grade (sheet) rola**; nas outras
  páginas, quem rola é a área de conteúdo (menu e topo ficam parados). Era o último
  pedaço do “scroll duplo”: a grade rolava dentro de uma página que também rolava.
- **Sheet do jeito planilha**: o cabeçalho (produto + escolas + total/saldo) fica
  **congelado no topo** enquanto você desce — sempre se sabe em que coluna está
  digitando; a coluna do produto fica congelada na lateral ao rolar para o lado; as
  faixas de categoria (Carnes, Frutas…) colam coladas sob o cabeçalho. Com ~10 linhas
  visíveis, o resto fica no scroll interno — nada de página puxando junto.
- **Conferência só com sinal binário, em uma linha**: o cabeçalho da coluna da escola
  agora é o nome + um ícone — ✓ verde (conferida: **lançamento e relançamento bateram**),
  ⚠ vermelha (divergência aberta), ● âmbar (lançada, ainda sem conferência). Saiu o
  texto “relançar” e todas as contagens (“2 ✓ conferida”, “0/2 conferidos”) que
  desalinhavam e sobrepunham a primeira coluna. Clique na coluna da escola para
  relançar (2ª digitação cega); o estado completo aparece no passar do mouse.
- **Contagens de itens removidas**: rodapé “itens lançados” da grade e linha
  “itens/escola” da Conferência saíram (o rodapé **R$ estimado** continua). Regra
  única em todo o sistema: **conferida = as duas digitações bateram** — sem isso,
  não está conferida.
- **Textos de dica removidos**: a linha “até 7 escolas na grade · Enter/↓↑ produto ·
  ←→ escola…” do cabeçalho, o “balão com número = escola já lançada…” e o
  “Enter/↓↑ produto · crosshair…” da barra de baixo saíram — o cabeçalho agora mostra
  só `Semana 02/11 · aberta` (e, fechada, o aviso de modo leitura no mesmo lugar, sem
  bloco extra).
- **“Escolas na grade” compactado**: quando recolhido é **uma linha só** — os balões
  das escolas da grade entraram na mesma linha do título (clique no balão tira a
  escola), sem espaços inúteis. Expandido, continua a lista por fase com busca.

## Atualizando para a v0.4 (patch — no Codespace, ~2 min)

> A partir da v0.4 o envio é um **patch zip**: dentro dele só os arquivos que mudaram,
> na mesma estrutura de pastas. Descompactar por cima substitui exatamente esses
> arquivos e deixa o resto intacto.

1. Faça upload do `Alimenta-LRV-v0.4-patch.zip` e descompacte **por cima** da raiz do projeto:
   ```bash
   unzip -o Alimenta-LRV-v0.4-patch.zip
   ```
2. Rode **uma vez** o push do schema (a semana ganhou as colunas da 2ª digitação:
   `quantity2`, `checkedBy`, `checkedAt`):
   ```bash
   bun run db:push
   ```
3. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial
> (serve para recomeçar do zero, não para atualizar).
> O patch não mexe no `.env`, no banco e nos dados — só substitui código.

## O que mudou na v0.4 (Lançamentos)

- **Até 7 escolas na grade** ao mesmo tempo (era 6). O limite avisa quando chega: “Máximo
  de 7 escolas ao mesmo tempo na grade”.
- **Crosshair na digitação**: a linha do produto e a coluna da escola ativas ficam
  destacadas, e a célula atual ganha um realce mais forte — dá para se localizar na
  grade sem se perder, mesmo com 7 colunas.
- **Relançamento (2ª digitação cega) no fluxo certo**: assim que você termina de lançar
  uma escola e passa para outra, o sistema pergunta **“Relançar agora?”** — o pedido
  ainda está fresco, a checagem dupla pede para digitar de novo **sem ver os valores da
  1ª vez**, e o sistema compara os dois. Também dá para relançar depois, pelo botão
  “2ª digitação” no cabeçalho da coluna da escola. Divergência não é erro: o sistema
  mostra **1ª × 2ª** lado a lado e você escolhe o valor final (pode ser nenhum dos dois).
  Editar a 1ª digitação depois de conferido devolve o item para “a conferir”.
- **Fases das escolas** — configurável em Cadastros → Escolas: **Creche, Infantil,
  Regular, Integral, Interior** (+ Produção para a padaria). O seletor de escolas agrupa
  por fase com balões coloridos, e a grade da Conferência cria cabeçalhos por grupo.
  As cores seguem a paleta do sistema, cada fase com o seu tom.
- **Conferência · Todas as Escolas redesenhada**: cards de resumo no topo (escolas que
  lançaram, itens lançados, estado da conferência cega, divergências) e a grade com o
  estado de cada escola — “sem lançamento”, “lançada”, “conferida” — agrupada por fase.
- **Bug do calendário do Painel corrigido** (“Nenhuma semana registrada nesta data” em
  semanas que existiam): o casamento de datas era feito com hora/fuso; agora compara
  **só a data**, no fuso do próprio banco — semanas deslocadas e meses navegáveis
  casam sempre.
- **Bug do “Fechar semana” corrigido**: fechar agora atualiza a página na hora — o botão
  vira **“Ir para a distribuição”** e o fluxo segue; clicar em fechar de novo é recusado
  pelo servidor (409) e o diálogo se auto-corrige, sem erro na tela.

### Ajustes finos da v0.4 (aplicados na v0.4.1)

- **Rodapé da grade em uma linha**: o “✓ conferida / 0/2 conferidos” que aparecia em
  duas linhas (e desalinhava a grade) saiu do rodapé — ele agora mostra só quantos itens
  cada escola lançou.
- **Conferência virou sinal binário no cabeçalho da coluna**: ✓ verde = conferida
  (lançamento e relançamento bateram); pílula “relançar” âmbar = ainda não; ⚠ vermelha =
  divergência aberta. Sem contagens no rosto da coluna — os detalhes (itens, conferidos,
  divergências) ficam no passar o mouse.
- **Scroll único**: a página de Lançamento agora ocupa a altura da tela — só a grade de
  produtos rola (a página inteira não rola mais junto). Na aba Conferência, idem.
- **Seletor de escolas começa recolhido** mostrando as escolas da grade como balões com
  × (clique para tirar); “Expandir” abre a lista completa por fase. Sem escolas
  selecionadas, ele abre sozinho.

## Atualizando para a v0.3 (no Codespace, ~1 min)

1. Faça upload do zip novo e descompacte **por cima** (substitui os arquivos, mantém o `.env`):
   ```bash
   unzip -o Alimenta-LRV-v0.3.zip
   ```
2. Reinicie o dev (`Ctrl+C` e `bun run dev`).

> Sem mudança de banco nesta versão — **não precisa** de `bun run db:push` (rodar não faz mal: dirá "in sync").
> Vindo da v0.1 (pulou a v0.2): rode `bun run db:push` uma vez (coluna `balanceTotal`).
> ⚠️ **NÃO rode `bun run seed` na atualização** — o seed zera o banco para o estado inicial
> (serve para recomeçar do zero, não para atualizar).

## O que mudou na v0.3 (Painel)

- **Divergência de datas resolvida** (seletor dizia 27/10, calendário dizia 26/10): não eram
  duas fontes — o calendário casava a semana pela segunda-feira exata, e a semana deslocada
  para terça (recesso) ficava de fora, “sem registro”. Agora a semana é casada pela sua
  posição real na grade: a deslocada aparece na linha certa, **clicável**, e o chip da
  linha mostra o rótulo verdadeiro (“27/10”), idêntico ao seletor do topo. Semanas deslocadas
  ganham um ícone e o dia do início real fica marcado na grade.
- **Clicar para poder lançar**: antes só semanas já lançadas respondiam ao clique. Agora a
  semana **em lançamento** abre o detalhe com o botão “Lançar / conferir” em destaque; e clicar
  em semana sem registro mostra um aviso em vez de nada.
- **Detalhe da semana com informação útil** — o coração desta versão. Os contadores agregados
  (“APAE: 15 itens”) não diziam nada; agora, ao clicar numa semana, abre um painel com três
  abas e **busca por nome, sem acento** (“melao” acha “Melão”):
  - **Por escola**: o que a escola pediu, item por item, com quantidade e quem entrega cada
    item (fornecedor ou CD) — escolas sem lançamento aparecem esmaecidas.
  - **Por item**: o item com todas as escolas, quantidades e o fornecedor de cada uma —
    “quem vai entregar o melão da Aquarela e quanto” em dois cliques. Sem distribuição
    ainda, mostra “aguardando distribuição” em cada item.
  - **Entregas**: **pedidos REV por fornecedor** (o que foi pedido a quem, com versão) e
    **guias do CD por escola** com estado — pendentes primeiro, em destaque “a confirmar”
    (a cobrar do fornecedor/CD), entregues conferidas.
- A barra de progresso mostra quantas escolas já lançaram; ações contextuais no rodapé
  (lançar, fechar, distribuir, guias) conforme o estado da semana.

## O que mudou na v0.2

- **Fechamento nunca mais no escuro** (corrige o bug relatado): ao fechar a semana, o sistema
  lista **tudo** antes — itens acima do saldo (quanto falta), itens sem fornecedor com saldo e
  escolas que não lançaram. O gestor confirma com os olhos abertos; não precisa reabrir para
  procurar erro. Semana fechada/enviada virou **conferência somente leitura**.
- **Lançamento multi-escola**: selecione até **6 escolas ao mesmo tempo** (chips com busca e
  atalho "minhas escolas"); a grade vira uma tabela escolas × produtos com totais e saldo.
  Enter/↓↑ navegamos entre produtos, ←→ entre escolas; a seleção fica salva por usuário.
  Botões "Fechar semana" e "Ir para a distribuição" direto na tela.
- **Painel calendário**: mês inteiro na tela, cada linha = uma semana clicável (cor por status,
  hoje em destaque). Ao clicar: o que foi enviado **por escola**, **quem entrega** (fornecedores
  com itens e escolas), progresso do lançamento e ações rápidas.
- **Distribuição só de fornecedores**: estocáveis saíram da tela (vão direto nas guias do CD).
  Cada fornecedor mostra **disponível (empenhado)** e **licitado**; cotas com **slider** além do
  número; filtro **"só itens com mais de 1 fornecedor"** (fornecedor único vai direto, em
  seção recolhida); encaixe manual oculto por padrão.
- **Estoque CD**: barra de busca (nome/código/categoria) + filtro "só pendências".
- **Relatórios por escola**: seletor "todas as escolas (comparativo)" ou escola específica em
  qualquer período — tabela de consumo por escola (itens, quantidade, % e valor), clicável
  para abrir o detalhe da escola; XLSX ganha aba "Por escola"; impressão A4 também.
- **Impressos com identidade**: barra verde institucional, marca LRV Alimenta, cabeçalho
  2 linhas, zebra sutil, tabelas mais compactas (cabem mais itens sem letra pequena),
  numeração de folhas, guias com semana e modo denso automático para muitos itens.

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
