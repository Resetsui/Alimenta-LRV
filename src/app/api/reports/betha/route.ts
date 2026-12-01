import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { fmtBR } from "@/lib/calendar";
import { PHASE_ORDER } from "@/lib/phases";

// /api/reports/betha — v0.64
//
// Dados da BAIXA no Betha (sistema da prefeitura): periodicamente o auxiliar
// administrativo ou o estoquista pegam aqui o que foi pedido pelas escolas e
// dão baixa lá. Para a baixa, cada linha precisa de NOME do produto, CÓDIGO
// do item (o mesmo do cadastro — campo "Código (CD)") e a QUANTIDADE PEDIDA
// POR ESCOLA no período — que pode ser uma SEMANA ou o MÊS COMPLETO.
//
//   ?year=2026 &month=2..12 [&weekId=...] [&schoolIds=id1,id2]
//     weekId presente → recorte da SEMANA (o month segue como contexto do
//     seletor da tela); weekId ausente → MÊS COMPLETO (todas as semanas do
//     monthIndex = month, o mesmo recorte do relatório mensal).
//
// A fonte é a MESMA do relatório de consumo: os lançamentos (WeekEntry) —
// o que cada escola pediu. Item sem código NÃO é descartado: entra com a
// célula de código vazia e volta também na lista `semCodigo`, para o gestor
// saber exatamente o que cadastrar antes de fechar a baixa.

const MESES = ["", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

// ordem da rede: Creche → Infantil → Regular → Integral → Interior → Produção
// (mesma régua do relatório de consumo e do pedido impresso)
const phaseRank = (phase: string) => {
  const key = phase === "FUNDAMENTAL" ? "REGULAR" : phase;
  const i = PHASE_ORDER.indexOf(key);
  return i < 0 ? 99 : i;
};

export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const url = new URL(req.url);
  // mesmas blindagens do /api/reports (D12/v0.59): year/month precisam ser
  // inteiros de verdade — "zzz" virava NaN e derrubava a rota
  const anoBruto = url.searchParams.get("year");
  const year = anoBruto === null ? new Date().getFullYear() : Number(anoBruto);
  const mesBruto = url.searchParams.get("month");
  const month = mesBruto === null ? 0 : Number(mesBruto);
  const weekId = (url.searchParams.get("weekId") ?? "").trim();
  const schoolIdsParam = (url.searchParams.get("schoolIds") ?? "")
    .split(",").map((s) => s.trim()).filter(Boolean);

  if (!Number.isInteger(year)) {
    return NextResponse.json({ error: "year inválido — use um número inteiro (ex.: 2026)" }, { status: 422 });
  }
  if (!Number.isInteger(month) || month < 2 || month > 12) {
    return NextResponse.json({ error: "month inválido (2..12)" }, { status: 422 });
  }

  // ── 1. semanas do ano → recorte semana OU mês completo ────────────────────
  const weeksOfYear = (await db.week.findMany({
    where: { startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
  })).sort((a, b) => a.startDate.getTime() - b.startDate.getTime());

  const sel = weekId
    ? weeksOfYear.filter((w) => w.id === weekId)
    : weeksOfYear.filter((w) => w.monthIndex === month);
  if (weekId && sel.length === 0) {
    return NextResponse.json({ error: "Semana não encontrada neste ano" }, { status: 404 });
  }

  // ── 2. lançamentos do recorte (com o filtro de unidades do relatório) ────
  const weekIds = sel.map((w) => w.id);
  const entries = weekIds.length === 0 ? [] : await db.weekEntry.findMany({
    where: {
      weekId: { in: weekIds },
      ...(schoolIdsParam.length ? { schoolId: { in: schoolIdsParam } } : {}),
    },
    select: { weekId: true, schoolId: true, productId: true, quantity: true },
  });

  // ── 3. catálogos ──────────────────────────────────────────────────────────
  const productIds = [...new Set(entries.map((e) => e.productId))];
  const [products, schoolsAll] = await Promise.all([
    db.product.findMany({ where: { id: { in: productIds } } }),
    db.school.findMany(),
  ]);
  const prodById = new Map(products.map((p) => [p.id, p]));
  const schoolById = new Map(schoolsAll.map((s) => [s.id, s]));

  // ── 4. uma passada: quantidade pedida por produto × escola ────────────────
  const byProduct = new Map<string, Map<string, number>>();
  for (const e of entries) {
    let perSchool = byProduct.get(e.productId);
    if (!perSchool) {
      perSchool = new Map();
      byProduct.set(e.productId, perSchool);
    }
    perSchool.set(e.schoolId, (perSchool.get(e.schoolId) ?? 0) + e.quantity);
  }

  // unidades com pedido no recorte, na ordem da rede (mesma da matriz)
  const schools = [...new Set(entries.map((e) => e.schoolId))]
    .map((sid) => schoolById.get(sid))
    .filter((s): s is NonNullable<typeof s> => !!s)
    .sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase) || a.name.localeCompare(b.name, "pt-BR"))
    .map((s) => ({ id: s.id, name: s.name, isProduction: s.isProduction }));

  // linhas: nome, código, unidade e a quantidade por escola (produto A→Z)
  const rows = [...byProduct.entries()].map(([pid, perSchool]) => {
    const p = prodById.get(pid)!;
    const codigo = (p.licitCode ?? "").trim();
    return {
      productId: pid,
      name: p.name,
      unit: p.unit,
      category: p.category,
      brand: p.approvedBrand,
      codigo: codigo || null, // null = sem código → entra na lista de pendências
      total: [...perSchool.values()].reduce((a, b) => a + b, 0),
      bySchool: Object.fromEntries(perSchool),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  const semCodigo = rows
    .filter((r) => !r.codigo)
    .map((r) => ({ id: r.productId, name: r.name, unit: r.unit, category: r.category, brand: r.brand }));

  const period = weekId && sel[0]
    ? {
        label: `Semana de ${fmtBR(sel[0].startDate)} a ${fmtBR(sel[0].endDate)}`,
        semanas: 1,
        de: fmtBR(sel[0].startDate),
        ate: fmtBR(sel[0].endDate),
      }
    : {
        label: `${MESES[month]}/${year}`,
        semanas: sel.length,
        de: sel.length ? fmtBR(sel[0].startDate) : null,
        ate: sel.length ? fmtBR(sel[sel.length - 1].endDate) : null,
      };

  return NextResponse.json({
    year, month, weekId: weekId || null,
    period,
    schools,
    rows,
    semCodigo,
  });
}
