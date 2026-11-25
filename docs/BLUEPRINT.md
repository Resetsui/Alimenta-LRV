# LRV Alimenta — Blueprint (v2, consolidado em 17/10/2026)

Documento de referência do sistema. **Consultar antes de mudar qualquer regra de fluxo.**
Cada decisão aqui nasceu de alinhamento com a Coordenação de Alimentação Escolar de Lucas do Rio Verde.

---

## 1. Fundamentos (invariantes)

1. **Quantidade, não dinheiro.** O controle mede kg/un. Financeiro (dotação, fonte, fase, % AF real)
   é território do sistema de contratos, que é a fonte da verdade financeira.
2. **Junção, não posição de linha.** Todo relatório nasce de consulta por dados
   (produto × escola × semana). Itens entrando/saindo de licitação nunca quebram relatório
   — o bug histórico das fórmulas posicionais da planilha (`D8 = SUM(Fevereiro!EO7, …)`) morre aqui.
3. **Uma digitação só.** O pedido nasce neste sistema. O contratos é **lido** por aqui (nunca escrito).
4. **Aberto com auditoria.** Sem sigilo entre nutricionistas; toda ação registrada (quem, quando, o quê, por quê).
5. **Fluido.** Poucos cliques, semana como contexto global, funciona em tablet na cozinha.

## 2. Calendário e ciclo da semana

- **Semana = data de início** (geralmente segunda; pode ser terça por feriado/recesso).
  O rótulo "Semana 27/10" deriva da data de início — o admin desloca a data, o rótulo segue.
- Semestre 1 = fev–jul · Semestre 2 = ago–dez (como na planilha). Janeiro existe só para despachos.
- **Pipeline padrão (todas as datas default e editáveis):**

| Etapa | Quando | Default |
|---|---|---|
| Lançamento (nutris) | qui/sex de W−2 | abre segunda de W−2 |
| Fechamento + envio (admin) | sexta de W−2, 17h | `startDate − 10d` |
| Despacho CD (2 vans, 2 rotas) | qui/sex de W−1 | `startDate − 4d` e `−3d` |
| Entrega fornecedores (perecíveis) | início de W | `startDate` (deslocável) |
| Consumo na escola | semana W | `startDate .. +4d` |

Exemplo real (out/2026): pedido da "Semana 27/10" fechado em sex 16/10; vans saem 22–23/10;
entrega terça 27/10 (deslocada pelo recesso).

- **Semana extra não existe**: calendário contínuo — todas as segundas do ano geram semana.
  O "EXTRA" da planilha era a 5ª semana do mês; o sistema cobre sozinho.
- **Virada de ano é ato deliberado**: botão "Preparar próximo ano" (gera calendário fev–dez).
  Nada roda sozinho em 1º de janeiro; executar em janeiro, fora de pico.

## 3. Estados da semana e regra de edição

| Estado | Pode editar o quê |
|---|---|
| **ABERTA** | qualquer nutri edita tudo, quantidades ilimitadas (acima do saldo: célula vermelha + aviso, deixa lançar) |
| **FECHADA** | admin reabre em 2 cliques (motivo obrigatório) → volta a ABERTA; reserva de estoque devolvida |
| **ENVIADA** (pedido já foi ao fornecedor) | reabrir até o despacho físico; re-edita e o fornecedor afetado recebe **REV n** do pedido |
| **Despacho físico confirmado** (guia por escola) | **só acréscimo**: guia suplementar separada com motivo, nunca toca no que já saiu |

- Toda reabertura e todo suplemento exigem motivo → auditoria.
- Fechamento reserva o estoque **na hora** (nunca "quando o caminhão sair").

## 4. Saldos — modelo anti-saldo-fantasma

**Estocáveis (saem do CD):** 4 camadas por **evento** (nunca convergência natural):

| Camada | Como muda |
|---|---|
| Físico | + inventário/entrada/devolução · − perda/baixa/despacho confirmado |
| Comprometido | + RESERVA no fechamento da semana · − RESERVA_RELEASE na confirmação do despacho |
| A despachar | = comprometido (painel "o que o CD deve essa semana") |
| **Disponível** | = físico − comprometido — **o único que a nutri vê ao lançar** |

Nenhuma semana consegue pedir o mesmo arroz duas vezes: a dedução nasce no fechamento.
Entrada não sinalizada (recebimento no contratos) não existe para o sistema.

**Fechamento com checagem (v0.2):** o `close` exige confirmação quando há avisos —
déficits (estocável × disponível CD; fornecedor-direto × soma dos saldos empenhados),
itens sem licitação ativa e escolas sem lançamento. A 1ª chamada devolve a lista;
o admin confirma com os olhos abertos. Semana fechada/enviada fica em conferência
**somente leitura** (não precisa reabrir para ver o que foi lançado).

**Perecíveis (entregues pelo fornecedor na escola):** teto = **saldo empenhado do contrato**
(unidades e R$, lidos dos empenhos ativos — o licitado é só o teto total, não libera pedir).
A trava dura fica na distribuição: cota nunca passa do saldo empenhado daquele fornecedor.
O lançamento pode passar (vermelho + aviso) — o encaixe não.

## 5. Motor de distribuição (perecíveis)

1. Semana fecha → tela mostra produto a produto os fornecedores licitados.
2. Cota sugerida = `min(capacidade default do fornecedor, saldo empenhado)` — trava dura dupla,
   em **unidades** (`saldo_quantidade`) e em **R$** (`saldo_disponivel`), como o próprio contratos
   valida ao registrar pedido. Saldo zerado mostra o motivo: "aguardando empenho"
   (ainda há licitado) vs "contrato esgotado".
2a. **Tela v0.2**: só perecíveis/fornecedores; cada fornecedor exibe **disponível (empenhado)**
   e **teto licitado**; cotas com slider + número; filtro "só itens com 2+ fornecedores"
   (default ligado — fornecedor único vai inteiro, em seção recolhida); encaixe manual
   oculto por padrão (Collapsible).
3. Encaixe por **escola inteira** (nunca quebra a escola em 2 fornecedores), **equilibrado + rodízio**:
   a escola que saiu com o fornecedor A na última semana sai com B agora (histórico real de encaixes).
4. Prévia lado a lado; o admin troca 1 ou 2 de lado na mão; confirma.
5. Saídas: **pedido por fornecedor** (A4, com REV quando re-editado) + **guia de despacho por escola**.
   Se nenhuma cota comportar a escola inteira, ela entra mesmo assim com aviso "cota excedida" —
   a escola nunca fica sem.

Estocáveis não passam por fornecedor: todos saem do CD direto para a guia de despacho.

## 6. Atores e permissões

| Papel | Faz |
|---|---|
| **Admin** (gestor) | fecha semana, define cotas, distribui, reabre (motivo), suplementa (motivo), inventário, cadastros, calendário, prepara ano |
| **Nutricionista** (4) | lança em **qualquer escola**; atribuição é organizacional ("minhas escolas" aparecem primeiro — sem frieza, sem trava) |
| **Estocista/CD** | confirma despacho físico na guia; entrada de estoque |
| **Contratos** (sistema) | é **lido**: saldos empenhados (unid. e R$) e recebimentos → entrada de estoque |

## 7. Mapa de telas (v0.2)

Painel (**calendário interativo**: mês com semanas clicáveis → sheet com envios por escola,
quem entrega, progresso e ações) · Lançamento (**multi-escola até 6** + conferência
somente leitura pós-fechamento) · Distribuição · Impressos
(pedidos por fornecedor + guias de despacho) · Estoque CD (busca + só pendências) ·
Relatórios (por escola/período — comparativo ou detalhe) · Cadastros
(escolas, produtos, fornecedores, usuários, calendário) · Auditoria.

Shell persistente: sidebar + topbar não recarregam; seletor **global de semana** no topo —
trocou a semana, todas as telas seguem. Transições 150ms; toasts 2s; skeletons (nunca spinners).
Presença: avatares de quem está online (badge informativo, não trava — até 5 pessoas simultâneas;
auto-save por item evita conflito de edição).

## 8. Modelo de dados (resumo humano)

- **Year / Week** (pipeline de datas, status, índices)
- **School** (fase, rota A/B, contatos, CC merendeiras, matrículas/refeições; padaria = unidade de produção, sem alunos)
- **Product** (categoria, origem AF/Mercado, estocável×fornecedor-direto, marca aprovada, ordem admin, preços de referência)
- **Supplier + Licitation** (item licitado: nome na licitação, preços 1º/2º sem, **saldo empenhado** — unid. e R$ —, capacidade semanal)
- **WeekEntry** (semana × escola × produto — o lançamento; único por trio)
- **Fit** (encaixe escola→fornecedor da semana; histórico alimenta o rodízio)
- **SupplierOrder + itens** (pedido por fornecedor, versões REV)
- **DispatchGuide + itens** (guia do CD; `isSupplement` = lançamento extra; confirmação baixa o físico)
- **StockMovement** (INVENTARIO · ENTRADA · PERDA · BAIXA · DEVOLUCAO · RESERVA · RESERVA_RELEASE · DESPACHO)
- **Assignment** (nutri × escola, organizacional)
- **AuditLog** (append-only, motivo obrigatório em REABRIR/SUPLEMENTO)

## 9. Interação com o sistema de contratos

- **Mesmo Supabase**, schemas separados: `controle` (este sistema) e o existente do contratos.
- O controle acessa o contratos por role **SELECT apenas** — tecnicamente incapaz de escrever lá.
- v0.1 standalone: a tabela `Licitation` é o espelho local (seed com os dados reais da licitação
  atual); o admin ajusta em Cadastros › Fornecedores.
- **Semáforo** (futuro): compara pedido do controle × compra registrada no contratos.
  Verde = em dia; amarelo = operador ainda não registrou lá (aviso, não trava).
- **Semântica confirmada no código do contratos** (fonte: `api/orders` + schema):
  - `empenhos.saldo_quantidade` = unidades restantes; `empenhos.saldo_disponivel` = R$ restantes.
  - Ambos **baixam quando o pedido é criado** no contratos (transação com trava de linha
    `FOR UPDATE` — nunca fica negativo); cancelar/editar devolve o saldo. NF não mexe no saldo.
  - Espelho agrega por produto através dos empenhos ativos (`deleted_at` nulo), filtrando
    soft-delete. `quantidade_recebida` (não a pedida) é o gatilho de entrada no estoque CD.
- **Ponte recebimento → entrada de estoque**: operador sinaliza uma vez no contratos;
  o controle enxerga na hora. Fase 2 (empurrar pedidos do controle para o contratos) mata
  a digitação semanal de lá.

## 10. Lançamento contínuo (digitação)

- **Multi-escola (v0.2):** até 6 escolas selecionadas em chips (busca + "minhas escolas");
  preferência salva por usuário (localStorage, por dispositivo); grade escolas × produtos
  com TOTAL e saldo por linha.
- Enter/seta-baixo = próximo produto; seta-cima volta; **←→ troca de escola** na mesma linha;
  salva sozinho ao sair do campo (auto-save por item, atômico).
- Acima do saldo: célula vermelha + toast "N itens acima do saldo — Ver". Deixa lançar;
  o déficit aparece no fechamento como "a cobrir com entrada futura".
- Saldo visível ao lado de cada produto: estocável = disponível do CD; perecível = saldo empenhado.
- Preço de referência com fácil acesso; valor estimado é **opcional** nos relatórios.
- Ordem das linhas: agrupamento por categoria + alfabética no lançamento;
  nos impressos, ordem definida pelo admin (setinhas ↑↓ no cadastro).

## 11. Impressos

- **Pedido por fornecedor** (A4, cabe em folha sem apertar; escolas em colunas; REV quando re-editado;
  imprimir 1 ou todos).
- **Guia de despacho** 2 vias na mesma página com linha de corte: 1ª via escola, 2ª via conferente
  (checkbox OK por item). Imprimir 1 escola, rota inteira ou lote completo.
- Marca aprovada e código do item impressos na guia.
- Rodapé institucional: "Prefeitura de Lucas do Rio Verde · Alimentação Escolar"
  (termo "merenda" aposentado — ver glossário).

## 12. Relatórios

Mensal / semestral / anual / por escola (quebra por semana + totais). Por junção de dados.
Export XLSX + impressão A4. Sem comparativo pedido × recebido (entra com a ponte do contratos).
Semestre: fev–jul / ago–dez.

## 13. Longevidade (rodar por anos no free tier)

- ~27 unidades × ~45 semanas × ~100 itens/semana ≈ **120 mil linhas/ano** — dezenas de MB.
- Consultas do dia a dia sempre escopadas por ano (índice composto); relatório anual em stream.
- **Snapshot anual** no fechar do ano (XLSX no Storage) — história sem varrer o banco.
- Sem cron pesado; realtime só em tela ativa; auditoria append-only compacta.

## 14. Identidade visual

- Nome: **LRV Alimenta**. Wordmark tipográfico (sem clipart — envelhece bem).
- Paleta A: verde LRV `#177245` sobre off-white quente `#FAFAF7`; âmbar `#D97706` pendências;
  vermelho `#DC2626` apenas para "acima do saldo". Dark mode desde v0.1 (toggle, preferência por usuário).
- Inter (uma família), dígitos tabulares (`tnum`) — colunas alinham na conferência.
- PWA: instala no tablet como app.

## 15. Roadmap (o que NÃO está na v0.1)

- E-mails automáticos aos fornecedores (o gestor vai desenhar o despacho por e-mail; contatos
  e CC merendeiras já cadastrados para isso)
- Perdas/devoluções na interface (movimentos já modelados — ligar quando pedido)
- Ponte de escrita para o contratos (empurrar pedidos) e semáforo completo
- Previsão de compras (precisa dos dados de matrícula por período)
- Personalização fina dos impressos (logo, campos) e drag-and-drop na ordem de produtos
- Rotas das vans com mapa (hoje: campo A/B agrupa as guias por motorista)

## 16. Glossário

| Antigo | Agora |
|---|---|
| Merenda | **Alimentação Escolar** |
| Planilha do fornecedor | **Pedido por fornecedor** (A4, gerado) |
| EXTRA (5ª semana) | calendário contínuo — toda segunda é semana |
| Checagem dupla cega | grade de conferência + relatório por produto |
| Estoque virtual | **comprometido** (reserva por evento, nunca fantasma) |
