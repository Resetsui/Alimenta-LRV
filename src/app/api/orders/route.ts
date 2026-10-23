import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { fmtBR } from "@/lib/calendar";

// /api/orders — pedidos por fornecedor (A4) com versões REV + pedidos EXTRA
// GET: pedidos semanais (matriz escolas) e extras (lista de itens) separados;
//      escolas vêm com a fase para a impressão ordenar Creche→Infantil→Regular
//      →Integral→Interior→Produção (a ordem que a rede usa nos documentos).
// POST: action "extra" — pedido extra de fornecedor fora do ciclo semanal,
//      com destino obrigatório (CD e/ou escola/unidade que vai receber).

// ordem das fases nos documentos da rede (igual ao PHASE_ORDER do lib/phases)
const PHASE_SEQ: Record<string, number> = { CRECHE: 0, INFANTIL: 1, REGULAR: 2, INTEGRAL: 3, INTERIOR: 4, PRODUCAO: 5 };
const phaseRank = (phase: string | null | undefined) => PHASE_SEQ[phase ?? ""] ?? 2; // legacy FUNDAMENTAL → Regular

export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const orders = await db.supplierOrder.findMany({
    where: { weekId, isExtra: false },
    include: { supplier: true },
    orderBy: { version: "asc" },
  });
  const extraOrders = await db.supplierOrder.findMany({
    where: { weekId, isExtra: true },
    include: { supplier: true },
    orderBy: { generatedAt: "desc" },
  });

  // v0.17 — TODOS os itens (semanais + extras) em 1 consulta, agrupados por
  // pedido em memória (antes: itens semanais numa tacada, mas licits com 1
  // consulta POR pedido dentro do loop — N+1 que crescia a cada fornecedor)
  const allOrderIds = [...orders, ...extraOrders].map((o) => o.id);
  const items = allOrderIds.length
    ? await db.supplierOrderItem.findMany({ where: { orderId: { in: allOrderIds } } })
    : [];
  const itemsByOrder = new Map<string, typeof items>();
  for (const i of items) {
    const arr = itemsByOrder.get(i.orderId) ?? [];
    arr.push(i);
    itemsByOrder.set(i.orderId, arr);
  }
  const productIds = [...new Set(items.map((i) => i.productId))];
  const schoolIds = [...new Set(items.map((i) => i.schoolId ?? ""))].filter(Boolean);
  const [products, schools, licits] = await Promise.all([
    // (findMany com in: [] devolve [] — sem ternário, a tipagem fica limpa)
    db.product.findMany({ where: { id: { in: productIds } } }),
    db.school.findMany({ where: { id: { in: schoolIds } } }),
    // v0.17 — itens licitados de TODOS os produtos de uma vez, indexados por
    // fornecedor|produto (a mesma informação que era buscada pedido a pedido)
    // v0.20 — price junto: o pedido de CADA fornecedor sai com O preço dele
    // (mesmo produto com 2 fornecedores = 2 valores diferentes)
    db.licitation.findMany({
      where: { productId: { in: productIds }, active: true },
      select: { supplierId: true, productId: true, licitName: true, price: true },
    }),
  ]);

  const prodById = new Map(products.map((p) => [p.id, p]));
  const schoolById = new Map(schools.map((s) => [s.id, s]));
  const licitBy = new Map(licits.map((l) => [`${l.supplierId}|${l.productId}`, l]));
  const licitNameOf = (supplierId: string, productId: string) => licitBy.get(`${supplierId}|${productId}`)?.licitName ?? null;
  // preço licitado DESTE fornecedor para o produto (0 = sem preço cadastrado)
  const priceOf = (supplierId: string, productId: string) => licitBy.get(`${supplierId}|${productId}`)?.price ?? 0;

  // agrupar por fornecedor, mantendo apenas a MAIOR versão (a atual; anteriores = histórico REV)
  const bySupplier = new Map<string, {
    supplier: { id: string; name: string; isAF: boolean; email: string | null; phone: string | null; contractNumber: string | null };
    version: number; generatedAt: string;
    rows: { productId: string; product: string; licitName: string | null; unit: string; price: number; perSchool: { schoolId: string; school: string; phase: string | null; quantity: number }[]; total: number; value: number }[];
    totalValue: number;
  }>();
  for (const o of orders) {
    const cur = bySupplier.get(o.supplierId);
    if (!cur || o.version > cur.version) {
      const myItems = itemsByOrder.get(o.id) ?? [];
      const byProduct = new Map<string, { schoolId: string; quantity: number }[]>();
      for (const i of myItems) {
        const arr = byProduct.get(i.productId) ?? [];
        arr.push({ schoolId: i.schoolId ?? "", quantity: i.quantity });
        byProduct.set(i.productId, arr);
      }
      const rows = [...byProduct.entries()]
        .map(([pid, list]) => {
          const p = prodById.get(pid);
          const total = list.reduce((s, x) => s + x.quantity, 0);
          // v0.20 — preço e valor DESTE fornecedor (0 quando não cadastrado;
          // o impresso mostra "—" e não entra no total)
          const price = priceOf(o.supplierId, pid);
          const value = price > 0 ? price * total : 0;
          const perSchool = list
            .map((x) => ({
              schoolId: x.schoolId,
              school: schoolById.get(x.schoolId)?.name ?? "?",
              phase: schoolById.get(x.schoolId)?.phase ?? null,
              quantity: x.quantity,
            }))
            .sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase) || a.school.localeCompare(b.school));
          return {
            productId: pid, product: p?.name ?? "?", licitName: licitNameOf(o.supplierId, pid),
            unit: p?.unit ?? "un", price, perSchool, total, value,
          };
        })
        .sort((a, b) => (a.licitName ?? a.product).localeCompare(b.licitName ?? b.product));
      bySupplier.set(o.supplierId, {
        supplier: { id: o.supplierId, name: o.supplier.name, isAF: o.supplier.isAF, email: o.supplier.email, phone: o.supplier.phone, contractNumber: o.supplier.contractNumber },
        version: o.version, generatedAt: o.generatedAt.toISOString(), rows,
        totalValue: rows.reduce((s, r) => s + r.value, 0),
      });
    }
  }

  // pedidos EXTRA (fora do ciclo) — lista de itens sem matriz por escola
  // v0.20 — price/value por item + totalValue (mesma regra do pedido semanal)
  const extras: {
    id: string; reason: string | null; destination: string | null; generatedAt: string;
    supplier: { id: string; name: string; isAF: boolean; phone: string | null; contractNumber: string | null };
    items: { productId: string; product: string; licitName: string | null; licitCode: string | null; unit: string; quantity: number; price: number; value: number }[];
    totalValue: number;
  }[] = [];
  for (const o of extraOrders) {
    const myItems = itemsByOrder.get(o.id) ?? [];
    const items = myItems
      .map((i) => {
        const price = priceOf(o.supplierId, i.productId);
        return {
          productId: i.productId,
          product: prodById.get(i.productId)?.name ?? "?",
          licitName: licitNameOf(o.supplierId, i.productId),
          licitCode: prodById.get(i.productId)?.licitCode ?? null,
          unit: i.unit, quantity: i.quantity,
          price, value: price > 0 ? price * i.quantity : 0,
        };
      })
      .sort((a, b) => (a.licitName ?? a.product).localeCompare(b.licitName ?? b.product));
    extras.push({
      id: o.id, reason: o.reason, destination: o.destination, generatedAt: o.generatedAt.toISOString(),
      supplier: { id: o.supplier.id, name: o.supplier.name, isAF: o.supplier.isAF, phone: o.supplier.phone, contractNumber: o.supplier.contractNumber },
      items,
      totalValue: items.reduce((s, i) => s + i.value, 0),
    });
  }

  return NextResponse.json({
    week: {
      id: week.id, label: `Semana ${fmtBR(week.startDate)}`,
      delivery: week.deliveryDate ?? week.startDate, status: week.status,
    },
    orders: [...bySupplier.values()].sort((a, b) => a.supplier.name.localeCompare(b.supplier.name)),
    extras,
    schools: schools
      .map((s) => ({ id: s.id, name: s.name, phase: s.phase }))
      .sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase) || a.name.localeCompare(b.name)),
  });
}

// POST — pedido extra de fornecedor (fora do ciclo semanal, com motivo)
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const b = await req.json() as {
    action?: string; weekId?: string; supplierId?: string;
    items?: { productId: string; quantity: number }[]; reason?: string;
    cd?: boolean; schoolIds?: string[];
  };
  if (b?.action !== "extra" || !b.weekId || !b.supplierId || !Array.isArray(b.items)) {
    return NextResponse.json({ error: "action=extra, weekId, supplierId e items obrigatórios" }, { status: 422 });
  }
  const week = await db.week.findUnique({ where: { id: b.weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
  const supplier = await db.supplier.findUnique({ where: { id: b.supplierId } });
  if (!supplier) return NextResponse.json({ error: "Fornecedor inexistente" }, { status: 404 });
  // v0.16 — fornecedor inativado (com histórico) não recebe pedido novo
  if (!supplier.active) return NextResponse.json({ error: "Fornecedor inativo — reative antes de pedir extra" }, { status: 422 });

  const reason = String(b.reason ?? "").trim();
  if (reason.length < 3) return NextResponse.json({ error: "Descreva o motivo (mínimo 3 letras)" }, { status: 422 });

  // destino obrigatório: quem vai receber o pedido extra — o CD (reposição
  // de estoque) e/ou 1 ou mais escolas/unidades. Os nomes são resolvidos e
  // congelados AQUI (texto estável no documento e na auditoria).
  const schoolIds = [...new Set((Array.isArray(b.schoolIds) ? b.schoolIds : []).map(String).filter(Boolean))];
  const cd = b.cd === true;
  if (!cd && schoolIds.length === 0) {
    return NextResponse.json({ error: "Informe o destino — marque o CD ou pelo menos 1 escola/unidade" }, { status: 422 });
  }
  const destSchools = schoolIds.length
    ? (await db.school.findMany({ where: { id: { in: schoolIds } } }))
        .sort((a, c) => phaseRank(a.phase) - phaseRank(c.phase) || a.name.localeCompare(c.name))
    : [];
  if (destSchools.length !== schoolIds.length) {
    return NextResponse.json({ error: "Escola/unidade de destino inexistente" }, { status: 422 });
  }
  const destination = [
    ...(cd ? ["CD — reposição de estoque"] : []),
    ...destSchools.map((s) => s.name),
  ].join(" · ");

  const wanted = b.items
    .map((i) => ({ productId: String(i.productId), quantity: Number(i.quantity) }))
    .filter((i) => i.quantity > 0);
  if (wanted.length === 0) return NextResponse.json({ error: "Acrescente pelo menos 1 item" }, { status: 422 });
  const prods = await db.product.findMany({ where: { id: { in: wanted.map((i) => i.productId) }, active: true } });
  if (prods.length !== new Set(wanted.map((i) => i.productId)).size) {
    return NextResponse.json({ error: "Produto inexistente ou inativo" }, { status: 422 });
  }

  // versão única por (semana, fornecedor): maior versão entre TODAS as ordens
  // (semanais e extras — o unique do schema não distingue)
  const last = await db.supplierOrder.findFirst({
    where: { weekId: b.weekId, supplierId: b.supplierId },
    orderBy: { version: "desc" },
  });
  // v0.17 — pedido + itens em UMA transação com createMany (antes: 1 insert
  // por item; uma queda no meio deixava o pedido criado SEM os itens dele)
  const wkId = b.weekId;   // string (guard acima) — narrowing não atravessa
  const supId = b.supplierId; // o callback da transação
  const order = await db.$transaction(async (tx) => {
    const created = await tx.supplierOrder.create({
      data: { weekId: wkId, supplierId: supId, version: (last?.version ?? 0) + 1, isExtra: true, reason, destination, createdBy: me.id },
    });
    await tx.supplierOrderItem.createMany({
      data: wanted.map((it) => ({
        orderId: created.id, productId: it.productId, schoolId: null, quantity: it.quantity,
        unit: prods.find((x) => x.id === it.productId)!.unit,
      })),
    });
    return created;
  }, { timeout: 30000, maxWait: 15000 });
  await sign({
    userId: me.id, userName: me.name, action: "CREATE", entity: "pedido extra", entityId: order.id,
    detail: { fornecedor: supplier.name, itens: wanted.length, motivo: reason, destino: destination },
  });
  return NextResponse.json({ ok: true, id: order.id });
}
