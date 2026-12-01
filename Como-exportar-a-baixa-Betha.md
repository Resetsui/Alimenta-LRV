# Como exportar a baixa do Betha — v0.6.4

**Para quem:** auxiliar administrativo e estoquista.
**O que resolve:** a planilha que a baixa no Betha precisa — nome do produto,
código e a quantidade pedida **por escola** no período.

## Passo a passo

1. Abra **Relatórios** e clique no botão **Betha** (ao lado do XLSX, no topo).
2. Escolha o recorte:
   - **Por semana** — um seletor de mês e um de semana (aparece só nessa opção);
   - **Mês completo** — soma todas as semanas do mês escolhido.
3. Confira **ano** e **mês** nos seletores do popover (independem dos filtros
   da tela de relatório) e clique em **Exportar planilha da baixa**.
4. O arquivo sai como `baixa-betha-<período>.xlsx` no seu download.

## O que vem na planilha

| Aba | Como usar |
| --- | --- |
| **Betha · por escola** | Todas as linhas agrupadas por escola (produto A→Z dentro de cada uma) — o fluxo natural de dar baixa escola a escola. |
| **Betha · por produto** | As mesmas linhas no recorte nome → código → escola → quantidade, com autofiltro para filtrar por escola ou código. |
| **Betha · matriz** | Linha = produto, coluna = escola, última coluna = total do produto — conferência visual rápida. |
| **Sem código** | Só aparece quando falta código: são os itens usados no período que ainda não têm o código da prefeitura. |

Colunas da baixa: **Escola · Produto · Código · Un · Quantidade** (a unidade
ajuda a conferir kg/L/unidade na hora de digitar).

## Itens sem código — resolver antes de fechar a baixa

O código que o Betha espera é o **mesmo campo do cadastro** do produto:
**Cadastros › Produtos › lápis › campo “Código (CD / Betha)”**. Preencha para
**todo item, estocável ou não** — hortaliça, fruta e carne também precisam de
código para a baixa. Depois de cadastrar, exporte de novo: a aba “Sem código”
desaparece quando está tudo preenchido.

## Detalhes que evitam surpresa

- O export vale **sempre para todas as unidades com pedido no período** — o
  filtro de unidades marcado na tela de relatório NÃO encolhe a planilha.
- Itens sem código não são cortados da planilha: saem com a célula de código
  vazia para você ver o que falta e cadastrar.
- A fonte é a mesma do relatório de consumo: o que cada escola lançou de
  pedido. Semana fechada ou aberta, o pedido lançado entra.
