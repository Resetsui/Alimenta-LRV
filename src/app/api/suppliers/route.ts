import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { leCorpo, idTexto, corpoRuim } from "@/lib/body";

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
            // v0.44 — Decimal(12,2) do banco vira number (o cliente só
            // conhece number; sem isso o JSON levaria string)
            licitName: l.licitName, price: Number(l.price),
            price2: l.price2 == null ? null : Number(l.price2),
            balance: l.balance, capacity: l.capacity,
            // v0.20 — saldo em R$ (empenhos.saldo_disponivel espelhado do
            // contratos; null = ainda não sincronizado)
            balanceMoney: l.balanceMoney == null ? null : Number(l.balanceMoney),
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
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  // D12 (v0.59): corpo que não é objeto responde 400 em vez de 500
  const b = await leCorpo(req);
  if (!b) return corpoRuim();
  // v0.44 — whitelist como nos demais cadastros (o corpo ia INTEIRO para o
  // create com "as never": qualquer campo estranho entrava no banco)
  const name = typeof b?.name === "string" ? b.name.trim() : "";
  if (!name) return NextResponse.json({ error: "name obrigatório" }, { status: 422 });
  const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const s = await db.supplier.create({
    data: {
      name,
      isAF: Boolean(b.isAF),
      cnpj: clean(b.cnpj),
      email: clean(b.email),
      phone: clean(b.phone),
      contractNumber: clean(b.contractNumber),
      active: b.active === undefined ? true : Boolean(b.active),
    },
  });
  await sign({ userId: me.id, userName: me.name, action: "CREATE", entity: "fornecedor", entityId: s.id, detail: { nome: name } });
  return NextResponse.json({ ok: true, id: s.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  const b = await leCorpo(req);
  if (!b) return corpoRuim();
  // D12 (v0.59): id que não é string não chega ao Prisma (422, não 500)
  const id = idTexto(b.id);
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });

  // v0.54 — o alvo é conferido UMA vez aqui: update em id inexistente
  // estourava P2025 cru (500) em qualquer um dos 3 ramos de baixo (licit,
  // routes, campos simples). 404 amigável como nos demais cadastros.
  const supExists = await db.supplier.findUnique({ where: { id }, select: { id: true } });
  if (!supExists) return NextResponse.json({ error: "Fornecedor não encontrado" }, { status: 404 });

  // item licitado: atualizar saldo/capacidade/preço (sincroniza com contratos quando integrado)
  if (b.licit) {
    const li = b.licit as Record<string, unknown>;
    if (li.id) {
      // v0.43 — grava SÓ os campos que vieram no corpo (whitelist). Antes o
      // update escrevia os 6 campos sempre: um ajuste que não tocou no saldo
      // ainda regravava o saldo DA TELA por cima de um sync rodado depois de
      // o diálogo ter aberto. A tela agora manda só o diff.
      // v0.49 — num() entende vírgula: string "12,5" virava 0 (o parseFloat
      // puro corta no separador) e o saldo zerava sem aviso — trava dura da
      // distribuição. E o data leva o tipo real do Prisma (fim do `as never`).
      const num = (v: unknown): number => {
        if (typeof v === "number") return Number.isFinite(v) ? v : 0;
        if (typeof v === "string") {
          const n = parseFloat(v.trim().replace(",", "."));
          return Number.isFinite(n) ? n : 0;
        }
        return 0;
      };
      const data: Prisma.LicitationUncheckedUpdateInput = {};
      if ("balance" in li) data.balance = num(li.balance);
      if ("capacity" in li) data.capacity = li.capacity == null ? null : num(li.capacity);
      if ("price" in li) data.price = num(li.price);
      if ("price2" in li) data.price2 = li.price2 == null ? null : num(li.price2);
      if ("licitName" in li) data.licitName = li.licitName == null ? null : String(li.licitName);
      if ("active" in li) data.active = li.active === true;
      if (Object.keys(data).length > 0) {
        await db.licitation.update({ where: { id: li.id as string }, data });
        await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "item licitado", entityId: li.id as string, detail: data });
      }
      return NextResponse.json({ ok: true });
    }
    // v0.54 — b.licit SEM id caía no fall-through silencioso: a requisição
    // descia para os ramos de baixo e gravava campos de FORNECEDOR com um
    // corpo pensado para item licitado (nada acontecia de útil, e sem nenhum
    // erro). Agora é 422 explícito — o diálogo de item licitado sem id é
    // estado de tela inválido.
    return NextResponse.json({ error: "Ajuste de item licitado sem id — reabra o diálogo" }, { status: 422 });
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

  // v0.44 — whitelist no PATCH simples também (antes "rest as never":
  // qualquer campo do corpo virava coluna). Só o que a tela manda: contrato
  // nº inline, switch ativo, e os campos do diálogo que não passam pelo PUT.
  const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const data: Record<string, unknown> = {};
  if (typeof b.name === "string" && b.name.trim()) data.name = b.name.trim();
  if ("isAF" in b) data.isAF = Boolean(b.isAF);
  if ("active" in b) data.active = Boolean(b.active);
  for (const k of ["cnpj", "email", "phone", "contractNumber"] as const) {
    if (k in b) data[k] = clean(b[k]);
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "Nada para atualizar" }, { status: 422 });
  }
  const s = await db.supplier.update({ where: { id }, data });
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "fornecedor", entityId: id, detail: { ...data } });
  return NextResponse.json({ ok: true, active: s.active });
}

// edição completa do fornecedor (v0.14): nome, CNPJ, e-mail, telefone,
// contrato e AF — campos com whitelist (nada de campo estranho passar).
// O nome é obrigatório: fornecedor sem nome quebra pedidos e impressos.
export async function PUT(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  const b = await leCorpo(req);
  if (!b) return corpoRuim();
  // D12 (v0.59): id que não é string não chega ao Prisma (422, não 500)
  const id = idTexto(b.id);
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name) return NextResponse.json({ error: "Nome do fornecedor obrigatório" }, { status: 422 });
  // v0.54 — mesmo 404 do PATCH: PUT em id inexistente estourava P2025 (500)
  const putTarget = await db.supplier.findUnique({ where: { id }, select: { id: true } });
  if (!putTarget) return NextResponse.json({ error: "Fornecedor não encontrado" }, { status: 404 });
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
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  const b = await leCorpo(req);
  if (!b) return corpoRuim();
  // D12 (v0.59): id que não é string não chega ao Prisma (422, não 500)
  const id = idTexto(b.id);
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const s = await db.supplier.findUnique({ where: { id } });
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
