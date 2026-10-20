import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { fmtBR } from "@/lib/calendar";

// /api/orders — pedidos por fornecedor (A4) com versões REV
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const orders = await db.supplierOrder.findMany({
    where: { weekId },
    include: { supplier: true },
    orderBy: { version: "asc" },
  });
  const items = await db.supplierOrderItem.findMany({
    where: { orderId: { in: orders.map((o) => o.id) } },
  });
  const productIds = [...new Set(items.map((i) => i.productId))];
  const schoolIds = [...new Set(items.map((i) => i.schoolId))];
  const products = await db.product.findMany({ where: { id: { in: productIds } } });
  const schools = await db.school.findMany({ where: { id: { in: schoolIds } }, orderBy: { name: "asc" } });

  const prodById = new Map(products.map((p) => [p.id, p]));
  const schoolById = new Map(schools.map((s) => [s.id, s]));

  // agrupar por fornecedor, mantendo apenas a MAIOR versão (a atual; anteriores = histórico REV)
  const bySupplier = new Map<string, {
    supplier: { id: string; name: string; isAF: boolean; email: string | null; phone: string | null; contractNumber: string | null };
    version: number; generatedAt: string;
    rows: { productId: string; product: string; licitName: string | null; unit: string; perSchool: { schoolId: string; school: string; quantity: number }[]; total: number }[];
  }>();
  for (const o of orders) {
    const cur = bySupplier.get(o.supplierId);
    if (!cur || o.version > cur.version) {
      const myItems = items.filter((i) => i.orderId === o.id);
      const byProduct = new Map<string, { schoolId: string; quantity: number }[]>();
      for (const i of myItems) {
        const arr = byProduct.get(i.productId) ?? [];
        arr.push({ schoolId: i.schoolId, quantity: i.quantity });
        byProduct.set(i.productId, arr);
      }
      const licits = await db.licitation.findMany({
        where: { productId: { in: [...byProduct.keys()] }, supplierId: o.supplierId, active: true },
      });
      const licitByProduct = new Map(licits.map((l) => [l.productId, l.licitName]));
      const rows = [...byProduct.entries()]
        .map(([pid, list]) => {
          const p = prodById.get(pid);
          const perSchool = list
            .map((x) => ({ schoolId: x.schoolId, school: schoolById.get(x.schoolId)?.name ?? "?", quantity: x.quantity }))
            .sort((a, b) => a.school.localeCompare(b.school));
          return {
            productId: pid, product: p?.name ?? "?", licitName: licitByProduct.get(pid) ?? null,
            unit: p?.unit ?? "un", perSchool, total: list.reduce((s, x) => s + x.quantity, 0),
          };
        })
        .sort((a, b) => (a.licitName ?? a.product).localeCompare(b.licitName ?? b.product));
      bySupplier.set(o.supplierId, {
        supplier: { id: o.supplierId, name: o.supplier.name, isAF: o.supplier.isAF, email: o.supplier.email, phone: o.supplier.phone, contractNumber: o.supplier.contractNumber },
        version: o.version, generatedAt: o.generatedAt.toISOString(), rows,
      });
    }
  }

  return NextResponse.json({
    week: {
      id: week.id, label: `Semana ${fmtBR(week.startDate)}`,
      delivery: week.deliveryDate ?? week.startDate, status: week.status,
    },
    orders: [...bySupplier.values()].sort((a, b) => a.supplier.name.localeCompare(b.supplier.name)),
    schools: schools.map((s) => ({ id: s.id, name: s.name })),
  });
}
