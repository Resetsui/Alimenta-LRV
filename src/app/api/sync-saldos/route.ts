import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";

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
// produto antigo da planilha e importado do contratos são DOIS produtos,
// ex. "Iogurte Natural (850g)" × "IOGURTE NATURAL INTEGRAL"). O caminho
// recomendado é: lixeira no antigo (desativa — o nome dele fica LIVRE,
// /api/products v0.23) e renomear o importado com o nome bonito. Para
// sustentar isso com o espelho íntegro:
//   1. CASAMENTO SÓ COM PRODUTOS ATIVOS: produto inativo saiu da grade —
//      nem o nome dele nem o licitName dos itens dele casam com o contratos
//      (o saldo atualizado nele seria invisível). Item do contratos que só
//      bateria em produto inativo NASCE como produto novo ativo (visível e
//      pedível) — mesma filosofia da v0.21, nada de atualização invisível.
//   2. "AQUI, MAS SEM EMPENHO ATIVO" só lista itens de produto ATIVO —
//      item de produto desativado é página virada, não é alerta (o saldo
//      dele congela como está).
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
// POST (admin) — roda a sincronização e devolve o relatório completo.
// GET — última sincronização (Setting saldoSync), para o selo da tela.
const NO_STORE = { "Cache-Control": "no-store" };

// normalização p/ comparação: minúsculas, sem acento, sem pontuação
// (vírgula/hífen/parêntese/barra somem — o nome cru da licitação usa, o
// catálogo bonito não), espaços colapsados
const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[.,;:()[\]{}"'«»“”‘’\-–—/\\|·]+/g, " ")
    .replace(/\s+/g, " ").trim();

// categoria de chegada dos produtos que nascem da sincronização (v0.21):
// categoria desconhecida vai para o FIM da grade sozinha (catRank 100000) —
// nada de catOrder para configurar; o gestor reorganiza pelo lápis
const IMPORT_CATEGORY = "IMPORTADOS DO CONTRATOS";

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const row = await db.setting.findUnique({ where: { key: "saldoSync" } });
  if (!row) return NextResponse.json({ at: null }, { headers: NO_STORE });
  try {
    return NextResponse.json(JSON.parse(row.value), { headers: NO_STORE });
  } catch {
    return NextResponse.json({ at: null }, { headers: NO_STORE });
  }
}

export async function POST() {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  // 1 consulta agregada só — empenhos ativos agrupados por (produto, contrato),
  // mesmas regras do /api/saldos do contratos (deleted_at nulo nos dois lados)
  interface ContratoRow {
    product_id: string; product_name: string; unit: unknown; unit_price: unknown; quantidade_licitada: unknown;
    contract_id: string; contract_name: string; contract_number: string;
    saldo_qtd: unknown; saldo_rs: unknown;
  }
  let rows: ContratoRow[];
  try {
    rows = await db.$queryRaw<ContratoRow[]>`
      SELECT p.id AS product_id, p.name AS product_name, p.unit, p.unit_price, p.quantidade_licitada,
             c.id AS contract_id, c.name AS contract_name, c.contract_number,
             COALESCE(SUM(e.saldo_quantidade), 0) AS saldo_qtd,
             COALESCE(SUM(e.saldo_disponivel), 0) AS saldo_rs
      FROM public.empenhos e
      JOIN public.products p ON p.id = e.product_id
      JOIN public.contracts c ON c.id = e.contract_id
      WHERE e.deleted_at IS NULL AND c.deleted_at IS NULL
      GROUP BY p.id, p.name, p.unit, p.unit_price, p.quantidade_licitada, c.id, c.name, c.contract_number
    `;
  } catch {
    return NextResponse.json(
      { error: "Tabelas do contratos não encontradas neste banco — verifique o passo 1 do Supabase (mesmo banco do contratos, GRANT SELECT no schema public)." },
      { status: 422 },
    );
  }

  const [products, suppliers, licits, orderSuppliers] = await Promise.all([
    // v0.23 — só ATIVOS: produto inativo saiu da grade, não casa com o
    // contratos (o saldo nele seria invisível; o item de lá que só bateria
    // nele nasce como produto novo, visível e pedível)
    db.product.findMany({ where: { active: true }, select: { id: true, name: true } }),
    db.supplier.findMany({ select: { id: true, name: true, isAF: true } }),
    db.licitation.findMany({ select: { id: true, productId: true, supplierId: true, licitName: true } }),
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
  const matchProduct = (name: string): string =>
    productByName.get(norm(name)) ?? byLicitName.get(norm(name)) ?? `novo:${norm(name)}`;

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

  for (const r of rows) {
    const pid = matchProduct(r.product_name);
    const sid = matchSupplier(r.contract_name);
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
  const toUpdate: { id: string; saldo: number; saldoRs: number; licitado: number; price: number; licitName: string | null }[] = [];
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

  for (const p of plans) {
    if (!p.supplierId) { toCreate.push({ ...p, price: priceOf(p) }); continue; }
    const id = existing.get(`${p.productId}|${p.supplierId}`);
    if (id) {
      const licit = currentById.get(id);
      if (!licit) continue;
      const price = priceOf(p);
      const same =
        Math.abs(licit.balance - p.saldo) < 0.001 &&
        Math.abs((licit.balanceMoney ?? -1) - p.saldoRs) < 0.001 &&
        Math.abs((licit.balanceTotal ?? -1) - p.licitado) < 0.001 &&
        (price <= 0 || Math.abs(licit.price - price) < 0.005);
      // v0.22 — o seguro do nome livre para itens ANTIGOS: casou pelo nome
      // do produto e o campo está vazio → grava o nome cru junto (nunca
      // sobrescreve; item que já tem licitName, manual ou de sync, não é
      // tocado). Saldo igual → backfill puro, fora do contador "atualizados"
      const wantLicitName = !licit.licitName && p.licitName ? p.licitName : null;
      if (same && !wantLicitName) continue;
      if (!same) {
        toUpdate.push({ id, saldo: p.saldo, saldoRs: p.saldoRs, licitado: p.licitado, price, licitName: wantLicitName });
        if (changedRows.length < 200) {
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
    // 3) PRODUTOS novos (v0.21): nascem com o nome exato da licitação, a
    //    unidade e o preço de referência de lá, na categoria de chegada —
    //    ordem alfabética dentro dela (adminOrder 0), estocável NÃO (vem de
    //    fornecedor), origem AF quando o fornecedor casado é AF
    for (const np of [...newProducts.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
      const created = await tx.product.create({
        data: {
          name: np.name, unit: np.unit, category: IMPORT_CATEGORY,
          origin: np.origin, isStockable: false, adminOrder: 0,
          price: np.price,
        },
      });
      realIdByPlaceholder.set(np.key, created.id);
      nameByRealId.set(created.id, np.name);
    }
    // 4) updates dos pares que já existem (v0.22: junto, quando faltava, o
    //    nome cru no licitName — o seguro do nome livre)
    await Promise.all(toUpdate.map((u) =>
      tx.licitation.update({
        where: { id: u.id },
        data: {
          balance: u.saldo, balanceMoney: u.saldoRs, balanceTotal: u.licitado,
          ...(u.price > 0 ? { price: u.price } : {}),
          ...(u.licitName ? { licitName: u.licitName } : {}),
        },
      }),
    ));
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
          price: p.price > 0 ? p.price : 0,
          balance: p.saldo, balanceMoney: p.saldoRs, balanceTotal: p.licitado,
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
  const semSaldoNoContratos = licitFull
    .filter((l) => !planKeys.has(`${l.productId}|${l.supplierId}`))
    .map((l) => `${l.product.name} — ${l.supplier.name}`)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));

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

  const summary = {
    at: new Date().toISOString(),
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
    mudancas: changedRows,
  };
  await db.setting.upsert({
    where: { key: "saldoSync" },
    update: { value: JSON.stringify(summary) },
    create: { key: "saldoSync", value: JSON.stringify(summary) },
  });
  await sign({
    userId: me.id, userName: me.name, action: "SYNC_SALDOS", entity: "saldos",
    detail: {
      lidos: rows.length, atualizados: summary.atualizados, inalterados: summary.inalterados,
      criados: toCreate.length, fornecedoresCriados: createdSuppliers.length,
      produtosCriados: createdProductsReport.length,
      licitPreenchidos: summary.licitPreenchidos,
      fornecedoresRemovidos: orphanDupeIds.length, agregados: agregados.length,
      semSaldoNoContratos: semSaldoNoContratos.length,
    },
  });

  return NextResponse.json({ ok: true, ...summary }, { headers: NO_STORE });
}
