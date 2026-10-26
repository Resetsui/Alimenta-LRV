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
//     da licitação). Não achou → vai para o relatório "sem produto aqui".
//   · NUNCA mexe em: active, capacity, price2, licitName (ajuste fino local).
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

// normalização p/ comparação: minúsculas, sem acento, espaços colapsados
const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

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
    product_id: string; product_name: string; unit_price: unknown; quantidade_licitada: unknown;
    contract_id: string; contract_name: string; contract_number: string;
    saldo_qtd: unknown; saldo_rs: unknown;
  }
  let rows: ContratoRow[];
  try {
    rows = await db.$queryRaw<ContratoRow[]>`
      SELECT p.id AS product_id, p.name AS product_name, p.unit_price, p.quantidade_licitada,
             c.id AS contract_id, c.name AS contract_name, c.contract_number,
             COALESCE(SUM(e.saldo_quantidade), 0) AS saldo_qtd,
             COALESCE(SUM(e.saldo_disponivel), 0) AS saldo_rs
      FROM public.empenhos e
      JOIN public.products p ON p.id = e.product_id
      JOIN public.contracts c ON c.id = e.contract_id
      WHERE e.deleted_at IS NULL AND c.deleted_at IS NULL
      GROUP BY p.id, p.name, p.unit_price, p.quantidade_licitada, c.id, c.name, c.contract_number
    `;
  } catch {
    return NextResponse.json(
      { error: "Tabelas do contratos não encontradas neste banco — verifique o passo 1 do Supabase (mesmo banco do contratos, GRANT SELECT no schema public)." },
      { status: 422 },
    );
  }

  const [products, suppliers, licits, orderSuppliers] = await Promise.all([
    db.product.findMany({ select: { id: true, name: true } }),
    db.supplier.findMany({ select: { id: true, name: true } }),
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
  const byLicitName = new Map<string, string>();
  for (const l of [...licits].sort((a, b) => a.productId.localeCompare(b.productId))) {
    if (l.licitName) {
      const k = norm(l.licitName);
      if (k && !byLicitName.has(k)) byLicitName.set(k, l.productId);
    }
  }
  const productByName = new Map<string, string>();
  for (const p of products) productByName.set(norm(p.name), p.id);

  const matchProduct = (name: string): string | null =>
    productByName.get(norm(name)) ?? byLicitName.get(norm(name)) ?? null;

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

  // ── AGREGAÇÃO por par local (productId × fornecedor) ──────────────────────
  // 2+ linhas do contratos no mesmo par (mesmo produto × mesmo fornecedor em
  // contratos diferentes; ou dois itens do contratos casando no mesmo produto
  // via DE_PARA) → SOMA. Era a causa do P2002 da v0.20 (createMany com chave
  // duplicada) e do saldo sobrescrito (2º update ganhava do 1º).
  interface Agg {
    productId: string;
    supplierId: string | null; // null → criar o fornecedor na transação
    supplierName: string;
    contractNumber: string | null;
    rows: number; // quantas linhas do contratos caíram neste par
    contratos: string[]; // nºs dos contratos (relatório)
    saldo: number; saldoRs: number; licitado: number;
    priceEq: number | null; // unit_price quando TODAS as linhas >0 têm o mesmo
    prices: number[]; // todos os unit_price > 0 (média de emergência)
  }
  const agg = new Map<string, Agg>();
  const semProdutoAqui: { name: string; fornecedor: string; saldo: number }[] = [];

  for (const r of rows) {
    const pid = matchProduct(r.product_name);
    if (!pid) {
      semProdutoAqui.push({ name: r.product_name, fornecedor: r.contract_name, saldo: num(r.saldo_qtd) });
      continue;
    }
    const sid = matchSupplier(r.contract_name);
    const key = `${pid}|${sid ?? `+${norm(r.contract_name)}`}`;
    let a = agg.get(key);
    if (!a) {
      a = {
        productId: pid, supplierId: sid, supplierName: r.contract_name,
        contractNumber: r.contract_number ?? null,
        rows: 0, contratos: [], saldo: 0, saldoRs: 0, licitado: 0,
        priceEq: null, prices: [],
      };
      agg.set(key, a);
    }
    a.rows++;
    if (r.contract_number && !a.contratos.includes(r.contract_number)) a.contratos.push(r.contract_number);
    a.saldo += num(r.saldo_qtd);
    a.saldoRs += num(r.saldo_rs);
    a.licitado += num(r.quantidade_licitada);
    const up = num(r.unit_price);
    if (up > 0) {
      a.prices.push(up);
      a.priceEq = a.priceEq === null ? up : a.priceEq === up ? a.priceEq : -1;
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

  // ── decidir update × create (a unique (productId, supplierId) é GLOBAL —
  // o mapa cobre TODAS as licitações, ativas ou não) ─────────────────────────
  const existing = new Map(licits.map((l) => [`${l.productId}|${l.supplierId}`, l.id]));
  const toUpdate: { id: string; saldo: number; saldoRs: number; licitado: number; price: number }[] = [];
  const toCreate: (Agg & { price: number })[] = [];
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
      if (same) continue;
      toUpdate.push({ id, saldo: p.saldo, saldoRs: p.saldoRs, licitado: p.licitado, price });
      if (changedRows.length < 200) {
        changedRows.push({
          product: productById.get(p.productId) ?? "?", fornecedor: p.supplierName,
          de: licit.balance, para: p.saldo,
        });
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
  await db.$transaction(async (tx) => {
    // 1) resíduo da v0.20: remove órfãos-duplicata (sem licitação, sem pedido,
    //    duplicando um fornecedor com vínculos)
    if (orphanDupeIds.length > 0) {
      await tx.supplier.deleteMany({ where: { id: { in: orphanDupeIds } } });
    }
    // 2) fornecedores novos — criados aqui, com o nº do contrato
    const newIdByNorm = new Map<string, string>();
    for (const s of newSupplierDefs) {
      const created = await tx.supplier.create({
        data: { name: s.supplierName, contractNumber: s.contractNumber },
      });
      newIdByNorm.set(norm(s.supplierName), created.id);
      createdSuppliers.push(s.supplierName);
    }
    // 3) updates dos pares que já existem
    await Promise.all(toUpdate.map((u) =>
      tx.licitation.update({
        where: { id: u.id },
        data: {
          balance: u.saldo, balanceMoney: u.saldoRs, balanceTotal: u.licitado,
          ...(u.price > 0 ? { price: u.price } : {}),
        },
      }),
    ));
    // 4) creates dos pares novos — 1 por par agregado (a soma já foi feita;
    //    a chave nunca se repete no lote nem colide com as existentes)
    if (toCreate.length > 0) {
      await tx.licitation.createMany({
        data: toCreate.map((p) => ({
          productId: p.productId,
          supplierId: p.supplierId ?? newIdByNorm.get(norm(p.supplierName))!,
          price: p.price > 0 ? p.price : 0,
          balance: p.saldo, balanceMoney: p.saldoRs, balanceTotal: p.licitado,
          active: true,
        })),
      });
    }
  }, { timeout: 30000, maxWait: 15000 });

  // itens locais com licitação ativa que NÃO vieram do contratos (saldo fica
  // como está — podem ser itens de planilha antiga ou contratos encerrados)
  const planKeys = new Set(
    plans.map((p) => `${p.productId}|${p.supplierId ?? `+${norm(p.supplierName)}`}`),
  );
  const licitFull = await db.licitation.findMany({
    where: { active: true }, include: { product: true, supplier: true },
  });
  const semSaldoNoContratos = licitFull
    .filter((l) => !planKeys.has(`${l.productId}|${l.supplierId}`))
    .map((l) => `${l.product.name} — ${l.supplier.name}`)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));

  // pares onde 2+ linhas do contratos SOMARAM (transparência p/ o gestor)
  const agregados = plans
    .filter((p) => p.rows > 1)
    .map((p) => ({
      produto: productById.get(p.productId) ?? "?",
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
    agregados,
    semProdutoAqui,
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
      fornecedoresRemovidos: orphanDupeIds.length, agregados: agregados.length,
      semProdutoAqui: semProdutoAqui.length, semSaldoNoContratos: semSaldoNoContratos.length,
    },
  });

  return NextResponse.json({ ok: true, ...summary }, { headers: NO_STORE });
}
