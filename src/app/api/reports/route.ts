import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { fmtBR } from "@/lib/calendar";

// /api/reports — mensal, semestral, anual e por escola (export XLSX + impressão PDF)
// ?type=month|semester|year|school &year= &month= &semester= &schoolId= &value=1
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? "year";
  const year = Number(url.searchParams.get("year") ?? new Date().getFullYear());
  const month = Number(url.searchParams.get("month") ?? 0);
  const semester = Number(url.searchParams.get("semester") ?? 0);
  const schoolId = url.searchParams.get("schoolId") ?? "";
  const includeValue = url.searchParams.get("value") === "1";

  // filtro de semanas
  const weeks = (await db.week.findMany({ where: { startDate: { gte: new Date(year, 0, 1), lt: new Date(year + 1, 0, 1) } } }))
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());

  let sel = weeks;
  if (type === "month") sel = weeks.filter((w) => w.monthIndex === month);
  if (type === "semester") sel = weeks.filter((w) => w.semester === semester);
  const weekIds = sel.map((w) => w.id);
  const weekById = new Map(sel.map((w) => [w.id, w]));

  // entradas do período (todas as escolas, ou a escola específica)
  const entries = await db.weekEntry.findMany({
    where: { weekId: { in: weekIds }, ...(schoolId ? { schoolId } : {}) },
  });
  const productIds = [...new Set(entries.map((e) => e.productId))];
  const products = await db.product.findMany({ where: { id: { in: productIds } } });
  const prodById = new Map(products.map((p) => [p.id, p]));

  // preço: licitação ativa → referência
  const licits = await db.licitation.findMany({ where: { productId: { in: productIds }, active: true } });
  const priceOf = (pid: string, semesterOfProduct: number): number => {
    const ls = licits.filter((l) => l.productId === pid);
    const p = prodById.get(pid);
    if (!p) return 0;
    const ref = semesterOfProduct === 2 ? (p.price2 ?? p.price) : p.price;
    return ls.length ? (semesterOfProduct === 2 ? (ls[0].price2 ?? ls[0].price) : ls[0].price) : ref;
  };

  // agregação por produto × semana
  interface Row {
    productId: string; name: string; unit: string; category: string; origin: string;
    licitName: string | null; isStockable: boolean;
    byWeek: { weekId: string; label: string; qty: number }[];
    total: number; value: number;
  }
  const rowMap = new Map<string, Row>();
  for (const e of entries) {
    const w = weekById.get(e.weekId);
    const p = prodById.get(e.productId);
    if (!w || !p) continue;
    let r = rowMap.get(e.productId);
    if (!r) {
      r = {
        productId: p.id, name: p.name, unit: p.unit, category: p.category, origin: p.origin,
        licitName: licits.find((l) => l.productId === p.id)?.licitName ?? null, isStockable: p.isStockable,
        byWeek: [], total: 0, value: 0,
      };
      rowMap.set(e.productId, r);
    }
    const label = `Semana ${fmtBR(w.startDate)}`;
    let bw = r.byWeek.find((x) => x.weekId === e.weekId);
    if (!bw) { bw = { weekId: e.weekId, label, qty: 0 }; r.byWeek.push(bw); }
    bw.qty += e.quantity;
    r.total += e.quantity;
  }
  for (const r of rowMap.values()) {
    r.byWeek.sort((a, b) => (weekById.get(a.weekId)!.startDate.getTime() - weekById.get(b.weekId)!.startDate.getTime()));
    if (includeValue) {
      r.value = r.total * priceOf(r.productId, sel[0]?.semester ?? 1);
    }
  }
  const rows = [...rowMap.values()].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  // quando por escola: totais gerais também
  const schools = schoolId ? await db.school.findMany({ where: { id: { in: [schoolId] } } }) : [];
  const school = schools[0] ?? null;

  // v0.2 — comparativo por escola no período (para o modo "todas as escolas")
  let bySchool: { schoolId: string; name: string; phase: string; itens: number; qty: number; value: number }[] = [];
  if (!schoolId) {
    const allSchools = await db.school.findMany({ orderBy: { name: "asc" } });
    const schoolById = new Map(allSchools.map((s) => [s.id, s]));
    const agg = new Map<string, { itens: number; qty: number; value: number }>();
    for (const e of entries) {
      const s = schoolById.get(e.schoolId);
      if (!s) continue;
      const cur = agg.get(e.schoolId) ?? { itens: 0, qty: 0, value: 0 };
      cur.itens++;
      cur.qty += e.quantity;
      if (includeValue) cur.value += e.quantity * priceOf(e.productId, weekById.get(e.weekId)?.semester ?? 1);
      agg.set(e.schoolId, cur);
    }
    bySchool = allSchools
      .filter((s) => agg.has(s.id))
      .map((s) => ({ schoolId: s.id, name: s.name, phase: s.phase, ...(agg.get(s.id)!) }))
      .sort((a, b) => b.qty - a.qty);
  }

  // resumo de período (todas as escolas) para o card do topo
  const totalEntries = entries.length;
  const totalQty = entries.reduce((s, e) => s + e.quantity, 0);

  return NextResponse.json({
    type, year, month, semester,
    period: {
      label:
        type === "month" ? `${["", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"][month]}/${year}` :
        type === "semester" ? `${semester}º semestre ${year}` :
        type === "school" ? `${school?.name ?? "Escola"} — ${year}` : `${year}`,
      semanas: sel.length,
    },
    school,
    includeValue,
    rows,
    bySchool,
    resumo: { entradas: totalEntries, quantidade: totalQty },
    valorTotal: includeValue ? rows.reduce((s, r) => s + r.value, 0) : null,
  });
}
