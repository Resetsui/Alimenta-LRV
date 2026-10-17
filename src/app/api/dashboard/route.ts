import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { fmtBR } from "@/lib/calendar";

// Painel inicial — semanas vivas + pendências + semáforo contratos
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const now = new Date();
  const weeks = await db.week.findMany({
    where: { startDate: { gte: new Date(now.getTime() - 35 * 86400000) } },
    orderBy: { startDate: "asc" },
  });
  const recent = await db.week.findMany({
    where: { startDate: { lt: new Date(now.getTime() - 35 * 86400000) } },
    orderBy: { startDate: "desc" },
    take: 2,
  });
  const all = [...recent.reverse(), ...weeks];

  const live = all.map((w) => ({
    id: w.id,
    label: `Semana ${fmtBR(w.startDate)}`,
    status: w.status,
    semester: w.semester,
    monthIndex: w.monthIndex,
    startDate: w.startDate,
    closeDue: w.closeDue,
    closeLate: w.status === "ABERTA" && w.closeDue < now,
    dispatchFrom: w.dispatchFrom,
    dispatchTo: w.dispatchTo,
    deliveryDate: w.deliveryDate,
    note: w.note,
  }));

  const pendencias: { kind: string; label: string; weekId?: string }[] = [];
  for (const w of all) {
    if (w.startDate > new Date(now.getTime() + 14 * 86400000)) continue;
    if (w.status === "ABERTA") {
      const entries = await db.weekEntry.findMany({ where: { weekId: w.id }, distinct: ["schoolId"] });
      const totalSchools = await db.school.count({ where: { active: true } });
      const faltam = totalSchools - entries.length;
      pendencias.push({
        kind: "lancamento",
        label: w.closeDue < now
          ? `Semana ${fmtBR(w.startDate)} — fechamento atrasado (${faltam} escolas sem lançar)`
          : `Semana ${fmtBR(w.startDate)} — ${faltam} escolas sem lançar · fecha ${fmtBR(w.closeDue)}`,
        weekId: w.id,
      });
    }
    if (w.status === "FECHADA") {
      pendencias.push({ kind: "distribuir", label: `Semana ${fmtBR(w.startDate)} — fechada, aguardando distribuição e envio`, weekId: w.id });
    }
    if (w.status === "ENVIADA") {
      const pend = await db.dispatchGuide.count({ where: { weekId: w.id, confirmedAt: null, isSupplement: false } });
      if (pend > 0) {
        pendencias.push({ kind: "despacho", label: `Semana ${fmtBR(w.startDate)} — ${pend} guias a confirmar despacho`, weekId: w.id });
      }
    }
  }

  // Estoque: disponível por produto (físico − comprometido) — alerta quando ≤ 0
  const movements = await db.stockMovement.findMany({
    where: { product: { isStockable: true, active: true } },
  });
  const avail = new Map<string, number>();
  for (const m of movements) {
    const cur = avail.get(m.productId) ?? 0;
    const d =
      m.type === "INVENTARIO" || m.type === "ENTRADA" || m.type === "DEVOLUCAO" ? m.quantity :
      m.type === "PERDA" || m.type === "BAIXA" || m.type === "DESPACHO" ? -m.quantity :
      m.type === "RESERVA" ? -m.quantity : m.quantity;
    avail.set(m.productId, cur + d);
  }
  const prods = await db.product.findMany({ where: { isStockable: true, active: true } });
  const alerts = prods
    .map((p) => ({ name: p.name, available: avail.get(p.id) ?? 0, unit: p.unit }))
    .filter((p) => p.available <= 0)
    .sort((a, b) => a.available - b.available);

  const contrato = {
    status: "aguardando",
    hint: "Integração com o sistema de contratos será ligada no deploy compartilhado (mesmo Supabase, view read-only)",
  };

  return NextResponse.json({ weeks: live, pendencias, estoqueAlertas: alerts.slice(0, 8), contrato });
}
