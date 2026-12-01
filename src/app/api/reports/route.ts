import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { fmtBR } from "@/lib/calendar";
import { PHASE_ORDER } from "@/lib/phases";
import { orderedCategories, catRankFn } from "@/lib/cat-order";
import { estimateRef, plainPrice } from "@/lib/pricing";

// /api/reports — v0.12 (repaginação v0.11 + ajustes do gestor)
//
// Uma única agregação sobre WeekEntry do período responde TUDO o que o gestor
// pediu: quantitativo por produto (geral, por escola, por semana/mês), custo
// estimado (qtd × preço licitado), custo/aluno/dia e custo/refeição por
// escola, investimento por categoria (com % e principal item), ranking
// de escolas por gasto e split por semestre.
//
// v0.12: os valores de gasto com Agricultura Familiar SAÍRAM — o gasto real
// de AF depende de fonte de recurso e dotação, que só o sistema de contratos
// conhece; estimar por origem do produto dava número falso. O campo `origin`
// do produto continua nas linhas (selo AF/mercado = origem de cadastro).
//
//   ?type=month|semester|year &year= &month=2..12 &semester=1|2
//   &schoolIds=id1,id2   (ausente/vazio = todas as unidades)
//
// Bugs da versão anterior corrigidos aqui:
//   • colunas por semana desalinhadas (cada linha só tinha as próprias
//     semanas) → agora existe UMA lista canônica de colunas (timeCols) e
//     every row.byTime é indexado nela, com 0 onde não houve lançamento
//   • preço inconsistente (tabela usava o semestre da 1ª semana, comparativo
//     usava o semestre de cada semana) → valor calculado POR ENTRADA com o
//     semestre da própria semana, sempre
//   • "quantidade total" somava kg + un + L (número sem sentido) → não existe
//     mais; o ranking e os % são por CUSTO
//   • type=school virou filtro schoolIds (1, várias ou todas — antes só 1)

const MESES = ["", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const MES_CURTO = ["", "jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

// dias úteis (seg–sex) entre duas datas de calendário (armazenadas à
// meia-noite UTC — operar em UTC evita o shift de fuso do v0.3)
function weekdays(from: Date, to: Date): number {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()));
  let n = 0;
  while (d <= end) {
    const dow = d.getUTCDay();
    if (dow >= 1 && dow <= 5) n++;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}

// ordem da rede: Creche → Infantil → Regular → Integral → Interior → Produção
// (FUNDAMENTAL é o legado v0.1–v0.3 e conta como Regular)
const phaseRank = (phase: string) => {
  const key = phase === "FUNDAMENTAL" ? "REGULAR" : phase;
  const i = PHASE_ORDER.indexOf(key);
  return i < 0 ? 99 : i;
};

export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? "month";
  // D12 (v0.59): Number("zzz") virava data inválida e derrubava a rota (500) —
  // ano e mês agora precisam ser inteiros de verdade
  const anoBruto = url.searchParams.get("year");
  const year = anoBruto === null ? new Date().getFullYear() : Number(anoBruto);
  const month = Number(url.searchParams.get("month") ?? 0);
  const semester = Number(url.searchParams.get("semester") ?? 0);
  const schoolIdsParam = (url.searchParams.get("schoolIds") ?? "")
    .split(",").map((s) => s.trim()).filter(Boolean);

  if (!Number.isInteger(year)) {
    return NextResponse.json({ error: "year inválido — use um número inteiro (ex.: 2025)" }, { status: 422 });
  }
  if (!["month", "semester", "year"].includes(type)) {
    return NextResponse.json({ error: "type inválido (month | semester | year)" }, { status: 422 });
  }
  if (type === "month" && (!Number.isInteger(month) || month < 2 || month > 12)) {
    return NextResponse.json({ error: "month inválido (2..12)" }, { status: 422 });
  }
  if (type === "semester" && semester !== 1 && semester !== 2) {
    return NextResponse.json({ error: "semester inválido (1 | 2)" }, { status: 422 });
  }

  // ── 1. semanas do ano → recorte do período ────────────────────────────────
  const weeksOfYear = (await db.week.findMany({
    where: { startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
  })).sort((a, b) => a.startDate.getTime() - b.startDate.getTime());

  const sel =
    type === "month" ? weeksOfYear.filter((w) => w.monthIndex === month) :
    type === "semester" ? weeksOfYear.filter((w) => w.semester === semester) :
    weeksOfYear;
  const weekById = new Map(sel.map((w) => [w.id, w]));

  // ── 2. lançamentos do período (com filtro de unidades) ───────────────────
  const weekIds = sel.map((w) => w.id);
  const entries = weekIds.length === 0 ? [] : await db.weekEntry.findMany({
    where: {
      weekId: { in: weekIds },
      ...(schoolIdsParam.length ? { schoolId: { in: schoolIdsParam } } : {}),
    },
    select: { weekId: true, schoolId: true, productId: true, quantity: true },
  });

  // só as semanas com lançamento contam como período efetivo (e nos dias
  // letivos — semana sem pedido não dilui o custo/aluno/dia)
  const weekWithData = new Set(entries.map((e) => e.weekId));
  const weeksUsed = sel.filter((w) => weekWithData.has(w.id));

  // ── 3. catálogos ──────────────────────────────────────────────────────────
  const productIds = [...new Set(entries.map((e) => e.productId))];
  const [products, schoolsAll, licits] = await Promise.all([
    db.product.findMany({ where: { id: { in: productIds } } }),
    db.school.findMany(),
    // v0.45 — MESMO filtro da grade (entries), fechamento e distribuição:
    // item licitado de fornecedor INATIVO não entra. Faltava o supplier.active
    // aqui — produto cuja única licitação era de fornecedor inativado usava o
    // preço licitado no relatório e o de referência na grade: a MESMA semana
    // dava total diferente nas duas telas (a v0.44 tinha unificado a FÓRMULA,
    // mas o filtro de licitações ainda dependia de cada rota lembrar dele).
    db.licitation.findMany({ where: { productId: { in: productIds }, active: true, supplier: { active: true } } }),
  ]);
  const prodById = new Map(products.map((p) => [p.id, p]));
  const schoolById = new Map(schoolsAll.map((s) => [s.id, s]));
  // mesma ordem de categorias do Cadastros/grade (Setting catOrder — v0.14)
  const rankCat = catRankFn(await orderedCategories());

  // v0.44 — preço estimado pela RECEITA ÚNICA do pricing.ts (estimateRef):
  // média das licitações ativas do produto NO SEMESTRE (determinístico —
  // antes era "a primeira que viesse"); sem licitação com preço → preço de
  // referência do cadastro (price/price2) no semestre. É a MESMA fórmula da
  // grade do lançamento — a mesma semana dá o mesmo total nas duas telas.
  // (Pedido impresso/bandeja usam o preço do próprio fornecedor: licitPrice
  // no mesmo módulo — diferença entre ele e a média é informação real.)
  // Decimal(12,2) do banco vira number nas bordas.
  const licitsByProduct = new Map<string, typeof licits>();
  for (const l of licits) {
    const arr = licitsByProduct.get(l.productId) ?? [];
    arr.push(l);
    licitsByProduct.set(l.productId, arr);
  }
  const priceOf = (pid: string, sem: number): number => {
    const ls = licitsByProduct.get(pid) ?? [];
    const p = prodById.get(pid);
    if (!p && ls.length === 0) return 0;
    return estimateRef(
      ls.map((l) => plainPrice(l)),
      p ? plainPrice(p) : { price: 0 },
      sem,
    );
  };

  // ── 4. colunas de tempo (canônicas — o fix do desalinhamento) ────────────
  // mensal = semanas com dados · semestral/anual = meses com dados
  const timeCols: { key: string; label: string; custo: number }[] =
    type === "month"
      ? weeksUsed.map((w) => ({ key: w.id, label: fmtBR(w.startDate), custo: 0 }))
      : [...new Set(weeksUsed.map((w) => w.monthIndex))].sort((a, b) => a - b)
          .map((m) => ({ key: String(m), label: MES_CURTO[m], custo: 0 }));
  const timeIdx = new Map(timeCols.map((tc, i) => [tc.key, i]));

  // dias letivos por semana (seg–sex; semana pós-feriado que começa na
  // terça conta 4 dias)
  const daysOf = new Map(sel.map((w) => [w.id, weekdays(w.startDate, w.endDate)]));

  // ── 5. uma passada sobre os lançamentos agrega tudo ──────────────────────
  interface ProdAgg { total: number; value: number; sem1: number; sem2: number; byTime: number[]; bySchool: Map<string, number> }
  const prodAgg = new Map<string, ProdAgg>();
  interface SchoolAgg { custo: number; sem1: number; sem2: number; prods: Set<string>; weeks: Set<string> }
  const schoolAgg = new Map<string, SchoolAgg>();
  const catAgg = new Map<string, { value: number; prods: Map<string, number> }>();
  let custo = 0, custoSem1 = 0, custoSem2 = 0;

  for (const e of entries) {
    const w = weekById.get(e.weekId);
    const p = prodById.get(e.productId);
    if (!w || !p) continue;
    const price = priceOf(e.productId, w.semester);
    const val = e.quantity * price;

    let pa = prodAgg.get(e.productId);
    if (!pa) {
      pa = { total: 0, value: 0, sem1: 0, sem2: 0, byTime: new Array(timeCols.length).fill(0), bySchool: new Map() };
      prodAgg.set(e.productId, pa);
    }
    pa.total += e.quantity;
    pa.value += val;
    if (w.semester === 2) pa.sem2 += e.quantity; else pa.sem1 += e.quantity;
    pa.bySchool.set(e.schoolId, (pa.bySchool.get(e.schoolId) ?? 0) + e.quantity);
    const ti = timeIdx.get(type === "month" ? w.id : String(w.monthIndex));
    if (ti !== undefined) { pa.byTime[ti] += e.quantity; timeCols[ti].custo += val; }

    let sa = schoolAgg.get(e.schoolId);
    if (!sa) { sa = { custo: 0, sem1: 0, sem2: 0, prods: new Set(), weeks: new Set() }; schoolAgg.set(e.schoolId, sa); }
    sa.custo += val;
    if (w.semester === 2) sa.sem2 += val; else sa.sem1 += val;
    sa.prods.add(e.productId);
    sa.weeks.add(e.weekId);

    let ca = catAgg.get(p.category);
    if (!ca) { ca = { value: 0, prods: new Map() }; catAgg.set(p.category, ca); }
    ca.value += val;
    ca.prods.set(e.productId, (ca.prods.get(e.productId) ?? 0) + val);

    custo += val;
    if (w.semester === 2) custoSem2 += val; else custoSem1 += val;
  }

  // ── 6. por escola (ranking por custo) ────────────────────────────────────
  // custo/aluno/dia usa os dias letivos das semanas EM QUE AQUELA escola
  // lançou (escola que só lançou 2 semanas não é diluída pelas outras);
  // padaria (PRODUCAO) não tem alunos → custo/aluno/dia null, só refeição
  const bySchool = [...schoolAgg.entries()].map(([sid, sa]) => {
    const s = schoolById.get(sid);
    const dias = [...sa.weeks].reduce((n, wid) => n + (daysOf.get(wid) ?? 0), 0);
    const students = s?.totalStudents ?? 0;
    const meals = s?.mealsPerDay ?? 0;
    return {
      schoolId: sid, name: s?.name ?? sid, phase: s?.phase ?? "REGULAR",
      isProduction: s?.isProduction ?? false,
      students, mealsPerDay: meals, dias, itens: sa.prods.size,
      custo: sa.custo, custoSem1: sa.sem1, custoSem2: sa.sem2,
      custoAlunoDia: students > 0 && dias > 0 ? sa.custo / (students * dias) : null,
      custoRefeicao: meals > 0 && dias > 0 ? sa.custo / (meals * dias) : null,
    };
  }).sort((a, b) => b.custo - a.custo);

  // rede: denominador ponderado Σ(alunos × dias da escola) — o mesmo critério
  // por escola, somado (não é alunos × dias do período, que assumiria que
  // toda escola lançou em toda semana)
  const denomAlunoDia = bySchool.reduce((n, s) => (s.isProduction ? n : n + s.students * s.dias), 0);
  const refeicoes = bySchool.reduce((n, s) => n + s.mealsPerDay * s.dias, 0);

  // ── 7. por produto (categoria → valor desc) ──────────────────────────────
  const rows = [...prodAgg.entries()].map(([pid, pa]) => {
    const p = prodById.get(pid)!;
    return {
      productId: pid, name: p.name, unit: p.unit, category: p.category,
      origin: p.origin, isStockable: p.isStockable,
      // v0.64 — marca aprovada vai junto (informação secundária): só sai na
      // coluna "Marca" do XLSX "Por produto"; na tela não entra para não poluir
      brand: p.approvedBrand,
      total: pa.total, value: pa.value,
      avgPrice: pa.total > 0 ? pa.value / pa.total : 0,
      sem1: pa.sem1, sem2: pa.sem2,
      byTime: pa.byTime, // alinhado com timeCols (índice a índice)
      bySchool: Object.fromEntries(pa.bySchool), // { schoolId: qty }
    };
  }).sort((a, b) => rankCat(a.category) - rankCat(b.category) || b.value - a.value);

  // ── 8. por categoria (valor desc) ────────────────────────────────────────
  const byCategory = [...catAgg.entries()].map(([cat, ca]) => {
    const top = [...ca.prods.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      category: cat, value: ca.value,
      pct: custo > 0 ? (ca.value / custo) * 100 : 0,
      itens: ca.prods.size,
      top: top ? (prodById.get(top[0])?.name ?? null) : null,
    };
  }).sort((a, b) => b.value - a.value);

  // ── 9. unidades com dados (colunas da matriz, ordem da rede) ─────────────
  const schools = [...schoolAgg.keys()]
    .map((sid) => schoolById.get(sid))
    .filter((s): s is NonNullable<typeof s> => !!s)
    .sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase) || a.name.localeCompare(b.name, "pt-BR"))
    .map((s) => ({
      id: s.id, name: s.name, phase: s.phase,
      students: s.totalStudents, mealsPerDay: s.mealsPerDay, isProduction: s.isProduction,
    }));

  const diasLetivos = weeksUsed.reduce((n, w) => n + (daysOf.get(w.id) ?? 0), 0);

  return NextResponse.json({
    type, year, month, semester,
    period: {
      label:
        type === "month" ? `${MESES[month]}/${year}` :
        type === "semester" ? `${semester}º semestre ${year}` : `${year}`,
      semanas: sel.length,
      semanasComDados: weeksUsed.length,
      abertas: weeksUsed.filter((w) => w.status === "ABERTA").length,
      diasLetivos,
      de: weeksUsed.length ? fmtBR(weeksUsed[0].startDate) : null,
      ate: weeksUsed.length ? fmtBR(weeksUsed[weeksUsed.length - 1].endDate) : null,
    },
    // unidades selecionadas com lançamento no período
    schools,
    totals: {
      custo, custoSem1, custoSem2,
      alunos: bySchool.reduce((n, s) => (s.isProduction ? n : n + s.students), 0),
      refeicoes,
      custoAlunoDia: denomAlunoDia > 0 ? custo / denomAlunoDia : null,
      custoRefeicao: refeicoes > 0 ? custo / refeicoes : null,
    },
    timeCols,
    byCategory,
    bySchool,
    rows,
    rodape: "Valores estimados: quantidade × preço do semestre — média das licitações ativas (referência do cadastro quando não licitado); pedidos por fornecedor usam o preço próprio dele (receita única do sistema).",
  });
}
