import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";

// /api/suppliers — fornecedores + itens licitados (espelho do contratos; travado no saldo)
// GET traz usage (contagem de histórico) por fornecedor — v0.16: o diálogo de
// exclusão decide com isso, igual escolas e produtos.
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const [suppliers, licits, orderCnt, fitCnt] = await Promise.all([
    db.supplier.findMany({ orderBy: { name: "asc" } }),
    db.licitation.findMany({ include: { product: true } }),
    db.supplierOrder.groupBy({ by: ["supplierId"], _count: { _all: true } }),
    db.fit.groupBy({ by: ["supplierId"], _count: { _all: true } }),
  ]);
  const orderBySupplier = new Map(orderCnt.map((r) => [r.supplierId, r._count._all]));
  const fitBySupplier = new Map(fitCnt.map((r) => [r.supplierId, r._count._all]));
  const bySupplier = new Map<string, typeof licits>();
  for (const l of licits) {
    const arr = bySupplier.get(l.supplierId) ?? [];
    arr.push(l);
    bySupplier.set(l.supplierId, arr);
  }
  return NextResponse.json({
    suppliers: suppliers.map((s) => {
      const mine = bySupplier.get(s.id) ?? [];
      const orders = orderBySupplier.get(s.id) ?? 0;
      const fits = fitBySupplier.get(s.id) ?? 0;
      return {
        ...s,
        usage: { licits: mine.length, orders, fits, total: mine.length + orders + fits },
        licitations: [...mine]
          .sort((a, b) => a.product.name.localeCompare(b.product.name))
          .map((l) => ({
            id: l.id, productId: l.productId, product: l.product.name, unit: l.product.unit,
            licitName: l.licitName, price: l.price, price2: l.price2, balance: l.balance, capacity: l.capacity,
            // v0.20 — saldo em R$ (empenhos.saldo_disponivel espelhado do
            // contratos; null = ainda não sincronizado)
            balanceMoney: l.balanceMoney,
            // v0.42 — estocável ou perecível: o diálogo de pedido extra usa
            // para o modo estocável (só itens de CD) filtrar a lista
            active: l.active,
            isStockable: l.product.isStockable,
          })),
      };
    }),
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as Record<string, unknown>;
  if (!b?.name) return NextResponse.json({ error: "name obrigatório" }, { status: 422 });
  const s = await db.supplier.create({ data: b as never });
  await sign({ userId: me.id, userName: me.name, action: "CREATE", entity: "fornecedor", entityId: s.id, detail: { nome: b.name } });
  return NextResponse.json({ ok: true, id: s.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as Record<string, unknown>;
  if (!b?.id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const { id, ...rest } = b as { id: string };

  // item licitado: atualizar saldo/capacidade/preço (sincroniza com contratos quando integrado)
  if (b.licit) {
    const li = b.licit as Record<string, unknown>;
    if (li.id) {
      await db.licitation.update({
        where: { id: li.id as string },
        data: {
          balance: li.balance as number, capacity: (li.capacity ?? null) as number | null,
          price: li.price as number, price2: (li.price2 ?? null) as number | null,
          licitName: (li.licitName ?? null) as string | null,
          active: li.active as boolean,
        } as never,
      });
      await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "item licitado", entityId: li.id as string, detail: { ...li } });
      return NextResponse.json({ ok: true });
    }
  }

  // v0.27 — rotas de impressão do pedido (ferramenta da aba Impressos, só
  // admin): [{ id, name, schools: [schoolId], products: [productId] }] —
  // lista vazia em schools/products = TODOS. O impresso reparte o pedido:
  // 1 bloco por rota (página própria no mesmo documento) e o que não casa
  // nenhuma rota fica na página padrão, como sempre saiu. Whitelist de
  // shape: nada de campo estranho indo para o Json; rotas sem NENHUM filtro
  // casariam com o pedido inteiro — recusadas.
  if (b.routes !== undefined) {
    const raw = b.routes as unknown;
    if (!Array.isArray(raw)) return NextResponse.json({ error: "routes deve ser um array" }, { status: 422 });
    if (raw.length > 12) return NextResponse.json({ error: "Máximo de 12 rotas por fornecedor" }, { status: 422 });
    const seen = new Set<string>();
    const clean: { id: string; name: string; schools: string[]; products: string[] }[] = [];
    for (const r0 of raw) {
      const r = (r0 ?? {}) as Record<string, unknown>;
      const name = typeof r.name === "string" ? r.name.trim() : "";
      if (!name) return NextResponse.json({ error: "Toda rota precisa de um nome" }, { status: 422 });
      const schools = Array.isArray(r.schools)
        ? r.schools.filter((x): x is string => typeof x === "string" && x.length > 0)
        : null;
      const products = Array.isArray(r.products)
        ? r.products.filter((x): x is string => typeof x === "string" && x.length > 0)
        : null;
      if (!schools || !products) {
        return NextResponse.json({ error: `Rota "${name}": listas de unidades/produtos inválidas` }, { status: 422 });
      }
      if (schools.length === 0 && products.length === 0) {
        return NextResponse.json({ error: `A rota "${name}" precisa de pelo menos 1 unidade ou 1 produto — senão ela casaria com o pedido inteiro` }, { status: 422 });
      }
      const id = typeof r.id === "string" && r.id ? r.id : crypto.randomUUID();
      if (seen.has(id)) return NextResponse.json({ error: `Rota repetida: "${name}"` }, { status: 422 });
      seen.add(id);
      clean.push({ id, name, schools, products });
    }
    const s = await db.supplier.update({ where: { id }, data: { routes: clean } });
    await sign({
      userId: me.id, userName: me.name, action: "UPDATE", entity: "rotas de fornecedor", entityId: id,
      detail: { fornecedor: s.name, rotas: clean.map((r) => `${r.name} — ${r.schools.length || "todas as"} un. × ${r.products.length || "todos os"} prod.`) },
    });
    return NextResponse.json({ ok: true });
  }

  const s = await db.supplier.update({ where: { id }, data: rest as never });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "fornecedor", entityId: id, detail: { ...rest } });
  return NextResponse.json({ ok: true, active: s.active });
}

// edição completa do fornecedor (v0.14): nome, CNPJ, e-mail, telefone,
// contrato e AF — campos com whitelist (nada de campo estranho passar).
// O nome é obrigatório: fornecedor sem nome quebra pedidos e impressos.
export async function PUT(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as Record<string, unknown>;
  const id = String(b?.id ?? "");
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name) return NextResponse.json({ error: "Nome do fornecedor obrigatório" }, { status: 422 });
  const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const s = await db.supplier.update({
    where: { id },
    data: {
      name,
      isAF: Boolean(b.isAF),
      cnpj: clean(b.cnpj),
      email: clean(b.email),
      phone: clean(b.phone),
      contractNumber: clean(b.contractNumber),
      active: b.active === undefined ? undefined : Boolean(b.active),
    },
  });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "fornecedor", entityId: id, detail: { nome: name, cnpj: clean(b.cnpj), email: clean(b.email), telefone: clean(b.phone), contrato: clean(b.contractNumber) } });
  return NextResponse.json({ ok: true, active: s.active });
}

// exclusão de fornecedor com verificação de histórico (v0.16) — mesmo
// princípio de escolas, produtos e usuários:
//   · SEM histórico (nenhum item licitado, pedido ou encaixe) → exclui de vez;
//   · COM histórico → INATIVA o fornecedor E os itens licitados dele (saem da
//     distribuição, da checagem de fechamento e da grade de lançamento) sem
//     tocar nos pedidos/encaixes antigos — o histórico é a memória do sistema.
//     Para reativar: editar o fornecedor e religar os itens um a um.
export async function DELETE(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });
  const b = await req.json() as { id?: string };
  if (!b?.id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const s = await db.supplier.findUnique({ where: { id: b.id } });
  if (!s) return NextResponse.json({ error: "Fornecedor não encontrado" }, { status: 404 });
  const [licits, orders, fits] = await Promise.all([
    db.licitation.count({ where: { supplierId: s.id } }),
    db.supplierOrder.count({ where: { supplierId: s.id } }),
    db.fit.count({ where: { supplierId: s.id } }),
  ]);
  const total = licits + orders + fits;
  if (total > 0) {
    await db.$transaction([
      db.supplier.update({ where: { id: s.id }, data: { active: false } }),
      db.licitation.updateMany({ where: { supplierId: s.id }, data: { active: false } }),
    ]);
    await sign({
      userId: me.id, userName: me.name, action: "DELETE", entity: "fornecedor", entityId: s.id,
      detail: { nome: s.name, modo: "inativado (com histórico)", itensLicitadosDesativados: licits, pedidos: orders, encaixes: fits },
    });
    return NextResponse.json({ ok: true, deactivated: true, usage: { licits, orders, fits, total } });
  }
  await db.supplier.delete({ where: { id: s.id } });
  await sign({ userId: me.id, userName: me.name, action: "DELETE", entity: "fornecedor", entityId: s.id, detail: { nome: s.name, modo: "excluído (sem histórico)" } });
  return NextResponse.json({ ok: true, deactivated: false });
}
