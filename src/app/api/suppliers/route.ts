import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";

// /api/suppliers — fornecedores + itens licitados (espelho do contratos; travado no saldo)
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const suppliers = await db.supplier.findMany({ orderBy: { name: "asc" } });
  const licits = await db.licitation.findMany({ include: { product: true } });
  const bySupplier = new Map<string, typeof licits>();
  for (const l of licits) {
    const arr = bySupplier.get(l.supplierId) ?? [];
    arr.push(l);
    bySupplier.set(l.supplierId, arr);
  }
  return NextResponse.json({
    suppliers: suppliers.map((s) => ({
      ...s,
      licitations: (bySupplier.get(s.id) ?? [])
        .sort((a, b) => a.product.name.localeCompare(b.product.name))
        .map((l) => ({
          id: l.id, productId: l.productId, product: l.product.name, unit: l.product.unit,
          licitName: l.licitName, price: l.price, price2: l.price2, balance: l.balance, capacity: l.capacity,
          active: l.active,
        })),
    })),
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
