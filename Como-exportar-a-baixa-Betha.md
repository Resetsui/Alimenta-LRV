# Como exportar a baixa do Betha — v0.6.5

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
   Período sem nenhum pedido lançado avisa e não gera planilha vazia.

## O que vem na planilha

**Aba “Baixa Betha” — uma matriz única e condensada:**

- **Coluna A** = nome do produto · **Coluna B** = código
- **Da coluna C em diante: uma coluna por escola**, com a quantidade pedida
  por ela no período — célula **em branco** significa nada pedido
- **Última coluna** = TOTAL do produto no período
- As escolas seguem a ordem da rede (Creche → Infantil → Regular → Integral →
  Interior → Produção) e os nomes vêm abreviados na régua do sistema
  (EM = Escola Municipal, Cr. = Creche, Int. = Interior)

**Aba “Sem código”** — só aparece quando falta código: os itens usados no
período que ainda não têm o código da prefeitura.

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
