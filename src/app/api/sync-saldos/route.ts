import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { fmtBR, semesterOf } from "@/lib/calendar";

// /api/sync-saldos — sincroniza o espelho local (Licitation) com os saldos
// REAIS do sistema de contratos (mesmo Supabase, schemas separados — o papel
// do controle só tem SELECT lá, tecnicamente incapaz de escrever).
//
// POR QUÊ (v0.20): até aqui TODO saldo de fornecedor era número demo do seed
// (o gerador saldoDemo do seed.ts — a planilha nunca trouxe os saldos reais,
// vieram null). Este endpoint é a ponte: lê os empenhos ativos do contratos e
// atualiza balance (saldo_quantidade), balanceMoney (saldo_disponivel, R$) e
// balanceTotal (quantidade_licitada) de cada item licitado.
//
// Semântica (confirmada no código do contratos — api/saldos + schema, e
// reconfirmada pelo gestor em 2026-10-23 com o SQL de conferência):
//   · saldo em UNIDADE = empenhos.saldo_quantidade (saldo_qtd) → balance
//   · saldo em R$       = empenhos.saldo_disponivel (saldo_rs)  → balanceMoney
//   · empenhos.saldo_* somem quando um pedido é criado LÁ, e voltam se
//     cancelar/editar — o contratos continua sendo a fonte da verdade.
//   · empenho ativo = deleted_at nulo E contrato não deletado.
//   · "fornecedor" no contratos = contrato (Contract.name é o nome do
//     fornecedor/razão social da chamada pública).
//
// Emparelhamento (contratos → controle):
//   · fornecedor: nome do contrato == nome do Supplier (maiúsculas/acentos
//     ignorados; v0.20.1: razão social também casa por CONTÉM — "Frutas
//     Takahashi" ⊂ "FRUTAS TAKAHASHI LTDA", o nome mais específico ganha).
//     Não achou → cria o Supplier (é uma entidade real) com o nº do contrato.
//   · produto: nome do produto == Product.name OU == algum licitName da
//     licitação (o DE_PARA — produtos do contratos costumam vir com o nome
//     cru da licitação, tudo maiúsculo e sem acento).
//   · NUNCA mexe em: active, capacity, price2, licitName (ajuste fino local).
//
// v0.21 — O CATÁLOGO VEM DO CONTRATOS (pedido do gestor 2026-10-26):
//   produto do contratos sem equivalente aqui NÃO fica de fora — NASCE
//   sozinho, com o nome EXATO da licitação (é ele que casa), a unidade e o
//   preço de lá, na categoria de chegada "IMPORTADOS DO CONTRATOS" (aparece
//   no fim da grade; o gestor organiza depois). Criar produto à mão ficou
//   para caso estritamente especial.
//   E o nome do produto fica LIVRE: todo item que nasce da sincronização
//   guarda o nome cru no licitName (o DE_PARA que já existia) — renomear o
//   produto pelo lápis para ficar bonito NÃO quebra o casamento, a próxima
//   sincronização continua encontrando pelo licitName.
//
// v0.21 — norm() também ignora pontuação: o nome da licitação vem com
//   vírgula, hífen e parêntese onde o catálogo antigo não tinha
//   ("ERVILHA VERDE, CONGELADA" == "Ervilha verde congelada"). Verificado
//   contra o catálogo inteiro do seed: nenhuma colisão nova.
//
// v0.22 — duas correções da PRIMEIRA corrida grande com criação automática
//   (produção 2026-10-26: 78 itens criados, 4 fornecedores novos):
//   1. RELATÓRIO "AQUI, SEM EMPENHO ATIVO": a lista era montada com a chave
//      de AGREGAÇÃO (placeholder "+<razão social>") para os pares cujo
//      fornecedor NASCEU na transação — mas o item gravado leva o id REAL
//      do fornecedor novo. Todo item recém-nascido de fornecedor novo
//      também aparecia como "sem empenho ativo" (32 falsos entre os 40
//      listados, parecendo produto duplicado). Os DADOS sempre estiveram
//      certos — o defeito era só da lista. Agora a chave usa o id real.
//   2. SEGURO DO NOME LIVRE para itens ANTIGOS: item que já existia e casa
//      pelo NOME do produto nunca ganhava o nome cru no licitName (só o
//      item que nasce da sincronização ganhava) — renomear um desses
//      produtos desligava o casamento e nascia um gêmeo na corrida
//      seguinte. Agora o casamento por nome também GRAVA o nome cru quando
//      o campo do item está vazio (nunca sobrescreve preenchimento manual).
//
// v0.23 — O FLUXO DO "IOGURTE" (dúvida do gestor na organização pós-sync:
//   produto antigo da planilha e importado do contratos são DOIS produtos,
//   ex. "Iogurte Natural (850g)" × "IOGURTE NATURAL INTEGRAL"). O caminho
//   recomendado é: lixeira no antigo (desativa — o nome dele fica LIVRE,
//   /api/products v0.23) e renomear o importado com o nome bonito. Para
//   sustentar isso com o espelho íntegro:
//   1. CASAMENTO SÓ COM PRODUTOS ATIVOS: produto inativo saiu da grade —
//      nem o nome dele nem o licitName dos itens dele casam com o contratos
//      (o saldo atualizado nele seria invisível). Item do contratos que só
//      bateria em produto inativo NASCE como produto novo ativo (visível e
//      pedível) — mesma filosofia da v0.21, nada de atualização invisível.
//   2. "AQUI, MAS SEM EMPENHO ATIVO" só lista itens de produto ATIVO —
//      item de produto desativado é página virada, não é alerta (o saldo
//      dele congela como está).
//
// v0.6.8 — ESTOCÁVEL (CD) CASA, MAS NÃO RECEBE SALDO (correção da regra,
//   pedido do gestor 2026-12-02): o item de contrato que aqui é estocável
//   PRECISA do vínculo — é por ele que a entrega sinalizada pelo operário LÁ
//   (pedido recebido) casa com o produto do CD, e é o nome cru no DE_PARA que
//   segura o casamento quando o gestor renomeia. O que o CD não faz é
//   enxergar o saldo do contrato: balance/balanceMoney ficam ZERO nele e o
//   estoque é físico (ENTRADA pela ponte do recebimento, saída pelo despacho).
//   Perecível segue como sempre: saldo = contratos. O gatilho é UM só — a
//   marca "CD/estocável" do produto (isStockable).
// v0.6.8 — ITEM TIRADO DO CATÁLOGO NÃO NASCE DE NOVO: excluir/inativar um
//   produto importado grava os nomes crus dele em Setting contratoIgnorados;
//   a fase 1 pula a linha do contratos SÓ quando ela não casa com nenhum
//   produto ativo (casaria → nasceria). Reverter na aba Vínculos.
//   Entrada que volta a casar com um ativo sai da lista sozinha.
//
// v0.6.10 — O CICLO DO CONTRATO (pedido do gestor 2026-12-02):
//   1. PREÇO NO SEMESTRE CERTO: o preço do contrato era gravado sempre no
//      price (1º semestre) — em dezembro o 2º semestre ficava sem referência
//      e o 1º mostrava o preço de um contrato que nem existia em fevereiro.
//      Agora a coluna é a do semestre de hoje (calendar.semesterOf: fev–jul =
//      1º, ago–jan = 2º). Na primeira corrida depois do patch, o preço que a
//      sync antiga pôs na coluna errada (item/produto importado NASCIDO neste
//      semestre, com a coluna do outro semestre vazia) MUDA de coluna — uma vez.
//   2. CONTRATO VENCIDO NÃO É SALDO: o contratos recusa pedido em contrato
//      vencido (endDate < agora) — esse saldo ninguém consegue pedir e deixou
//      de entrar na soma (ia para o relatório "contratos vencidos"). Contrato
//      prorrogado lá volta a valer aqui sozinho na corrida seguinte.
//   3. ITEM QUE O CONTRATOS TIROU SAI DA GRADE: item licitado ATIVO cujo par
//      (produto × fornecedor) não veio do contratos é DESATIVADO quando (a)
//      ele nasceu da sync (tem licitName — contrato vencido/excluído lá, ou
//      o fornecedor saiu do item) ou (b) é item de planilha antiga (sem
//      licitName) de um produto que HOJE existe no contratos com outros
//      fornecedores — o caso da "Carne de Ovino" que aparecia com a Primavera
//      (planilha) e o Jeison (contratos): só o Jeison vende o item. NADA é
//      apagado: quando o par volta (nova licitação, mesmo fornecedor), o item
//      REATIVA com a capacidade e o histórico dele. Item de planilha de
//      produto que não está no contratos continua como estava, e item
//      desativado À MÃO pelo gestor nunca é reativado pela sync.
//   4. TROCA DE FORNECEDOR NÃO CRIA PRODUTO: produto NOVO só nasce quando o
//      NOME cru do item não casa com nenhum produto ativo (nome ou DE_PARA).
//      Mesmo item, fornecedor novo → nasce só o ITEM LICITADO do par novo,
//      dentro do mesmo produto (é a regra que já valia — agora explicada no
//      relatório). Nome cru diferente → nasce produto, e a aba Vínculos
//      aponta a duplicata provável ("manter este" junta tudo no produto
//      certo).
//   5. Nº DO CONTRATO DO FORNECEDOR vem do contratos a CADA corrida (antes
//      só na criação do fornecedor, e ficava o do primeiro contrato visto):
//      todos os contratos NÃO vencidos daquele fornecedor, por " · "
//      (COOPERLAF: "103/2026 · 111/2026").
// v0.24 — A PONTE DO RECEBIMENTO + A SINCRONIZAÇÃO AUTOMÁTICA (pedido do
//   gestor 2026-10-26: "o estoque tem que receber entrada sinalizada no
//   pedido do contratos… assim que baixasse o saldo lá, o controle também
//   receberia"). A conferência da entrega acontece UMA vez LÁ (princípio
//   "uma digitação só"): order_items.itemStatus RECEBIDO/PARCIAL com
//   quantidade_recebida + NF. Aqui, três coisas novas:
//   1. RECEBIMENTO → ENTRADA: item conferido LÁ de produto ESTOCÁVEL ganha
//      a ENTRADA no estoque CD SOZINHA (tabela Recebimento espelha; delta
//      quantity − enteredQty: >0 ENTRADA da diferença, <0 BAIXA da
//      diferença — conferência corrigida para menos ou desfeita; pedido
//      cancelado lá depois de recebido = baixa do que entrou). Item de
//      perecível = "entrega direta" às escolas, sem movimento (o consumo é
//      digitado no lançamento delas). Idempotente: rodar 2× não duplica.
//   2. EM TRÂNSITO: pedidos PENDENTE/ENTREGUE com item ainda por receber
//      (entrega prevista a partir de 14 dias atrás) aparecem no Estoque CD
//      para o estoquista se programar — o "sinalizado no pedido do
//      contratos" que o gestor pediu.
//   3. AUTOMÁTICA: cron da Vercel (vercel.json, todo dia de madrugada) +
//      auto-sync na ABERTURA do sistema (admin, se a última passou de 2h —
//      GET ?auto=1 chamado pelo main-app). O botão manual continua. LOCK
//      de 5 min (Setting saldoSyncLock): duas chamadas simultâneas (admin +
//      cron) não duplicam nada — a segunda sai com 409 "em andamento".
//      O saldo cair LÁ continua sendo o gatilho de tudo: o que muda é que
//      não depende mais de NINGUÉM clicar.
//
// v0.20.1 — AGREGAÇÃO POR PAR (a correção do P2002):
//   O contratos pode ter o MESMO produto × MESMO fornecedor em 2+ contratos
//   (ex.: fornecedor com contratos 105 e 161). A v0.20 criava 1 registro por
//   linha e o createMany explodia com P2002 na unique (productId, supplierId).
//   Agora as linhas que caem no mesmo par local SOMAM (é o saldo total daquele
//   fornecedor para aquele produto — mesma semântica do lançamento, que soma
//   por produto). O preço do par somado: igual em todas as linhas → ele;
//   divergente → preço efetivo saldo_rs/saldo_qtd (o "preco_efetivo_rs_un"
//   do SQL de conferência); sem saldo → média dos preços licitados.
//
// v0.20.1 — RESÍDUO de sincronização que falhou no meio:
//   A v0.20 criava fornecedores FORA da transação — quando o restante falhava
//   (como o P2002 acima), sobravam fornecedores órfãos (sem licitação, sem
//   pedido), às vezes duplicando um fornecedor legítimo ("FRUTAS TAKAHASHI
//   LTDA" ao lado de "Frutas Takahashi"). Agora: fornecedores novos nascem
//   DENTRO da transação (ou tudo acontece, ou nada), e a limpeza remove os
//   órfãos-duplicata do estado sujo antigo na primeira sincronização.
//
// ROTAS:
//   GET            — última sincronização (Setting saldoSync), p/ o selo da tela
//   GET ?auto=1    — admin: se a última passou de 2h, sincroniza AGORA e
//                    devolve {ran:true} + relatório (o main-app chama 1× por
//                    sessão ao logar — a "abertura atualizada")
//   GET + Bearer CRON_SECRET — o cron da Vercel (vercel.json) dispara a
//                    sincronização diária de madrugada (sem sessão)
//   POST (admin)   — o botão "Sincronizar saldos" (relatório completo)
const NO_STORE = { "Cache-Control": "no-store" };

// normalização p/ comparação: minúsculas, sem acento, sem pontuação
// (vírgula/hífen/parêntese/barra somem — o nome cru da licitação usa, o
// catálogo bonito não), espaços colapsados
// v0.63 — norm() mora em lib/slug (compartilhada com as guardas de
// duplicidade de produto: a noção de "mesmo nome" é UMA no sistema).
import { norm } from "@/lib/slug";
// v0.6.8 — itens do contratos que o gestor tirou de propósito (não nascem de novo)
import { lerIgnorados, salvarIgnorados } from "@/lib/contract-ignorados";

// categoria de chegada dos produtos que nascem da sincronização (v0.21):
// categoria desconhecida vai para o FIM da grade sozinha (catRank 100000) —
// nada de catOrder para configurar; o gestor reorganiza pelo lápis
const IMPORT_CATEGORY = "IMPORTADOS DO CONTRATOS";

// v0.24 — janelas da sincronização automática
const AUTO_STALE_MS = 2 * 60 * 60 * 1000; // auto on-open: última sync > 2h → roda
const LOCK_MS = 5 * 60 * 1000; // lock anti-concorrência (admin + cron juntos)
const LOCK_KEY = "saldoSyncLock";
const TRANSITO_JANELA_MS = 14 * 24 * 60 * 60 * 1000; // em trânsito: entrega prevista ≥ hoje−14d
const SYNC_USER = "sync"; // createdBy dos movimentos automáticos (exibe "Contratos (auto)")

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

// v0.6.10 — nº de contrato "número/ano" em ordem (103/2026 antes de 111/2026,
// e o ano mais velho antes do mais novo); formato desconhecido vai por texto
const ordenarContratos = (lista: string[]): string[] => [...lista].sort((a, b) => {
  const pa = /^(\d+)\D*(\d{4})$/.exec(a.trim());
  const pb = /^(\d+)\D*(\d{4})$/.exec(b.trim());
  if (pa && pb) return Number(pa[2]) - Number(pb[2]) || Number(pa[1]) - Number(pb[1]);
  return a.localeCompare(b, "pt-BR", { numeric: true });
});

// v0.6.10 — itens licitados que a PRÓPRIA sync desativou (o par sumiu do
// contratos). Guardar os ids é o que separa "desativado pela sync" (reativa
// sozinho quando o par volta) de "desativado à mão pelo gestor" (a sync nunca
// mexe). Valor: [{ id, produto, fornecedor, licitName, at }].
const DESATIVADOS_KEY = "licitForaDoContrato";
interface DesativadoPelaSync { id: string; produto: string; fornecedor: string; licitName: string | null; at: string }
function parseDesativados(value: string | null | undefined): DesativadoPelaSync[] {
  if (!value) return [];
  try {
    const v: unknown = JSON.parse(value);
    if (!Array.isArray(v)) return [];
    return v.filter(
      (x): x is DesativadoPelaSync =>
        !!x && typeof x === "object" && typeof (x as DesativadoPelaSync).id === "string",
    );
  } catch {
    return []; // valor corrompido = lista vazia; a próxima gravação regrava
  }
}
async function lerDesativadosPelaSync(): Promise<DesativadoPelaSync[]> {
  const row = await db.setting.findUnique({ where: { key: DESATIVADOS_KEY } });
  return parseDesativados(row?.value);
}
async function salvarDesativadosPelaSync(lista: DesativadoPelaSync[]): Promise<void> {
  await db.setting.upsert({
    where: { key: DESATIVADOS_KEY },
    update: { value: JSON.stringify(lista) },
    create: { key: DESATIVADOS_KEY, value: JSON.stringify(lista) },
  });
}

// ── lock anti-concorrência (v0.24) ───────────────────────────────────────────
// Setting "saldoSyncLock" com {at: epoch_ms}. CAS no value: só toma o lock
// quem gravar o mesmo value que leu (duas corridas simultâneas → 1 vence).
// Expira sozinho em 5 min (processo morreu no meio nunca trava o próximo).
// Valor {at:0} = liberado.
async function tryLock(): Promise<number | null> {
  const now = Date.now();
  const stamp = JSON.stringify({ at: now });
  const cur = await db.setting.findUnique({ where: { key: LOCK_KEY } });
  if (cur) {
    let at = 0;
    try { at = num(JSON.parse(cur.value)?.at); } catch { /* valor velho/inválido */ }
    if (now - at < LOCK_MS) return null; // alguém está sincronizando
    const r = await db.setting.updateMany({
      where: { key: LOCK_KEY, value: cur.value }, // CAS: só se NINGUÉM tomou
      data: { value: stamp },
    });
    return r.count === 1 ? now : null;
  }
  try {
    await db.setting.create({ data: { key: LOCK_KEY, value: stamp } });
    return now;
  } catch {
    return null; // criou junto com outro → ele pegou
  }
}

async function unlock(stamp: number) {
  await db.setting.updateMany({
    where: { key: LOCK_KEY, value: JSON.stringify({ at: stamp }) },
    data: { value: JSON.stringify({ at: 0 }) },
  });
}

export async function GET(req: Request) {
  // ── cron da Vercel (v0.24): vercel.json chama todo dia de madrugada com
  // Authorization: Bearer $CRON_SECRET (a Vercel envia sozinha quando a env
  // existe no projeto). Sem CRON_SECRET configurado, nunca roda por aqui —
  // seguro por padrão (ninguém de fora consegue disparar sem o segredo).
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) {
    const r = await runSync(null, "cron");
    if ("busy" in r) return NextResponse.json({ ok: true, busy: true }, { headers: NO_STORE });
    if (r.ok === false) return NextResponse.json({ ok: false, error: r.error }, { status: 422, headers: NO_STORE });
    return NextResponse.json({ ok: true, ...r.summary }, { headers: NO_STORE });
  }

  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const row = await db.setting.findUnique({ where: { key: "saldoSync" } });
  let last: Record<string, unknown> = { at: null };
  if (row) {
    try { last = JSON.parse(row.value); } catch { last = { at: null }; }
  }

  // ── auto-sync na abertura (v0.24): admin + última sync > 2h → roda AGORA.
  // Devolve {ran:true} quando sincronizou (o main-app avisa com 1 toast) ou
  // {ran:false} com o selo atual (nada a fazer — silencioso).
  if (new URL(req.url).searchParams.get("auto") === "1") {
    if (!isGestor(me)) return NextResponse.json({ ...last, ran: false }, { headers: NO_STORE });
    const lastAt = typeof last.at === "string" ? Date.parse(last.at) : NaN;
    const stale = !Number.isFinite(lastAt) || Date.now() - lastAt > AUTO_STALE_MS;
    if (!stale) return NextResponse.json({ ...last, ran: false }, { headers: NO_STORE });
    const r = await runSync(me, "auto");
    if ("busy" in r) return NextResponse.json({ ...last, ran: false }, { headers: NO_STORE });
    if (r.ok === false) return NextResponse.json({ ...last, ran: false }, { headers: NO_STORE });
    return NextResponse.json({ ...r.summary, ran: true }, { headers: NO_STORE });
  }

  return NextResponse.json(last, { headers: NO_STORE });
}

export async function POST() {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  const r = await runSync(me, "manual");
  if ("busy" in r) {
    return NextResponse.json(
      { error: "Uma sincronização já está em andamento (cron ou outra tela) — aguarde alguns segundos e tente de novo." },
      { status: 409 },
    );
  }
  if (r.ok === false) {
    return NextResponse.json({ error: r.error }, { status: 422 });
  }
  return NextResponse.json({ ok: true, ...r.summary }, { headers: NO_STORE });
}

// ── runSync (v0.24): o corpo inteiro da sincronização, compartilhado pelo
// botão manual (me = admin), pela abertura automática (me = admin) e pelo
// cron (me = null → movimentos e auditoria em nome do "contratos")
type SyncActor = { id: string; name: string } | null;
type SyncResult =
  | { ok: true; summary: Record<string, unknown> & { at: string } }
  | { ok: false; error: string }
  | { busy: true };
async function runSync(me: SyncActor, via: "manual" | "auto" | "cron"): Promise<SyncResult> {
  const lock = await tryLock();
  if (lock === null) return { busy: true };
  try {
    return await syncBody(me, via);
  } finally {
    await unlock(lock);
  }
}

// o corpo que era o POST inteiro até a v0.23 (+ as fases novas da v0.24)
async function syncBody(me: SyncActor, via: "manual" | "auto" | "cron"): Promise<Extract<SyncResult, { ok: true } | { ok: false }>> {
  // v0.43 — marco de frescor: item licitado EDITADO depois disto (ajuste
  // fino salvo no meio da corrida) não tem price/licitName regravados pelo
  // sync — só os saldos, que são do contratos (ver update 4 abaixo)
  const syncStartedAt = new Date();
  // 1 consulta agregada só — empenhos ativos agrupados por (produto, contrato),
  // mesmas regras do /api/saldos do contratos (deleted_at nulo nos dois lados)
  interface ContratoRow {
    product_id: string; product_name: string; unit: unknown; unit_price: unknown; quantidade_licitada: unknown;
    contract_id: string; contract_name: string; contract_number: string;
    contract_end: Date | string | null; // v0.6.10 — endDate do contrato (vencido não é saldo)
    saldo_qtd: unknown; saldo_rs: unknown;
  }
  let rows: ContratoRow[];
  try {
    rows = await db.$queryRaw<ContratoRow[]>`
      SELECT p.id AS product_id, p.name AS product_name, p.unit, p.unit_price, p.quantidade_licitada,
             c.id AS contract_id, c.name AS contract_name, c.contract_number, c.end_date AS contract_end,
             COALESCE(SUM(e.saldo_quantidade), 0) AS saldo_qtd,
             COALESCE(SUM(e.saldo_disponivel), 0) AS saldo_rs
      FROM public.empenhos e
      JOIN public.products p ON p.id = e.product_id
      JOIN public.contracts c ON c.id = e.contract_id
      WHERE e.deleted_at IS NULL AND c.deleted_at IS NULL
      GROUP BY p.id, p.name, p.unit, p.unit_price, p.quantidade_licitada, c.id, c.name, c.contract_number, c.end_date
    `;
  } catch {
    return {
      ok: false,
      error: "Tabelas do contratos não encontradas neste banco — verifique o passo 1 do Supabase (mesmo banco do contratos, GRANT SELECT no schema public).",
    };
  }

  const [products, suppliers, licits, orderSuppliers] = await Promise.all([
    // v0.23 — só ATIVOS: produto inativo saiu da grade, não casa com o
    // contratos (o saldo nele seria invisível; o item de lá que só bateria
    // nele nasce como produto novo, visível e pedível)
    // v0.6.7/6.8 — isStockable entra no casamento: CD casa NORMALMENTE com o
    // contratos (o vínculo é o que faz a sinalização de entrega do operário
    // LÁ casar aqui e o que segura o nome cru no DE_PARA quando o gestor
    // renomeia), mas o SALDO do contrato NÃO é gravado nele — CD conta
    // entrada/saída física própria (regra do gestor). Ver "ehCd" no plano.
    db.product.findMany({ where: { active: true }, select: { id: true, name: true, isStockable: true } }),
    db.supplier.findMany({ select: { id: true, name: true, isAF: true, contractNumber: true } }),
    db.licitation.findMany({ select: { id: true, productId: true, supplierId: true, licitName: true, active: true } }),
    db.supplierOrder.findMany({ select: { supplierId: true }, distinct: ["supplierId"] }),
  ]);

  // ── limpeza (lógica) do resíduo da v0.20 ───────────────────────────────────
  // Órfão = fornecedor SEM licitação e SEM pedido. Só é REMOVIDO se for
  // duplicata de outro fornecedor COM vínculo (mesmo nome normalizado, ou um
  // contém o outro — "FRUTAS TAKAHASHI LTDA" órfão ao lado de "Frutas
  // Takahashi" com licitações). Órfãos sem duplicata (ex.: "NABELLA ... LTDA"
  // recém-criado numa tentativa que falhou) FICAM — a sincronização vai
  // casar com eles por nome exato e usá-los.
  const linkedSupplierIds = new Set<string>([
    ...licits.map((l) => l.supplierId),
    ...orderSuppliers.map((o) => o.supplierId),
  ]);
  const linked = suppliers.filter((s) => linkedSupplierIds.has(s.id));
  const orphanDupes = suppliers.filter((s) => {
    if (linkedSupplierIds.has(s.id)) return false;
    const n = norm(s.name);
    return linked.some((t) => {
      const tn = norm(t.name);
      const menor = Math.min(n.length, tn.length);
      if (menor < 4) return false; // nomes muito curtos não provam duplicata
      return n === tn || n.includes(tn) || tn.includes(n);
    });
  });
  const orphanDupeIds = orphanDupes.map((s) => s.id);

  // fornecedores válidos para o matching = todos, MENOS os órfãos-duplicata
  // (a remoção física acontece dentro da transação; se ela falhar, a próxima
  // sincronização remove de novo — idempotente)
  const matchableSuppliers = suppliers.filter((s) => !orphanDupeIds.includes(s.id));

  // ── dicionários de matching ────────────────────────────────────────────────
  // DE_PARA: nome de licitação normalizado → produto local
  // (determinístico: em empate, ordem alfabética do id do produto)
  // v0.23 — só itens de produto ATIVO entram no DE_PARA: item de produto
  // inativo não casa (o saldo atualizado seria invisível — deixa nascer o
  // produto novo, que é visível e pedível)
  const activeProductIds = new Set(products.map((p) => p.id));
  // v0.6.8 — CD VOLTA a casar com o contratos (a v0.6.7 o tirava do matching
  // e isso quebrou a ponte do recebimento: sem DE_PARA, a entrega sinalizada
  // LÁ parava de casar depois de um rename). O que separa CD de perecível
  // agora é só o SALDO: CD nunca recebe o saldo do contrato (no plano por par).
  const stockableById = new Set(products.filter((p) => p.isStockable).map((p) => p.id));
  const byLicitName = new Map<string, string>();
  for (const l of [...licits].sort((a, b) => a.productId.localeCompare(b.productId))) {
    if (!activeProductIds.has(l.productId)) continue;
    if (l.licitName) {
      const k = norm(l.licitName);
      if (k && !byLicitName.has(k)) byLicitName.set(k, l.productId);
    }
  }
  // produto por nome normalizado — determinístico (menor nome primeiro: dois
  // produtos locais nunca dividem norm no seed, mas se um dia dividirem, o
  // menor nome vence de forma estável)
  const productByName = new Map<string, string>();
  for (const p of [...products].sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.id.localeCompare(b.id))) {
    const k = norm(p.name);
    if (k && !productByName.has(k)) productByName.set(k, p.id);
  }

  // produto do contratos sem equivalente local → vira "novo:<norm>" (v0.21:
  // nasce como produto de verdade dentro da transação). O placeholder é a
  // chave de agregação; o id real entra no lugar antes de gravar.
  const isPlaceholder = (pid: string) => pid.startsWith("novo:");
  const matchProduct = (name: string): string => {
    const k = norm(name);
    return productByName.get(k) ?? byLicitName.get(k) ?? `novo:${k}`;
  };

  // fornecedor: nome exato OU o nome local mais longo CONTIDO na razão social
  // do contrato (mais específico ganha; em empate de tamanho, ordem alfabética
  // — determinístico). "Frutas Takahashi" ⊂ "FRUTAS TAKAHASHI LTDA" ✓;
  // "COOPERLAF" ⊂ "COOPERATIVA LUVERDENSE ... COOPERLAF" ✓.
  const supplierByName = new Map(matchableSuppliers.map((s) => [norm(s.name), s.id]));
  const supplierByContains = [...matchableSuppliers]
    .map((s) => ({ id: s.id, n: norm(s.name) }))
    .sort((a, b) => b.n.length - a.n.length || a.n.localeCompare(b.n));
  const matchSupplier = (name: string): string | null => {
    const k = norm(name);
    const exact = supplierByName.get(k);
    if (exact) return exact;
    for (const s of supplierByContains) {
      if (s.n.length >= 5 && k.includes(s.n)) return s.id;
    }
    return null;
  };
  const supplierById = new Map(matchableSuppliers.map((s) => [s.id, s] as const));

  // ── AGREGAÇÃO por par local (productId × fornecedor) ──────────────────────
  // 2+ linhas do contratos no mesmo par (mesmo produto × mesmo fornecedor em
  // contratos diferentes; ou dois itens do contratos casando no mesmo produto
  // via DE_PARA) → SOMA. Era a causa do P2002 da v0.20 (createMany com chave
  // duplicada) e do saldo sobrescrito (2º update ganhava do 1º).
  interface Agg {
    productId: string; // id real OU placeholder "novo:<norm>" (v0.21)
    supplierId: string | null; // null → criar o fornecedor na transação
    supplierName: string;
    contractNumber: string | null;
    rows: number; // quantas linhas do contratos caíram neste par
    contratos: string[]; // nºs dos contratos (relatório)
    licitName: string | null; // nome cru da licitação deste par (v0.21: grava no item novo)
    saldo: number; saldoRs: number; licitado: number;
    priceEq: number | null; // unit_price quando TODAS as linhas >0 têm o mesmo
    prices: number[]; // todos os unit_price > 0 (média de emergência)
  }
  const agg = new Map<string, Agg>();
  // produtos a criar (v0.21) — 1 por NOME normalizado (2 fornecedores do mesmo
  // item novo = 1 produto, 2 itens licitados)
  interface NewProduct {
    key: string; name: string; unit: string; saldo: number;
    fornecedores: string[]; origin: "AF" | "MERCADO"; price: number;
  }
  const newProducts = new Map<string, NewProduct>();

  // v0.6.8 — item do contratos que o gestor tirou de propósito do catálogo
  // (Setting contratoIgnorados — gravada ao excluir/inativar produto importado):
  // a sync não o recria. Só vale quando o item NÃO casa com nenhum produto
  // ativo (ia nascer de novo); se casa — o gestor reativou, renomeou ou
  // cadastrou à mão com esse nome — o vínculo é legítimo e a lista é ignorada.
  const ignorados = await lerIgnorados();
  const ignoradosNorms = new Set(ignorados.map((i) => i.n));
  let ignoradosPulados = 0;
  // v0.6.10 — CONTRATO VENCIDO NÃO É SALDO. O contratos recusa pedido em
  // contrato com endDate < agora (api/orders): o saldo dele não pode mais ser
  // usado e deixou de entrar na soma (antes entrava — o item seguia na grade
  // com um saldo que ninguém conseguia pedir). Mesma comparação do contratos;
  // contrato prorrogado lá volta a valer aqui sozinho na corrida seguinte.
  // As linhas vencidas só alimentam o relatório.
  const contratoVencido = (r: ContratoRow): boolean => {
    if (!r.contract_end) return false;
    const d = new Date(r.contract_end);
    return Number.isFinite(d.getTime()) && d.getTime() < syncStartedAt.getTime();
  };
  const fmtFim = (d: Date): string =>
    `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
  const contratosVencidos: { numero: string; fornecedor: string; fim: string }[] = [];
  let linhasVencidas = 0;
  // v0.6.10 — nº dos contratos NÃO vencidos de cada fornecedor (vai para o
  // contractNumber do Supplier a cada corrida e para o relatório)
  const numerosPorFornecedor = new Map<string, Set<string>>();
  for (const r of rows) {
    if (contratoVencido(r)) {
      linhasVencidas++;
      if (r.contract_number && !contratosVencidos.some((c) => c.numero === r.contract_number)) {
        contratosVencidos.push({
          numero: r.contract_number, fornecedor: r.contract_name,
          fim: fmtFim(new Date(r.contract_end as Date | string)),
        });
      }
      continue;
    }
    const pid = matchProduct(r.product_name);
    if (isPlaceholder(pid) && ignoradosNorms.has(norm(r.product_name))) { ignoradosPulados++; continue; }
    const sid = matchSupplier(r.contract_name);
    if (r.contract_number) {
      const fk = sid ?? `+${norm(r.contract_name)}`;
      const conjunto = numerosPorFornecedor.get(fk) ?? new Set<string>();
      conjunto.add(r.contract_number);
      numerosPorFornecedor.set(fk, conjunto);
    }
    const key = `${pid}|${sid ?? `+${norm(r.contract_name)}`}`;
    let a = agg.get(key);
    if (!a) {
      a = {
        productId: pid, supplierId: sid, supplierName: r.contract_name,
        contractNumber: r.contract_number ?? null,
        rows: 0, contratos: [], licitName: r.product_name,
        saldo: 0, saldoRs: 0, licitado: 0,
        priceEq: null, prices: [],
      };
      agg.set(key, a);
    }
    a.rows++;
    if (r.contract_number && !a.contratos.includes(r.contract_number)) a.contratos.push(r.contract_number);
    // nome cru determinístico do par (2 produtos do contratos com o mesmo
    // norm no mesmo par: vale o menor nome, estável entre rodadas)
    if (r.product_name < a.licitName!) a.licitName = r.product_name;
    a.saldo += num(r.saldo_qtd);
    a.saldoRs += num(r.saldo_rs);
    a.licitado += num(r.quantidade_licitada);
    const up = num(r.unit_price);
    if (up > 0) {
      a.prices.push(up);
      a.priceEq = a.priceEq === null ? up : a.priceEq === up ? a.priceEq : -1;
    }
    if (isPlaceholder(pid)) {
      const k = pid;
      let np = newProducts.get(k);
      if (!np) {
        np = {
          key: k, name: r.product_name,
          unit: String(r.unit ?? "").trim() || "un",
          saldo: 0, fornecedores: [], origin: "MERCADO", price: 0,
        };
        newProducts.set(k, np);
      }
      // nome de exibição do produto novo = menor nome cru do grupo (estável)
      if (r.product_name < np.name) np.name = r.product_name;
      np.unit = String(r.unit ?? "").trim() || np.unit;
      // origem: fornecedor local casado que é AF → produto AF (novo
      // fornecedor nasce MERCADO; o gestor ajusta depois se precisar)
      if (sid && supplierById.get(sid)?.isAF) np.origin = "AF";
    }
  }
  // entrada da lista que JÁ casa com um produto ativo não bloqueia nada → sai
  // da lista (a aba Vínculos mostra só o que está mesmo impedido de voltar;
  // excluir/inativar aquele produto grava o nome de novo)
  if (ignorados.length > 0) {
    const vivos = ignorados.filter((i) => isPlaceholder(matchProduct(i.nome)));
    if (vivos.length !== ignorados.length) await salvarIgnorados(vivos);
  }

  // preço final do par: único → ele; divergente → efetivo (saldo_rs/saldo_qtd,
  // o "preco_efetivo_rs_un" do SQL de conferência); sem saldo → média
  const priceOf = (a: Agg): number => {
    if (a.priceEq !== null && a.priceEq > 0) return a.priceEq;
    if (a.saldo > 0 && a.saldoRs > 0) return a.saldoRs / a.saldo;
    if (a.prices.length > 0) return a.prices.reduce((x, y) => x + y, 0) / a.prices.length;
    return 0;
  };

  const plans = [...agg.values()];
  const productById = new Map(products.map((p) => [p.id, p.name] as const));

  // relatório dos produtos novos: saldo total + fornecedores (nome LOCAL,
  // que é o que o gestor reconhece) + preço de referência (do par maior)
  for (const np of newProducts.values()) {
    const mine = plans
      .filter((p) => p.productId === np.key)
      .sort((a, b) => b.saldo - a.saldo || a.supplierName.localeCompare(b.supplierName, "pt-BR"));
    np.saldo = mine.reduce((s, p) => s + p.saldo, 0);
    np.fornecedores = [...new Set(mine.map((p) => {
      const local = p.supplierId ? supplierById.get(p.supplierId)?.name : undefined;
      return local ?? p.supplierName;
    }))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    np.price = mine.length ? priceOf(mine[0]) : 0;
  }

  // ── decidir update × create (a unique (productId, supplierId) é GLOBAL —
  // o mapa cobre TODAS as licitações, ativas ou não) ─────────────────────────
  const existing = new Map(licits.map((l) => [`${l.productId}|${l.supplierId}`, l.id]));
  const toUpdate: { id: string; saldo: number; saldoRs: number; licitado: number; price: number; licitName: string | null; ativo?: boolean; zerarOutroSemestre?: boolean }[] = [];
  const toCreate: (Agg & { price: number })[] = [];
  // v0.22 — backfill do licitName: item antigo que casou pelo nome do
  // produto e está com o campo vazio ganha o nome cru AQUI (é o seguro do
  // nome livre; nunca sobrescreve licitName que já existe)
  const toLicitName: { id: string; licitName: string }[] = [];
  const changedRows: { product: string; fornecedor: string; de: number; para: number }[] = [];

  const current = await db.licitation.findMany({
    where: { id: { in: [...existing.values()] } },
  });
  const currentById = new Map(current.map((c) => [c.id, c] as const));

  // v0.6.8 — CD: o vínculo com o contratos EXISTE (a sinalização de entrega
  // do operário LÁ casa aqui pelo DE_PARA; o pedido extra de CD usa o item do
  // fornecedor), mas o SALDO do contrato nunca é gravado nele — fica ZERO.
  // O estoque de CD é físico: a ENTRADA nasce da sinalização de entrega
  // (ponte do recebimento, fase 2 desta corrida) e a saída, do despacho.
  // Antes, um CD com vínculo carregava o saldo do contrato (Sal pct com 100
  // de "saldo" que não era estoque) — a confusão que o gestor relatou.
  // Perecível segue como sempre: saldo = contratos.
  // id real dos produtos novos (preenchido na transação) + nome por id (p/
  // relatório de mudanças e pares somados — o produto novo não está no
  // productById original)
  const realIdByPlaceholder = new Map<string, string>();
  const nameByRealId = new Map<string, string>();
  // id real dos FORNECEDORES novos (v0.22) — preenchido na transação e usado
  // DEPOIS dela para montar as chaves reais dos pares no relatório "sem
  // empenho ativo" (a chave de agregação "+<razão social>" era o bug da
  // primeira corrida: o item gravado leva o id real, o par nunca batia e o
  // item recém-nascido era listado como se não tivesse vindo do contratos)
  const realSupplierIdByNorm = new Map<string, string>();
  const labelOf = (pid: string) =>
    (isPlaceholder(pid) ? newProducts.get(pid)?.name : productById.get(pid))
    ?? nameByRealId.get(pid) ?? "?";

  const ehCd = (pid: string) => !isPlaceholder(pid) && stockableById.has(pid);
  // v0.6.10 — PREÇO NO SEMESTRE CERTO: a coluna que a sync grava é a do
  // semestre de HOJE (calendar.semesterOf: fev–jul = 1º, ago–jan = 2º).
  // Antes o preço do contrato ia sempre para price (1º semestre) — em
  // dezembro o 2º semestre ficava sem referência e o 1º mostrava o preço de
  // um contrato que nem existia em fevereiro.
  const semestre = semesterOf(syncStartedAt.getUTCMonth() + 1);
  // item/produto nascido DEPOIS do início do semestre corrente nunca viveu o
  // outro semestre: preço que esteja na coluna do outro é o mesmo do contrato
  // gravado no lugar errado pela sync antiga → muda de coluna (uma vez).
  // (em janeiro o 2º semestre começou em agosto do ano ANTERIOR)
  const anoInicio = semestre === 2 && syncStartedAt.getUTCMonth() === 0
    ? syncStartedAt.getUTCFullYear() - 1
    : syncStartedAt.getUTCFullYear();
  const inicioSemestre = Date.UTC(anoInicio, semestre === 2 ? 7 : 1, 1);
  const nasceuNoSemestre = (d: Date): boolean => d.getTime() >= inicioSemestre;
  // v0.6.10 — item que a própria sync desativou (o par sumiu do contratos):
  // com o par de volta, o item REATIVA na atualização dele (capacidade e
  // histórico preservados). Item desativado à mão não está na lista e segue
  // inativo, como sempre foi.
  const desativadosPelaSync = new Set((await lerDesativadosPelaSync()).map((x) => x.id));
  const reativados: string[] = [];
  const reativadosIds = new Set<string>();
  for (const p of plans) {
    const cd = ehCd(p.productId);
    if (!p.supplierId) { toCreate.push({ ...p, price: priceOf(p) }); continue; }
    const id = existing.get(`${p.productId}|${p.supplierId}`);
    if (id) {
      const licit = currentById.get(id);
      if (!licit) continue;
      const price = priceOf(p);
      const voltaAtivo = !licit.active && desativadosPelaSync.has(id);
      if (voltaAtivo) {
        reativadosIds.add(id);
        reativados.push(`${labelOf(p.productId)} — ${p.supplierName}`);
      }
      // v0.44 — price/balanceMoney são Decimal(12,2) no banco: Number() na
      // comparação (o JSON e as contas continuam number)
      // v0.6.8 — CD: "saldo igual" = saldo AQUI zerado (o de lá não entra)
      const saldoIgual = cd
        ? Math.abs(licit.balance) < 0.001 && Math.abs(Number(licit.balanceMoney) || 0) < 0.001
        // v0.6.10 — saldo em R$ IGUAL A ZERO contava como "diferente" (o || -1
        // tratava o 0 como ausente): item com saldo zerado entrava em
        // "atualizados" e em "mudanças de saldo 0 → 0" em toda corrida
        : Math.abs(licit.balance - p.saldo) < 0.001
          && Math.abs((licit.balanceMoney == null ? -1 : Number(licit.balanceMoney)) - p.saldoRs) < 0.001;
      // v0.6.10 — o preço conferido é o da coluna do semestre corrente
      const precoAtual = Number(semestre === 2 ? licit.price2 : licit.price) || 0;
      const same =
        saldoIgual &&
        Math.abs((licit.balanceTotal ?? -1) - p.licitado) < 0.001 &&
        (price <= 0 || Math.abs(precoAtual - price) < 0.005);
      // v0.22 — o seguro do nome livre para itens ANTIGOS: casou pelo nome
      // do produto e o campo está vazio → grava o nome cru junto (nunca
      // sobrescreve; item que já tem licitName, manual ou de sync, não é
      // tocado). Saldo igual → backfill puro, fora do contador "atualizados"
      const wantLicitName = !licit.licitName && p.licitName ? p.licitName : null;
      // v0.6.10 — preço do contrato preso na coluna do 1º semestre (sync
      // antiga) em item nascido da sync NESTE semestre com o 2º vazio: muda de
      // coluna (o price vai a zero; o valor vai para o price2 no update abaixo)
      const precoMudarDeColuna = semestre === 2 && !!licit.licitName && nasceuNoSemestre(licit.createdAt)
        && !(Number(licit.price2) > 0) && Number(licit.price) > 0
        && Math.abs(Number(licit.price) - price) < 0.005;
      if (same && !wantLicitName && !voltaAtivo && !precoMudarDeColuna) continue;
      if (!same || voltaAtivo || precoMudarDeColuna) {
        toUpdate.push({
          id, saldo: cd ? 0 : p.saldo, saldoRs: cd ? 0 : p.saldoRs, licitado: p.licitado, price, licitName: wantLicitName,
          ...(voltaAtivo ? { ativo: true } : {}),
          ...(precoMudarDeColuna ? { zerarOutroSemestre: true } : {}),
        });
        // CD não entra no "de → para" do relatório: o que mudou foi preço ou
        // a limpeza do saldo de contrato que estava gravado nele
        if (!cd && changedRows.length < 200) {
          const label = isPlaceholder(p.productId)
            ? (newProducts.get(p.productId)?.name ?? "?")
            : (productById.get(p.productId) ?? "?");
          changedRows.push({
            product: label, fornecedor: p.supplierName,
            de: licit.balance, para: p.saldo,
          });
        }
      } else {
        // aqui same === true e wantLicitName é certamente não-nulo (o
        // continue acima já tratou o caso vazio) — o "!" é só p/ o tsc
        toLicitName.push({ id, licitName: wantLicitName! });
      }
    } else {
      toCreate.push({ ...p, price: priceOf(p) });
    }
  }

  // fornecedores a criar (nomes únicos; dentro da transação — nunca mais
  // resíduo de tentativa que falhou no meio)
  const newSupplierDefs = [...new Map(
    plans.filter((p) => !p.supplierId).map((p) => [norm(p.supplierName), p] as const),
  ).values()];

  const createdSuppliers: string[] = [];
  const createdProductsReport = [...newProducts.values()]
    .map((np) => ({ name: np.name, unit: np.unit, fornecedores: np.fornecedores, saldo: np.saldo }))
    .sort((a, b) => b.saldo - a.saldo || a.name.localeCompare(b.name, "pt-BR"));

  // v0.6.10 — nº de contrato regravado nos fornecedores nesta corrida (relatório)
  const contratosPorFornecedor: { fornecedor: string; contratos: string; anterior: string | null }[] = [];
  // v0.6.10 — itens que receberam de volta o 1º sem do produto (relatório)
  const preco1SemRestaurado: string[] = [];

  await db.$transaction(async (tx) => {
    // 1) resíduo da v0.20: remove órfãos-duplicata (sem licitação, sem pedido,
    //    duplicando um fornecedor com vínculos)
    if (orphanDupeIds.length > 0) {
      await tx.supplier.deleteMany({ where: { id: { in: orphanDupeIds } } });
    }
    // 2) fornecedores novos — criados aqui, com o nº do contrato
    for (const s of newSupplierDefs) {
      const created = await tx.supplier.create({
        data: { name: s.supplierName, contractNumber: s.contractNumber },
      });
      realSupplierIdByNorm.set(norm(s.supplierName), created.id);
      createdSuppliers.push(s.supplierName);
    }
    // 2b) v0.6.10 — Nº DO CONTRATO de cada fornecedor com contrato não
    //     vencido lá: TODOS os contratos dele (o mesmo fornecedor pode ter 2
    //     ativos — COOPERLAF: "103/2026 · 111/2026"). Antes o número era
    //     gravado só na criação do fornecedor e ficava para sempre o do
    //     primeiro contrato visto. O número digitado à mão num fornecedor que
    //     NÃO está no contratos não é tocado.
    for (const [fk, numeros] of numerosPorFornecedor) {
      const sid = fk.startsWith("+") ? realSupplierIdByNorm.get(fk.slice(1)) : fk;
      const atual = sid ? supplierById.get(sid) : undefined;
      if (!sid || !atual) continue;
      const texto = ordenarContratos([...numeros]).join(" · ");
      const anterior = atual.contractNumber ?? null;
      if (anterior === texto) continue;
      await tx.supplier.update({ where: { id: sid }, data: { contractNumber: texto } });
      contratosPorFornecedor.push({ fornecedor: atual.name, contratos: texto, anterior });
    }
    // 3) PRODUTOS novos (v0.21): nascem com o nome exato da licitação, a
    //    unidade e o preço de referência de lá, na categoria de chegada —
    //    ordem alfabética dentro dela (adminOrder 0), estocável NÃO (vem de
    //    fornecedor), origem AF quando o fornecedor casado é AF
    for (const np of [...newProducts.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
      const created = await tx.product.create({
        data: {
          name: np.name, unit: np.unit, category: IMPORT_CATEGORY,
          origin: np.origin, isStockable: false, adminOrder: 0,
          // v0.6.10 — preço de referência na coluna do semestre corrente
          price: semestre === 1 ? np.price : 0,
          ...(semestre === 2 && np.price > 0 ? { price2: np.price } : {}),
        },
      });
      realIdByPlaceholder.set(np.key, created.id);
      nameByRealId.set(created.id, np.name);
    }
    // 3b) v0.6.10 — reparo único: produto IMPORTADO cujos itens licitados
    //     nasceram TODOS da sync neste semestre (Product não tem createdAt;
    //     item de sync nasce junto com o produto) com o preço de referência
    //     preso na coluna do 1º semestre e o 2º vazio (a sync antiga gravava
    //     sempre no price) → muda de coluna. Produto cadastrado à mão, ou
    //     com item de planilha, não é tocado; nas corridas seguintes não sobra
    //     nenhum com o 2º vazio e o passo não faz nada.
    if (semestre === 2) {
      const candidatos = await tx.product.findMany({
        where: { category: IMPORT_CATEGORY, price: { gt: 0 }, price2: null },
        select: { id: true, price: true, licitations: { select: { licitName: true, createdAt: true } } },
      });
      const presos = candidatos.filter(
        (pr) => pr.licitations.length > 0 && pr.licitations.every((l) => l.licitName && nasceuNoSemestre(l.createdAt)),
      );
      await Promise.all(presos.map((pr) =>
        tx.product.update({ where: { id: pr.id }, data: { price: 0, price2: pr.price } }),
      ));
    }
    // 4) updates dos pares que já existem (v0.22: junto, quando faltava, o
    // nome cru no licitName — o seguro do nome livre)
    // v0.43 — frescor DENTRO da transação: item editado durante a corrida
    // (updatedAt >= syncStartedAt) mantém o price/licitName de quem editou —
    // o sync só refresca os saldos. Antes a leitura era toda lá fora: um
    // ajuste fino salvo no meio da corrida era pisado pelo sync que nunca o
    // viu (a corrida seguinte reconcilia com o contratos, se divergir).
    const touchedNow = toUpdate.length > 0
      ? new Set(
          (await tx.licitation.findMany({
            where: { id: { in: toUpdate.map((u) => u.id) } },
            select: { id: true, updatedAt: true },
          }))
            .filter((l) => l.updatedAt >= syncStartedAt)
            .map((l) => l.id),
        )
      : new Set<string>();
    await Promise.all(toUpdate.map((u) =>
      tx.licitation.update({
        where: { id: u.id },
        data: {
          balance: u.saldo, balanceMoney: u.saldoRs, balanceTotal: u.licitado,
          // v0.6.10 — o preço vai para a coluna do semestre corrente (2º = price2)
          ...(u.price > 0 && !touchedNow.has(u.id)
            ? (semestre === 2 ? { price2: u.price } : { price: u.price })
            : {}),
          ...(u.licitName && !touchedNow.has(u.id) ? { licitName: u.licitName } : {}),
          ...(u.ativo ? { active: true } : {}),
          ...(u.zerarOutroSemestre && !touchedNow.has(u.id) ? { price: 0 } : {}),
        },
      }),
    ));
    // 3c) v0.6.10 (ampliado na v0.6.11) — reparo irmão do "zerarOutroSemestre",
    //     para item de PLANILHA nascido neste semestre: a sync antiga gravou o
    //     preço do contrato por cima do 1º sem e aquele passo não o pega. O 1º
    //     sem original sobrevive no produto (veio da mesma planilha): o item
    //     recebe de volta o 1º sem do produto. v0.6.11 pega TAMBÉM quem o
    //     zerarOutroSemestre acabou de zerar (o 1º sem ficou 0 e a busca antiga
    //     por price > 0 não o via) — vale para o estocável (Pão sem glúten ×
    //     Jeison: 1º 0 → 26,50, com 29,33 no 2º sem). Só mexe quando o produto
    //     TEM 1º sem de planilha; item nascido da sync num produto importado
    //     segue 0. Na corrida seguinte 1º ≠ 2º e o passo não faz nada. Roda
    //     depois do passo 4 (lê o price2 fresco desta corrida); item editado
    //     durante a corrida não é tocado.
    if (semestre === 2) {
      const candidatos = await tx.licitation.findMany({
        where: { licitName: { not: null }, price2: { gt: 0 } },
        select: {
          id: true, price: true, price2: true, createdAt: true, productId: true,
          supplier: { select: { name: true } }, product: { select: { price: true } },
        },
      });
      const sobrescritos = candidatos.filter((l) =>
        nasceuNoSemestre(l.createdAt)
        && !touchedNow.has(l.id)
        && (Number(l.product.price) || 0) > 0
        && Math.abs((Number(l.product.price) || 0) - Number(l.price)) >= 0.005
        && (Number(l.price) === 0 || Math.abs(Number(l.price) - Number(l.price2)) < 0.005));
      await Promise.all(sobrescritos.map((l) =>
        tx.licitation.update({ where: { id: l.id }, data: { price: Number(l.product.price) || 0 } })));
      for (const l of sobrescritos) {
        preco1SemRestaurado.push(
          `${labelOf(l.productId)} — ${l.supplier.name}: ${Number(l.price).toFixed(2)} → ${(Number(l.product.price) || 0).toFixed(2)}`,
        );
      }
    }
    // 4b) backfill puro (v0.22): saldo igual, só o licitName que faltava
    if (toLicitName.length > 0) {
      await Promise.all(toLicitName.map((u) =>
        tx.licitation.update({ where: { id: u.id }, data: { licitName: u.licitName } }),
      ));
    }
    // 5) creates dos pares novos — 1 por par agregado (a soma já foi feita; a
    //    chave nunca se repete no lote nem colide com as existentes). O item
    //    nasce com o nome CRU da licitação no licitName (v0.21): é ele que
    //    garante que renomear o produto depois não quebra a sincronização
    if (toCreate.length > 0) {
      await tx.licitation.createMany({
        data: toCreate.map((p) => ({
          productId: isPlaceholder(p.productId)
            ? realIdByPlaceholder.get(p.productId)!
            : p.productId,
          supplierId: p.supplierId ?? realSupplierIdByNorm.get(norm(p.supplierName))!,
          licitName: p.licitName,
          // v0.6.10 — preço na coluna do semestre corrente (a do outro fica vazia)
          price: semestre === 1 && p.price > 0 ? p.price : 0,
          ...(semestre === 2 && p.price > 0 ? { price2: p.price } : {}),
          // v0.6.8 — CD nasce/segue com saldo ZERO: o dele é o estoque físico
          balance: ehCd(p.productId) ? 0 : p.saldo,
          balanceMoney: ehCd(p.productId) ? 0 : p.saldoRs,
          balanceTotal: p.licitado,
          active: true,
        })),
      });
    }
  }, { timeout: 30000, maxWait: 15000 });

  // itens locais com licitação ativa que NÃO vieram do contratos (saldo fica
  // como está — podem ser itens de planilha antiga ou contratos encerrados).
  // v0.23 — só itens de produto ATIVO: item de produto desativado é página
  // virada (o gestor já decidiu que aquela linha não presta), não é alerta
  const planKeys = new Set(
    plans.map((p) => {
      const pid = isPlaceholder(p.productId) ? realIdByPlaceholder.get(p.productId) : p.productId;
      // v0.22: fornecedor que NASCEU na transação → id REAL dele (é este que
      // o item gravado usa; a chave antiga "+<razão social>" fazia o item
      // recém-criado cair na lista abaixo como falso positivo)
      const sid = p.supplierId
        ?? realSupplierIdByNorm.get(norm(p.supplierName))
        ?? `+${norm(p.supplierName)}`;
      return `${pid}|${sid}`;
    }),
  );
  const licitFull = await db.licitation.findMany({
    where: { active: true, product: { active: true } }, include: { product: true, supplier: true },
  });
  // v0.6.10 — quem NÃO veio do contratos nesta corrida. Sai da grade
  // (DESATIVA, nada apaga) o item que veio de lá um dia (tem licitName — o
  // contrato venceu/foi excluído lá ou o fornecedor saiu do item) ou o item
  // de planilha antiga de um produto que HOJE existe no contratos com outros
  // fornecedores (é o caso da "Carne de Ovino" da Primavera, planilha de
  // 2025, ao lado do Jeison, que é quem tem o item no contratos). Saldo que
  // ninguém consegue pedir não pode seguir na grade. Item de planilha de
  // produto que não está no contratos continua como estava (lista de baixo).
  const produtosComContrato = new Set(plans.map((p) => (isPlaceholder(p.productId) ? realIdByPlaceholder.get(p.productId) : p.productId)));
  const foraDoContrato: typeof licitFull = [];
  const semSaldoNoContratos: string[] = [];
  for (const l of licitFull) {
    if (planKeys.has(`${l.productId}|${l.supplierId}`)) continue;
    if (l.licitName || produtosComContrato.has(l.productId)) foraDoContrato.push(l);
    else semSaldoNoContratos.push(`${l.product.name} — ${l.supplier.name}`);
  }
  semSaldoNoContratos.sort((a, b) => a.localeCompare(b, "pt-BR"));
  const itensForaDoContrato = foraDoContrato
    .map((l) => `${l.product.name} — ${l.supplier.name}${l.licitName ? "" : " (planilha antiga)"}`)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
  if (foraDoContrato.length > 0) {
    await db.licitation.updateMany({ where: { id: { in: foraDoContrato.map((l) => l.id) } }, data: { active: false } });
  }
  // a lista dos desativados pela sync = os de agora + os de corridas
  // passadas que seguem inativos (o gestor reativou à mão → sai da lista e,
  // se o par continuar fora do contratos, é desativado de novo por cima —
  // quem manda no item que veio de lá é o contratos)
  const licitById = new Map(licits.map((l) => [l.id, l] as const));
  const desativadosAntes = (await lerDesativadosPelaSync())
    .filter((x) => licitById.get(x.id)?.active === false && !reativadosIds.has(x.id));
  await salvarDesativadosPelaSync([
    ...desativadosAntes,
    ...foraDoContrato.map((l) => ({
      id: l.id, produto: l.product.name, fornecedor: l.supplier.name, licitName: l.licitName, at: syncStartedAt.toISOString(),
    })),
  ]);

  // pares onde 2+ linhas do contratos SOMARAM (transparência p/ o gestor)
  const agregados = plans
    .filter((p) => p.rows > 1)
    .map((p) => ({
      produto: labelOf(p.productId),
      fornecedor: p.supplierName,
      contratos: p.contratos.sort((a, b) => a.localeCompare(b, "pt-BR")),
      saldo: p.saldo,
    }))
    .sort((a, b) => a.produto.localeCompare(b.produto, "pt-BR"));

  // ═════════════════════════════════════════════════════════════════════════
  // v0.24 — FASE 2: A PONTE DO RECEBIMENTO (order_items.quantidade_recebida)
  //
  // A conferência da entrega acontece LÁ (uma digitação só): cada item do
  // pedido ganha itemStatus RECEBIDO/PARCIAL + quantidade_recebida + NF.
  // Aqui o espelho (Recebimento) guarda o que foi visto e o que JÁ virou
  // movimento; o delta vira ENTRADA (estocável) ou nada (perecível — entrega
  // direta às escolas, o consumo é digitado no lançamento delas).
  // Se a tabela de pedidos não existir no banco (banco legado), a fase é
  // desativada em silêncio — a sincronização de SALDOS segue funcionando.
  // ═════════════════════════════════════════════════════════════════════════
  interface PedidoRow {
    order_item_id: string; order_id: string; order_status: string;
    semana: string | null; delivery: Date | string | null;
    order_nf: string | null; item_nf: string | null;
    quantity: unknown; recebida: unknown;
    product_name: string; contract_name: string;
  }
  let pedidos: PedidoRow[] = [];
  let pedidosOk = true;
  try {
    // v0.53 — JANELA de 18 meses + cancelamentos pelos espelhados: a query
    // trazia TODO o histórico de order_items do contratos (cresce para
    // sempre, cada corrida carregava tudo). Agora: (1) pedidos recentes —
    // o que pode nascer novo ou ter recebido atualização; (2) pedidos
    // ANTIGOS que JÁ temos espelhados aqui (via recebimento local, que é
    // limitado) — só para manter a detecção de cancelamento tardio e o
    // complemento de conferência de item velho. Cancelamento de pedido
    // nunca-espelhado fora da janela não nos interessa: nunca gerou
    // movimento aqui.
    pedidos = await db.$queryRaw<PedidoRow[]>`
      SELECT oi.id AS order_item_id, o.id AS order_id, o.status AS order_status,
             o.semana_referencia AS semana, o.delivery_date AS delivery,
             o.nota_fiscal AS order_nf, oi.nota_fiscal AS item_nf,
             oi.quantity, oi.quantidade_recebida AS recebida,
             p.name AS product_name, c.name AS contract_name
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      JOIN public.products p ON p.id = oi.product_id
      JOIN public.contracts c ON c.id = o.contract_id
      WHERE o.status <> 'CANCELADO'
        AND (
          o.created_at >= now() - interval '18 months'
          OR oi.id IN (SELECT order_item_id FROM controle.recebimentos WHERE order_item_id IS NOT NULL)
        )
    `;
  } catch {
    pedidosOk = false; // sem orders/order_items neste banco — ponte desligada
  }

  // matching PÓS-fase-1: produtos/fornecedores que acabaram de nascer na
  // transação acima agora estão no banco — o recebimento deles tem que casar
  // v0.45 — o catálogo vem SEM filtro de ativo: o matching continua só entre
  // ATIVOS (products2), mas o atributo isStockable é da NATUREZA do produto e
  // vale mesmo com ele inativado — antes, produto desativado depois de ter
  // recebido perdia a BAIXA do cancelamento e o físico ficava inflado para
  // sempre; complemento de conferência parava de virar ENTRADA.
  const [allProducts, suppliers2, licits2] = pedidosOk ? await Promise.all([
    db.product.findMany({ select: { id: true, name: true, isStockable: true, active: true } }),
    db.supplier.findMany({ select: { id: true, name: true } }),
    db.licitation.findMany({ select: { productId: true, licitName: true } }),
  ]) : [[] as { id: string; name: string; isStockable: boolean; active: true }[], [] as { id: string; name: string }[], [] as { productId: string; licitName: string | null }[]];
  const products2 = allProducts.filter((p) => p.active);
  const stockableIds = new Set(allProducts.filter((p) => p.isStockable).map((p) => p.id));
  const productByName2 = new Map<string, string>();
  for (const p of [...products2].sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.id.localeCompare(b.id))) {
    const k = norm(p.name);
    if (k && !productByName2.has(k)) productByName2.set(k, p.id);
  }
  const byLicitName2 = new Map<string, string>();
  for (const l of [...licits2].sort((a, b) => a.productId.localeCompare(b.productId))) {
    if (l.licitName) {
      const k = norm(l.licitName);
      if (k && !byLicitName2.has(k)) byLicitName2.set(k, l.productId);
    }
  }
  const supplierByName2 = new Map(suppliers2.map((s) => [norm(s.name), s.id]));
  const supplierByContains2 = [...suppliers2]
    .map((s) => ({ id: s.id, n: norm(s.name) }))
    .sort((a, b) => b.n.length - a.n.length || a.n.localeCompare(b.n));
  const matchProduct2 = (name: string): string | null =>
    productByName2.get(norm(name)) ?? byLicitName2.get(norm(name)) ?? null;
  const matchSupplier2 = (name: string): string | null => {
    const k = norm(name);
    const exact = supplierByName2.get(k);
    if (exact) return exact;
    for (const s of supplierByContains2) {
      if (s.n.length >= 5 && k.includes(s.n)) return s.id;
    }
    return null;
  };
  const localProductName2 = new Map(products2.map((p) => [p.id, p.name]));
  const localSupplierName2 = new Map(suppliers2.map((s) => [s.id, s.name]));

  const recebStats = { itens: 0, entradas: 0, ajustes: 0, entregaDireta: 0, semCasamento: 0, desfeitos: 0 };
  const movsToCreate: { productId: string; type: "ENTRADA" | "BAIXA"; quantity: number; nf: string | null; note: string }[] = [];
  const recsToCreate: {
    orderItemId: string; orderId: string; productId: string | null; supplierId: string | null;
    productName: string; supplierName: string; quantity: number; enteredQty: number;
    nf: string | null; semanaRef: string | null; deliveryDate: Date | null; orderStatus: string;
  }[] = [];
  const recsToUpdate: {
    id: string; productId: string | null; supplierId: string | null;
    quantity: number; enteredQty: number;
    nf: string | null; semanaRef: string | null; deliveryDate: Date | null; orderStatus: string;
  }[] = [];

  if (pedidosOk) {
    // v0.44 — o espelho lia a tabela INTEIRA a cada sync (cresce para
    // sempre). Só duas fatias importam: (a) recebimentos ATIVOS (quantity>0
    // — os únicos que podem virar cancelamento/baixa se o pedido sumir LÁ)
    // e (b) os itens que vieram NESTA corrida (qualquer um deles pode ter
    // mudado). O resto (zerados que continuam zerados) fica no banco sem
    // viajar — a carga por corrida para de crescer com o histórico.
    const existingRec = await db.recebimento.findMany({
      where: {
        OR: [
          { quantity: { gt: 0 } },
          { orderItemId: { in: pedidos.map((r) => r.order_item_id) } },
        ],
      },
    });
    const recByItem = new Map(existingRec.map((r) => [r.orderItemId, r]));
    const asDate = (d: Date | string | null): Date | null =>
      d ? (d instanceof Date ? d : new Date(d)) : null;
    const nfOf = (r: PedidoRow) => {
      const inf = String(r.item_nf ?? "").trim();
      if (inf) return inf;
      return String(r.order_nf ?? "").trim() || null;
    };
    const noteOf = (r: PedidoRow) =>
      `Contratos · ${String(r.semana ?? "").trim() || (asDate(r.delivery) ? fmtBR(asDate(r.delivery)!) : "pedido " + r.order_id.slice(0, 8))}`;

    for (const r of pedidos) {
      const qty = num(r.recebida);
      const prev = recByItem.get(r.order_item_id);
      if (qty <= 0 && !prev) continue; // ainda nem chegou/foi conferido — "em trânsito" lá embaixo

      const productId = matchProduct2(r.product_name);
      const supplierId = matchSupplier2(r.contract_name);
      const stockable = productId !== null && stockableIds.has(productId);
      const delivery = asDate(r.delivery);
      const nf = nfOf(r);

      if (!prev) {
        // primeira vez que este recebimento aparece → espelha + ENTRADA cheia
        recsToCreate.push({
          orderItemId: r.order_item_id, orderId: r.order_id, productId, supplierId,
          productName: r.product_name, supplierName: r.contract_name,
          quantity: qty, enteredQty: qty,
          nf, semanaRef: String(r.semana ?? "").trim() || null, deliveryDate: delivery, orderStatus: r.order_status,
        });
        recebStats.itens++;
        if (stockable) {
          movsToCreate.push({ productId: productId!, type: "ENTRADA", quantity: qty, nf, note: noteOf(r) });
          recebStats.entradas++;
        } else if (productId) recebStats.entregaDireta++;
        else recebStats.semCasamento++;
        continue;
      }

      // já espelhado: acompanha a conferência LÁ (delta = o que mudou desde a
      // última passada — complemento entra, correção para menos dá baixa)
      // v0.45 — o casamento antigo NÃO se perde: se o re-match atual falhou
      // (produto renomeado ou desativado — o matching só procura ativos), o
      // espelho mantém o productId/supplierId de antes. Antes o null atual
      // sobrescrevia o casamento e o `stockable` virava false: enteredQty
      // avançava SEM movimento — o complemento daquele item nunca mais virava
      // ENTRADA no estoque do CD.
      const matched = productId ?? prev.productId;
      const supplierMatched = supplierId ?? prev.supplierId;
      const stockableEff = matched !== null && stockableIds.has(matched);
      const delta = qty - prev.enteredQty;
      const moved = Math.abs(delta) > 0.001;
      if (moved || prev.quantity !== qty || prev.orderStatus !== r.order_status || prev.nf !== nf) {
        recsToUpdate.push({
          id: prev.id, productId: matched, supplierId: supplierMatched,
          quantity: qty,
          // casamento vigente (estocável ou não) acompanha a conferência;
          // produto APAGADO de verdade (fora do catálogo inteiro) preserva o
          // enteredQty — o delta sobrevive para um eventual re-casamento
          enteredQty: productId !== null || stockableEff ? qty : prev.enteredQty,
          nf, semanaRef: String(r.semana ?? "").trim() || null, deliveryDate: delivery, orderStatus: r.order_status,
        });
      }
      if (prev.quantity > 0 && qty <= 0) recebStats.desfeitos++;
      if (moved) {
        if (stockableEff) {
          if (delta > 0) {
            movsToCreate.push({ productId: matched!, type: "ENTRADA", quantity: delta, nf, note: `${noteOf(r)} · complemento` });
            recebStats.entradas++;
          } else {
            movsToCreate.push({ productId: matched!, type: "BAIXA", quantity: -delta, nf, note: `${noteOf(r)} · ajuste (conferência corrigida no contratos)` });
            recebStats.ajustes++;
          }
        } else if (delta > 0 && prev.quantity <= 0 && matched) {
          // virou recebido e o produto não é estocável — entrega direta
          recebStats.entregaDireta++;
        }
      }
    }

    // itens espelhados cujo pedido foi CANCELADO (ou apagado) LÁ depois de
    // recebido: a fonte da verdade desfez o recebimento → baixa do que tinha
    // entrado (a mercadoria física é problema do gestor; o espelho segue a
    // fonte — se foi engano, descancelam lá e a próxima passada repõe).
    const seenItems = new Set(pedidos.map((p) => p.order_item_id));
    for (const prev of existingRec) {
      if (seenItems.has(prev.orderItemId) || prev.quantity <= 0) continue;
      const wasStockable = prev.productId !== null && stockableIds.has(prev.productId);
      recsToUpdate.push({
        id: prev.id, productId: prev.productId, supplierId: prev.supplierId,
        quantity: 0, enteredQty: 0,
        nf: prev.nf, semanaRef: prev.semanaRef, deliveryDate: prev.deliveryDate, orderStatus: "CANCELADO",
      });
      recebStats.desfeitos++;
      if (wasStockable && prev.enteredQty > 0) {
        movsToCreate.push({
          productId: prev.productId!, type: "BAIXA", quantity: prev.enteredQty, nf: prev.nf,
          note: `Contratos · pedido cancelado lá — recebimento desfeito${prev.semanaRef ? ` (${prev.semanaRef})` : ""}`,
        });
        recebStats.ajustes++;
      }
    }
  }

  // tudo de uma vez (ou nada): espelho + movimentos nascem JUNTOS — uma queda
  // no meio nunca deixa entrada sem espelho (que duplicaria na próxima)
  if (recsToCreate.length > 0 || recsToUpdate.length > 0 || movsToCreate.length > 0) {
    await db.$transaction(async (tx) => {
      if (recsToCreate.length > 0) await tx.recebimento.createMany({ data: recsToCreate });
      await Promise.all(recsToUpdate.map((u) =>
        tx.recebimento.update({
          where: { id: u.id },
          data: {
            productId: u.productId, supplierId: u.supplierId,
            quantity: u.quantity, enteredQty: u.enteredQty,
            nf: u.nf, semanaRef: u.semanaRef, deliveryDate: u.deliveryDate, orderStatus: u.orderStatus,
          },
        }),
      ));
      if (movsToCreate.length > 0) {
        // v0.6.11 — createdBy sempre "sync": a ponte é automática, o movimento
        // nasce do conferimento LÁ no contratos, não de quem apertou o botão
        // aqui. Era `me?.id ?? SYNC_USER` e toda entrada virava "Wender Silva"
        // no Movimentos. Linhas antigas (nota "Contratos · …") seguem exibindo
        // a origem pelo fallback do /api/stock; db-v0611.sql reatribui de vez.
        await tx.stockMovement.createMany({
          data: movsToCreate.map((m) => ({
            productId: m.productId, type: m.type, quantity: m.quantity,
            nf: m.nf, note: m.note, createdBy: SYNC_USER,
          })),
        });
      }
    }, { timeout: 30000, maxWait: 15000 });
  }

  // ── EM TRÂNSITO (v0.24): itens de pedidos PENDENTE/ENTREGUE ainda não
  // recebidos por inteiro, com entrega prevista ≥ hoje−14d — o que o CD
  // espera chegar (para se programar). Só leitura, sai no relatório e no
  // Estoque CD (Setting saldoSync).
  // v0.44 — ordenação por DATA DE VERDADE: era a.localeCompare(b) na string
  // "dd/mm" já formatada — "01/12" vinha antes de "31/10" (o mês é o último
  // na string, o primeiro na ordem lexicográfica). A data crua decide; sem
  // data vai para o fim. O map preserva a ordem (sort ANTES de formatar).
  const entregaTs = (p: PedidoRow): number => {
    const d = p.delivery ? new Date(p.delivery) : null;
    return d && Number.isFinite(d.getTime()) ? d.getTime() : Number.POSITIVE_INFINITY;
  };
  const emTransito = pedidosOk
    ? pedidos
        .filter((p) => {
          if (p.order_status !== "PENDENTE" && p.order_status !== "ENTREGUE") return false;
          const pend = num(p.quantity) - num(p.recebida);
          if (pend <= 0.001) return false;
          const d = p.delivery ? new Date(p.delivery) : null;
          if (d && d.getTime() < Date.now() - TRANSITO_JANELA_MS) return false;
          // v0.6.11 — o Estoque CD acompanha o que ENTRA no CD: perecível
          // conferido lá é entrega direta às escolas, não passa pelo CD. Item
          // sem casamento local fica (não dá para classificar — pode ser
          // estocável novo); depois de uma sync ele casa e a regra age.
          const pid = matchProduct2(p.product_name);
          return pid === null || stockableIds.has(pid);
        })
        .sort((a, b) =>
          entregaTs(a) - entregaTs(b) ||
          a.product_name.localeCompare(b.product_name, "pt-BR") ||
          a.contract_name.localeCompare(b.contract_name, "pt-BR"))
        .slice(0, 100)
        .map((p) => {
          const pid = matchProduct2(p.product_name);
          const sid = matchSupplier2(p.contract_name);
          return {
            produto: (pid ? localProductName2.get(pid) : null) ?? p.product_name,
            local: pid !== null,
            fornecedor: (sid ? localSupplierName2.get(sid) : null) ?? p.contract_name,
            pendente: num(p.quantity) - num(p.recebida),
            recebida: num(p.recebida),
            entrega: p.delivery ? fmtBR(new Date(p.delivery)) : "—",
            semana: String(p.semana ?? "").trim() || null,
            status: p.order_status,
          };
        })
    : [];

  const summary = {
    at: new Date().toISOString(),
    via, // manual | auto | cron (v0.24 — de onde veio esta corrida)
    lidosContratos: rows.length,
    atualizados: toUpdate.length,
    inalterados: plans.length - toUpdate.length - toCreate.length,
    itensCriados: toCreate.length,
    fornecedoresCriados: createdSuppliers,
    fornecedoresRemovidos: orphanDupes.map((s) => s.name),
    produtosCriados: createdProductsReport,
    agregados,
    licitPreenchidos: toUpdate.filter((u) => u.licitName).length + toLicitName.length,
    semSaldoNoContratos,
    // v0.6.10 — o ciclo do contrato
    semestrePreco: semestre,
    contratosVencidos,
    linhasVencidas,
    itensForaDoContrato,
    itensReativados: [...reativados].sort((a, b) => a.localeCompare(b, "pt-BR")),
    contratosPorFornecedor,
    preco1SemRestaurado: [...preco1SemRestaurado].sort((a, b) => a.localeCompare(b, "pt-BR")),
    // v0.6.8 — CD com vínculo mantido (preço/nome cru atualizados, saldo do
    // contrato NÃO gravado — o estoque deles é físico) e linhas do contratos
    // que o gestor excluiu de propósito (Setting contratoIgnorados)
    cdVinculados: plans.filter((p) => ehCd(p.productId)).length,
    ignoradosPulados,
    mudancas: changedRows,
    // v0.24 — a ponte do recebimento (null = banco sem as tabelas de pedido
    // do contratos — ponte desligada, saldos seguem normais)
    recebimentos: pedidosOk ? recebStats : null,
    emTransito,
  };
  await db.setting.upsert({
    where: { key: "saldoSync" },
    update: { value: JSON.stringify(summary) },
    create: { key: "saldoSync", value: JSON.stringify(summary) },
  });
  await sign({
    userId: me?.id, userName: me?.name ?? "Sincronização automática", action: "SYNC_SALDOS", entity: "saldos",
    detail: {
      via,
      lidos: rows.length, atualizados: summary.atualizados, inalterados: summary.inalterados,
      criados: toCreate.length, fornecedoresCriados: createdSuppliers.length,
      produtosCriados: createdProductsReport.length,
      licitPreenchidos: summary.licitPreenchidos,
      fornecedoresRemovidos: orphanDupeIds.length, agregados: agregados.length,
      semSaldoNoContratos: semSaldoNoContratos.length,
      foraDoContrato: itensForaDoContrato.length, reativados: reativados.length,
      contratosVencidos: contratosVencidos.map((c) => c.numero),
      preco1SemRestaurado: preco1SemRestaurado.length,
      cdVinculados: summary.cdVinculados, ignoradosPulados,
      recebimentos: pedidosOk
        ? { ...recebStats, emTransito: emTransito.length }
        : "ponte indisponível",
    },
  });

  return { ok: true as const, summary };
}
