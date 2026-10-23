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
// Semântica (confirmada no código do contratos — api/saldos + schema):
//   · empenhos.saldo_quantidade/saldo_disponivel somem quando um pedido é
//     criado LÁ, e voltam se cancelar/editar — o contratos continua sendo a
//     fonte da verdade; este sistema só espelha.
//   · empenho ativo = deleted_at nulo E contrato não deletado.
//   · "fornecedor" no contratos = contrato (Contract.name é o nome do
//     fornecedor/razão social da chamada pública).
//
// Emparelhamento (contratos → controle):
//   · fornecedor: nome do contrato == nome do Supplier (maiúsculas/acentos
//     ignorados). Não achou → cria o Supplier (é uma entidade real) com o nº
//     do contrato preenchido.
//   · produto: nome do produto == Product.name OU == algum licitName da
//     licitação (o DE_PARA — produtos do contratos costumam vir com o nome
//     da licitação). Não achou → vai para o relatório "sem produto aqui".
//   · NUNCA mexe em: active, capacity, price2, licitName (ajuste fino local).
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

  const [products, suppliers, licits] = await Promise.all([
    db.product.findMany({ select: { id: true, name: true } }),
    db.supplier.findMany(),
    db.licitation.findMany({ select: { id: true, productId: true, supplierId: true, licitName: true } }),
  ]);

  // dicionário DE_PARA: nome de licitação normalizado → produto local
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
  const supplierByName = new Map<string, string>();
  for (const s of suppliers) supplierByName.set(norm(s.name), s.id);

  const matchProduct = (name: string): string | null =>
    productByName.get(norm(name)) ?? byLicitName.get(norm(name)) ?? null;

  // pareamento (produto local, fornecedor local) → linha do contratos
  interface Plan {
    productId: string; supplierId: string; supplierName: string; supplierNew: boolean;
    saldo: number; saldoRs: number; licitado: number; price: number;
  }
  const plans: Plan[] = [];
  const createdSuppliers: string[] = [];
  const semProdutoAqui: { name: string; fornecedor: string; saldo: number }[] = [];

  for (const r of rows) {
    const pid = matchProduct(r.product_name);
    if (!pid) {
      semProdutoAqui.push({ name: r.product_name, fornecedor: r.contract_name, saldo: num(r.saldo_qtd) });
      continue;
    }
    let sid = supplierByName.get(norm(r.contract_name));
    const supplierNew = sid === undefined;
    if (!sid) {
      const s = await db.supplier.create({
        data: { name: r.contract_name, contractNumber: r.contract_number ?? null },
      });
      sid = s.id;
      supplierByName.set(norm(r.contract_name), s.id);
      createdSuppliers.push(s.name);
    }
    plans.push({
      productId: pid, supplierId: sid, supplierName: r.contract_name, supplierNew,
      saldo: num(r.saldo_qtd), saldoRs: num(r.saldo_rs), licitado: num(r.quantidade_licitada),
      price: num(r.unit_price),
    });
  }

  // aplica: update dos que existem, create dos que não existem — tudo numa
  // transação (ou o espelho muda inteiro, ou não muda)
  const existing = new Map(licits.map((l) => [`${l.productId}|${l.supplierId}`, l.id]));
  const toUpdate: { id: string; saldo: number; saldoRs: number; licitado: number; price: number }[] = [];
  const toCreate: Plan[] = [];
  const changedRows: { product: string; fornecedor: string; de: number; para: number }[] = [];
  const productById = new Map(products.map((p) => [p.id, p.name] as const));

  const current = await db.licitation.findMany({
    where: { id: { in: [...existing.values()] } },
  });
  const currentById = new Map(current.map((c) => [c.id, c] as const));

  for (const p of plans) {
    const key = `${p.productId}|${p.supplierId}`;
    const id = existing.get(key);
    if (id) {
      const licit = currentById.get(id);
      if (!licit) continue;
      const same =
        Math.abs(licit.balance - p.saldo) < 0.001 &&
        Math.abs((licit.balanceMoney ?? -1) - p.saldoRs) < 0.001 &&
        Math.abs((licit.balanceTotal ?? -1) - p.licitado) < 0.001;
      if (same) continue;
      toUpdate.push({ id, saldo: p.saldo, saldoRs: p.saldoRs, licitado: p.licitado, price: p.price });
      if (changedRows.length < 200) {
        changedRows.push({
          product: productById.get(p.productId) ?? "?", fornecedor: p.supplierName,
          de: licit.balance, para: p.saldo,
        });
      }
    } else {
      toCreate.push(p);
    }
  }

  await db.$transaction(async (tx) => {
    await Promise.all(toUpdate.map((u) =>
      tx.licitation.update({
        where: { id: u.id },
        data: {
          balance: u.saldo, balanceMoney: u.saldoRs, balanceTotal: u.licitado,
          ...(u.price > 0 ? { price: u.price } : {}),
        },
      }),
    ));
    if (toCreate.length > 0) {
      await tx.licitation.createMany({
        data: toCreate.map((p) => ({
          productId: p.productId, supplierId: p.supplierId,
          price: p.price > 0 ? p.price : 0,
          balance: p.saldo, balanceMoney: p.saldoRs, balanceTotal: p.licitado,
          active: true,
        })),
      });
    }
  }, { timeout: 30000, maxWait: 15000 });

  // itens locais com licitação ativa que NÃO vieram do contratos (saldo fica
  // como está — podem ser itens de planilha antiga ou contratos encerrados)
  const planKeys = new Set(plans.map((p) => `${p.productId}|${p.supplierId}`));
  const licitFull = await db.licitation.findMany({
    where: { active: true }, include: { product: true, supplier: true },
  });
  const newSupplierIds = new Set(createdSuppliers.length > 0
    ? (await db.supplier.findMany({ where: { name: { in: createdSuppliers } }, select: { id: true } })).map((s) => s.id)
    : []);
  const semSaldoNoContratos = licitFull
    .filter((l) => !planKeys.has(`${l.productId}|${l.supplierId}`) && !newSupplierIds.has(l.supplierId))
    .map((l) => `${l.product.name} — ${l.supplier.name}`)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));

  const summary = {
    at: new Date().toISOString(),
    lidosContratos: rows.length,
    atualizados: toUpdate.length,
    inalterados: plans.length - toUpdate.length - toCreate.length,
    itensCriados: toCreate.length,
    fornecedoresCriados: createdSuppliers,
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
      semProdutoAqui: semProdutoAqui.length, semSaldoNoContratos: semSaldoNoContratos.length,
    },
  });

  return NextResponse.json({ ok: true, ...summary }, { headers: NO_STORE });
}
