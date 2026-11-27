# Investigação · produtos duplicados no catálogo (base v0.62 → correção v0.63)

## O que foi reportado

"O sistema tem itens que foram puxados do contrato (correto) mas também tem itens que
não são do contrato — isso está gerando uma dificuldade, coisas duplicadas."

Os 8 prints enviados confirmam. Em **Cadastros › Produtos** (230 produtos · 9 categorias ·
10 inativos), na categoria PRODUTOS CARNES aparecem, com o mesmo nome e preços de
referência diferentes:

| Par visto no print | Detalhe |
| --- | --- |
| "Linguiça calabresa" ×2 | uma `inativo` (kg · R$ 21,90) e outra ativa (KG · R$ 20,77) |
| "Ovos de galinha (dz)" ×2 | uma `inativo` (dz · R$ 11,01) e outra ativa (DUZIA · R$ 8,43) |
| "Salsicha" ×2 | uma `inativo` (kg · R$ 11,17) e outra (ativo, no fim da lista) |
| "Carne Suína" + "Carne Suína of" | ativa (KG · R$ 22,43) e `inativo` com sufixo estranho (kg · R$ 21,77) |

No **Estoque CD**, o catálogo mistura itens com código de contrato (Açúcar `121554`,
Adoçante stévia `708469`…) e itens SEM código ("Biscoito de Arroz (90g)" — `—`), ou seja:
puxados do contrato e criados à mão convivendo na mesma prateleira lógica.

## Como o catálogo é formado (caminhos que criam produto)

1. **Sincronização com o contratos** (`api/sync-saldos`, regra da v0.21) — a fonte oficial:
   item do contratos sem equivalente local **nasce** com o nome cru da licitação, na
   categoria "IMPORTADOS DO CONTRATOS". O casamento com o que já existe usa `norm()`
   (minúsculas, sem acento, pontuação vira espaço) sobre o nome do produto OU o campo
   "nome na licitação" (licitName).
2. **Cadastro manual** (`POST /api/products`) — "Novo produto", papel Adm/Nutrição.
3. **Seed/carga antiga** — dados pré-v0.17, quando não havia guarda nenhuma.

## Causa raiz (4 mecanismos, todos verificados no código)

1. **A guarda de nome repetido olhava só a MESMA categoria.** POST e PATCH (v0.17/v0.23)
   recusavam nome repetido apenas dentro da categoria do produto. Como a sincronização
   nasce numa categoria própria, o mesmo item podia existir ATIVO no cadastro manual e
   ATIVO na "IMPORTADOS DO CONTRATOS" — 2 linhas na grade de lançamento, 2 no impresso,
   saldo dividido. Este era o buraco maior e está **fechado na v0.63** (409 em categoria
   nenhuma, com a mesma `norm()` da sincronização — extraída para `lib/slug.ts`).
2. **O fluxo "desativar o antigo → renomear o importado" (v0.23, o caso do Iogurte) ficou
   pela metade na produção.** Por desenho, nome de produto INATIVO não bloqueia (para
   permitir exatamente esse fluxo) — então cada par "inativo kg/dz + ativo KG/DUZIA" dos
   prints é esse fluxo interrompido no meio: o antigo foi desativado, mas o importado
   nunca foi renomeado/reunido. Não é bug novo; é organização pendente, visível por
   causa do item 1.
3. **Variação de grafia quebra o casamento do sync.** `norm()` iguala caixa/acentos/
   pontuação, mas não sinônimos nem erros de digitação: "Carne Suína" × "Carne Suína of"
   são norm diferentes para a sincronização — o item do contratos com o nome cru
   diferente nasce separado. Também "Ovos de galinha (dz)" (com sufixo) × o nome cru da
   licitação sem sufixo. É intrínseco ao casamento por texto; a defesa é o DE_PARA
   manual ("Nome na licitação" na janela do fornecedor), que o sistema já tem.
4. **Legado pré-guarda.** Registros anteriores à v0.17 nunca foram revisados; o inventário
   do print (79 itens no CD com códigos misturados) carrega essa herança.

## O que a v0.63 entrega

- **Guarda global entre ativos** no POST e no PATCH (criar, renomear, mover de categoria e
  reativar) — 409 dizendo ONDE está o ativo com o mesmo nome. Testado: mesma categoria,
  outra categoria e renomeação, todos 409; nome novo, 200.
- **Selo "duplicata?"** nas linhas do Cadastros › Produtos: marca cada ativo que tem outro
  ativo com o mesmo nome normalizado (categoria nenhuma-importa) ou o mesmo código de CD
  (com limpeza do sufixo float do Excel "121554.0" == "121554" e ignorando códigos-lixo
  tipo "0.0"). O texto do selo diz com quem conflita. Na base de teste o mapa apontou
  8 pares reais do seed — a régua funciona em dados sujos.
- Os 5 itens da seção 3 (busca no seletor, Perda/Baixa, rótulos, alvos de toque, aviso do
  calendário) — ver README v0.63.

## Plano de limpeza dos dados de produção (manual, com a tela)

Os selos "duplicata?" são o roteiro. Para cada par, o fluxo da v0.23 — **nessa ordem**:

1. **Descidir qual fica.** Fica o que está casado com o contratos (o que recebe saldo na
   sincronização — em geral o da "IMPORTADOS DO CONTRATOS", ou o que tem licitação
   ativa). O outro será desativado.
2. **Conferir vínculos do que vai sair:** lançamentos (entries) e movimentações de estoque
   apontam para o produto, e NÃO migram sozinhos. Histórico antigo pode ficar no produto
   desativado (sai da grade, nada se perde); estoque físico pendente deve ser transferido
   ANTES: registrar a saída no antigo e a entrada no que fica (ou ajuste manual, com
   motivo).
3. **Desativar o antigo** (botão de desativar na linha — não excluir se tem histórico).
4. **Renomear o que fica** para o nome bonito, se ainda estiver com o nome cru da
   licitação. Renomear NÃO quebra o casamento: o nome cru fica gravado no campo
   "Nome na licitação" do item do fornecedor (seguro da v0.22).
5. **Conferir o item do contratos** na próxima sincronização: ele deve casar com o
   produto renomeado e não criar gêmeo novo (é exatamente o que a guarda da v0.63
   impede — se um dia tentar, agora o sistema recusa em vez de duplicar).

Caso especial "Carne Suína of": grafia com erro, inativo — apenas confirmar que
nenhum lançamento recente aponta para ele (o selo e o histórico da linha mostram) e
deixar desativado.

## O insumo que falta para a lista EXATA de duplicatas de produção

O relatório acima descreve o mecanismo e o que os prints mostram — mas a lista
completa (todos os pares, com ids, vínculos e saldo) só existe nos dados de produção.
Para eu gerar o mapa definitivo com a ordem segura de limpeza, peça um
**Cadastros › Backup JSON** e envie o arquivo: com ele eu rodo a mesma régua
(`norm()` + código de CD), cruzo os vínculos (entries, movements, licitations,
ordens) e devolvo uma planilha com cada par, o lado recomendado para desativar e o
que transferir antes — sem acesso a banco nenhum além do backup.

## Nota sobre o seed

A base de teste tem seus próprios pares (Condimento Cravo × Curry no código `170301`,
Sal × Sal Amoníaco no `121610`, Farinha Pronta × Fermento químico no `165480`) — o selo
já os aponta. Também tem códigos-lixo "0.0" de carga antiga, que a régua ignora de
propósito para não gerar falso positivo em massa.
