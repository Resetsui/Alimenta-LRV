import { db } from "./db";
import { sign } from "./audit";

// ─────────────────────────────────────────────────────────────────────────────
// LRV Alimenta — Motor de distribuição (perecíveis)
//
// Regras do blueprint:
//   1. Escola NUNCA é quebrada em 2 fornecedores (encaixe por escola inteira)
//   2. Rodízio: a escola que saiu com o fornecedor A na última semana sai com B
//      (histórico real de Fits; nunca "a mesma escola sempre no mesmo")
//   3. Cota por fornecedor = min(capacidade informada, saldo empenhado disponível)
//      — TRAVA DURA no saldo: a cota nunca passa do disponível para pedir
//   4. Default equilibrado; admin ajusta cota/troca escola na prévia; confirma
// ─────────────────────────────────────────────────────────────────────────────

export interface FitPlanSchool { schoolId: string; schoolName: string; quantity: number; supplierKey: number; manual: boolean }
export interface FitPlanSupplier {
  licitId: string; supplierId: string; supplierName: string; licitName: string | null;
  unit: string; balance: number; balanceTotal: number | null; capacity: number | null;
  quota: number; // cota efetiva (editável) — validada ≤ balance no servidor
  used: number; over: boolean;
}
export interface FitPlanProduct {
  productId: string; productName: string; unit: string; total: number;
  category: string; suppliers: FitPlanSupplier[]; schools: FitPlanSchool[];
  overflow: number; // quanto estourou as cotas (aviso, não trava de escola)
}

// Sugere o plano completo da semana (chamado pela tela de distribuição)
export async function suggestPlan(weekId: string): Promise<FitPlanProduct[]> {
  const entries = await db.weekEntry.findMany({
    where: { weekId, product: { isStockable: false } },
    include: { product: true, school: true },
  });
  if (entries.length === 0) return [];

  // total por produto
  const byProduct = new Map<string, typeof entries>();
  for (const e of entries) {
    const arr = byProduct.get(e.productId) ?? [];
    arr.push(e);
    byProduct.set(e.productId, arr);
  }

  // histórico de rodízio: último fornecedor por (produto, escola) em semanas anteriores
  const productIds = [...byProduct.keys()];
  const week = await db.week.findUnique({ where: { id: weekId } });
  const pastFits = week
    ? await db.fit.findMany({ where: { week: { yearId: week.yearId, startDate: { lt: week.startDate } } }, include: { week: true } })
    : [];
  const lastSupplier = new Map<string, string>(); // `${productId}:${schoolId}` -> supplierId
  for (const f of pastFits.sort((a, b) => a.week.startDate.getTime() - b.week.startDate.getTime())) {
    lastSupplier.set(`${f.productId}:${f.schoolId}`, f.supplierId);
  }

  const plans: FitPlanProduct[] = [];
  for (const [productId, list] of byProduct) {
    const product = list[0].product;
    const licits = await db.licitation.findMany({
      where: { productId, active: true },
      include: { supplier: true },
      orderBy: { supplier: { name: "asc" } },
    });
    if (licits.length === 0) {
      // sem licitação ativa: fornecedor único "—", só para visualizar (não gera pedido)
      plans.push({
        productId, productName: product.name, unit: product.unit,
        total: list.reduce((s, e) => s + e.quantity, 0),
        category: product.category,
        suppliers: [], schools: [], overflow: 0,
      });
      continue;
    }

    const suppliers: FitPlanSupplier[] = licits.map((l) => {
      const quota = Math.min(l.capacity ?? Infinity, l.balance);
      return {
        licitId: l.id, supplierId: l.supplierId, supplierName: l.supplier.name,
        licitName: l.licitName, unit: product.unit, balance: l.balance,
        balanceTotal: l.balanceTotal, capacity: l.capacity,
        quota: Number.isFinite(quota) ? quota : l.balance,
        used: 0, over: false,
      };
    });

    // escolas em ordem alfabética, quantidade decrescente (empate alfabético)
    const schools = list
      .map((e) => ({ schoolId: e.schoolId, schoolName: e.school.name, quantity: e.quantity }))
      .sort((a, b) => b.quantity - a.quantity || a.schoolName.localeCompare(b.schoolName));

    const fits: FitPlanSchool[] = [];
    for (const s of schools) {
      const last = lastSupplier.get(`${productId}:${s.schoolId}`);
      let best = -1;
      let bestUsed = Infinity;
      let bestRoom = -1;
      // 1ª passada: quem tem folga e não é o último da escola
      suppliers.forEach((sp, i) => {
        if (i === -1) return;
        const room = sp.quota - sp.used;
        if (room >= s.quantity && sp.supplierId !== last) {
          if (sp.used < bestUsed || (sp.used === bestUsed && room > bestRoom)) { best = i; bestUsed = sp.used; bestRoom = room; }
        }
      });
      // 2ª passada: quem tem folga (mesmo sendo o último)
      if (best === -1) {
        suppliers.forEach((sp, i) => {
          const room = sp.quota - sp.used;
          if (room >= s.quantity) {
            if (sp.used < bestUsed || (sp.used === bestUsed && room > bestRoom)) { best = i; bestUsed = sp.used; bestRoom = room; }
          }
        });
      }
      // 3ª passada: ninguém tem folga total — o de maior folga restante (escola entra inteira; cota estoura com aviso)
      if (best === -1) {
        suppliers.forEach((sp, i) => {
          const room = sp.quota - sp.used;
          if (room > bestRoom) { best = i; bestRoom = room; }
        });
        if (best >= 0) suppliers[best].over = true;
      }
      if (best === -1) best = 0; // salvaguarda (não deveria ocorrer: suppliers ≥ 1)
      const sp = suppliers[best];
      sp.used += s.quantity;
      fits.push({ ...s, supplierKey: best, manual: false });
    }

    const total = schools.reduce((s, e) => s + e.quantity, 0);
    const overflow = suppliers.reduce((s, sp) => s + Math.max(0, sp.used - sp.quota), 0);
    plans.push({
      productId, productName: product.name, unit: product.unit, total,
      category: product.category, suppliers, schools: fits, overflow,
    });
  }
  return plans;
}

export interface ApplyFitPlan {
  productId: string;
  suppliers: { licitId: string; quota: number }[]; // cota final editada
  schools: { schoolId: string; quantity: number; supplierId: string; manual: boolean }[];
}

// Confirma o plano editado: salva Fits, pedidos (REV) e guias de estocáveis
export async function applyPlan(weekId: string, plans: ApplyFitPlan[], userName: string, userId: string): Promise<{ orders: number; guides: number }> {
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) throw new Error("Semana inexistente");

  // TRAVA DURA: cota ≤ saldo licitado
  for (const p of plans) {
    for (const s of p.suppliers) {
      const licit = await db.licitation.findUnique({ where: { id: s.licitId } });
      if (!licit) continue;
      if (s.quota > licit.balance + 0.001) {
        throw new Error(`Cota (${s.quota}) acima do saldo licitado (${licit.balance}) — ajuste antes de confirmar`);
      }
    }
  }

  // Re-distribuição limpa o anterior (a semana ainda não despachou — garantido pela UI/rota)
  await db.fit.deleteMany({ where: { weekId } });

  for (const p of plans) {
    for (const s of p.schools) {
      if (!s.quantity || s.quantity <= 0) continue;
      await db.fit.create({
        data: { weekId, productId: p.productId, schoolId: s.schoolId, supplierId: s.supplierId, quantity: s.quantity, manual: s.manual },
      });
    }
  }

  // Pedidos por fornecedor — nova versão (REV)
  const fits = await db.fit.findMany({ where: { weekId }, include: { product: true } });
  const bySupplier = new Map<string, typeof fits>();
  for (const f of fits) {
    const arr = bySupplier.get(f.supplierId) ?? [];
    arr.push(f);
    bySupplier.set(f.supplierId, arr);
  }
  let orders = 0;
  for (const [supplierId, list] of bySupplier) {
    const last = await db.supplierOrder.findFirst({
      where: { weekId, supplierId },
      orderBy: { version: "desc" },
    });
    const order = await db.supplierOrder.create({
      data: { weekId, supplierId, version: (last?.version ?? 0) + 1, createdBy: userId },
    });
    orders++;
    for (const f of list) {
      await db.supplierOrderItem.create({
        data: { orderId: order.id, productId: f.productId, schoolId: f.schoolId, quantity: f.quantity, unit: f.product.unit },
      });
    }
  }

  // Guias de estocáveis (CD) — só se não existirem ainda
  const existingGuides = await db.dispatchGuide.count({ where: { weekId } });
  let guides = 0;
  if (existingGuides === 0) {
    const stockEntries = await db.weekEntry.findMany({
      where: { weekId, product: { isStockable: true } },
      include: { school: true, product: true },
      orderBy: { school: { name: "asc" } },
    });
    const bySchool = new Map<string, typeof stockEntries>();
    for (const e of stockEntries) {
      const arr = bySchool.get(e.schoolId) ?? [];
      arr.push(e);
      bySchool.set(e.schoolId, arr);
    }
    const schools = await db.school.findMany({ orderBy: { name: "asc" } });
    let num = 0;
    for (const s of schools) {
      const list = bySchool.get(s.id);
      if (!list?.length) continue;
      const guide = await db.dispatchGuide.create({
        data: { weekId, schoolId: s.id, number: ++num, route: s.route ?? null },
      });
      guides++;
      for (const e of list) {
        await db.dispatchGuideItem.create({
          data: { guideId: guide.id, productId: e.productId, quantity: e.quantity, unit: e.product.unit },
        });
      }
    }
  }

  await sign({
    userId, userName, action: "DISTRIBUIR", entity: "semana", entityId: weekId,
    detail: { produtos: plans.length, pedidos: orders, guias: guides },
  });

  // Semana avança para ENVIADA (pedidos enviados aos fornecedores)
  if (week.status !== "ENVIADA") {
    await db.week.update({ where: { id: weekId }, data: { status: "ENVIADA", sentAt: new Date() } });
  }

  return { orders, guides };
}

export async function nextGuideNumber(weekId: string): Promise<number> {
  const max = await db.dispatchGuide.findFirst({ where: { weekId }, orderBy: { number: "desc" } });
  return (max?.number ?? 0) + 1;
}
