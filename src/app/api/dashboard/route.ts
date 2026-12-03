import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { fmtBR } from "@/lib/calendar";
import { stockLayers } from "@/lib/estoque";
import { orderedCategories, catRankFn } from "@/lib/cat-order";
import { resolveUserNames } from "@/lib/usernames";
import { classifySchoolStatus, type SchoolPulseItem } from "@/lib/dashboard-pulse";
import { estimateRef } from "@/lib/pricing";

// Iniciar (ex-Painel) — todas as semanas + pendências + semana em andamento
// ?weekId= → detalhe da semana para o calendário:
//   progresso, por escola (itens reais + quem entrega), por item (escolas +
//   fornecedor de cada uma), guias CD por escola com estado e pedidos REV.
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  // v0.44 — a correção única do closeDue legado (v0.19) saiu dos GETs (efeito
  // colateral de escrita escondido em toda leitura): virou o passo de banco
  // do patch v0.44 (db-v044.sql), idempotente — roda uma vez e pronto.

  const url = new URL(req.url);
  const detailId = url.searchParams.get("weekId");
  if (detailId) {
    const week = await db.week.findUnique({ where: { id: detailId } });
    if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    // v0.46 — autor do fechamento pelo ID (linhas antigas com NOME cru voltam
    // como vier — mesma tolerância das guias desde a v0.17)
    const [closedName] = [...(await resolveUserNames([week.closedBy ?? ""])).values()];

    const entries = await db.weekEntry.findMany({
      where: { weekId: detailId },
      include: {
        school: { select: { id: true, name: true, phase: true } },
        product: { select: { id: true, name: true, unit: true, isStockable: true, category: true, adminOrder: true } },
      },
    });
    // v0.18 — mesma ordem da grade de lançamento: categoria (catOrder do Adm)
    // → adminOrder → nome. A conferência de uma semana já enviada lista os
    // itens exatamente como a merendeira viu ao digitar.
    const catRank = catRankFn(await orderedCategories());
    entries.sort((a, b) =>
      catRank(a.product.category) - catRank(b.product.category) ||
      a.product.adminOrder - b.product.adminOrder ||
      a.product.name.localeCompare(b.product.name, "pt-BR"));
    const schools = await db.school.findMany({ where: { active: true }, orderBy: { name: "asc" } });

    // distribuição (quando já feita): fornecedor designado por item × escola
    const fits = await db.fit.findMany({
      where: { weekId: detailId },
      include: {
        supplier: { select: { name: true, isAF: true } },
        product: { select: { name: true, unit: true } },
        school: { select: { name: true } },
      },
    });
    const fitSupplier = new Map<string, string>(); // "productId|schoolId" → fornecedor
    for (const f of fits) fitSupplier.set(`${f.productId}|${f.schoolId}`, f.supplier.name);

    // por escola — o que a escola pediu, item a item, com quem entrega
    type SchoolOut = {
      schoolId: string; name: string; phase: string; itens: number; qty: number;
      items: { product: string; qty: number; unit: string; supplier: string | null; cd: boolean; category: string }[];
    };
    const bySchool = new Map<string, SchoolOut>();
    for (const s of schools) {
      bySchool.set(s.id, { schoolId: s.id, name: s.name, phase: s.phase, itens: 0, qty: 0, items: [] });
    }
    for (const e of entries) {
      const agg = bySchool.get(e.schoolId);
      if (!agg) continue;
      agg.itens++;
      agg.qty += e.quantity;
      agg.items.push({
        product: e.product.name,
        qty: e.quantity,
        unit: e.product.unit,
        supplier: fitSupplier.get(`${e.productId}|${e.schoolId}`) ?? null,
        cd: e.product.isStockable,
        category: e.product.category,
      });
    }
    const escolas = [...bySchool.values()].sort((a, b) => (b.itens - a.itens) || a.name.localeCompare(b.name));

    // v0.51 — o agregado "por item" saiu do payload: a aba foi substituída
    // pela de Fornecedores na v0.36 e nenhum componente lê `porItem` —
    // eram KBs montados e trafegados a cada abertura de semana no preview.

    // quem entrega (agregado por fornecedor) — visão do que cada um vai entregar
    const bySupplier = new Map<string, {
      supplierId: string; name: string; isAF: boolean; qty: number;
      schools: Set<string>; items: { product: string; qty: number; unit: string }[];
    }>();
    for (const f of fits) {
      let g = bySupplier.get(f.supplierId);
      if (!g) {
        g = { supplierId: f.supplierId, name: f.supplier.name, isAF: f.supplier.isAF, qty: 0, schools: new Set(), items: [] };
        bySupplier.set(f.supplierId, g);
      }
      g.qty += f.quantity;
      g.schools.add(f.school.name);
      const it = g.items.find((x) => x.product === f.product.name);
      if (it) it.qty += f.quantity;
      else g.items.push({ product: f.product.name, qty: f.quantity, unit: f.product.unit });
    }

    // guias CD → escolas (estocáveis), com itens e estado de confirmação
    const guides = await db.dispatchGuide.findMany({
      where: { weekId: detailId },
      include: { school: { select: { name: true } }, items: true },
      orderBy: [{ confirmedAt: "asc" }, { generatedAt: "asc" }],
    });

    // pedidos REV aos fornecedores (a versão maior de cada fornecedor é a vigente)
    // v0.42 — isExtra: false: extras são reposição fora do ciclo (versão alta,
    // itens com schoolId null) e vinham NA FRENTE do pedido semanal na disputa
    // de "versão maior" — o painel mostrava o extra como pedido vigente do
    // fornecedor (o /api/orders já separava os dois)
    const orders = await db.supplierOrder.findMany({
      where: { weekId: detailId, isExtra: false },
      include: { supplier: { select: { name: true } }, items: true },
      orderBy: { version: "desc" },
    });

    // lookup de nomes por productId — guias e REV guardam apenas o id
    const prodMeta = new Map<string, { name: string; unit: string }>();
    for (const e of entries) prodMeta.set(e.productId, { name: e.product.name, unit: e.product.unit });
    const wanted = new Set<string>();
    for (const g of guides) for (const i of g.items) wanted.add(i.productId);
    for (const o of orders) for (const i of o.items) wanted.add(i.productId);
    const missingIds = [...wanted].filter((id) => !prodMeta.has(id));
    if (missingIds.length > 0) {
      const extras = await db.product.findMany({ where: { id: { in: missingIds } }, select: { id: true, name: true, unit: true } });
      for (const p of extras) prodMeta.set(p.id, { name: p.name, unit: p.unit });
    }
    const prodName = (id: string) => prodMeta.get(id)?.name ?? "—";

    const pedidos: { supplier: string; version: number; generatedAt: Date; items: { product: string; qty: number; unit: string }[] }[] = [];
    const seenSupplier = new Set<string>();
    for (const o of orders) {
      if (seenSupplier.has(o.supplierId)) continue; // só a versão vigente
      seenSupplier.add(o.supplierId);
      const agg = new Map<string, { product: string; qty: number; unit: string }>();
      for (const i of o.items) {
        const it = agg.get(i.productId);
        if (it) it.qty += i.quantity;
        else agg.set(i.productId, { product: prodName(i.productId), qty: i.quantity, unit: i.unit });
      }
      pedidos.push({
        supplier: o.supplier.name,
        version: o.version,
        generatedAt: o.generatedAt,
        items: [...agg.values()].sort((a, b) => a.product.localeCompare(b.product)),
      });
    }

    return NextResponse.json({
      week: {
        id: week.id, label: `Semana ${fmtBR(week.startDate)}`, status: week.status,
        startDate: week.startDate, closeDue: week.closeDue, closeLate: week.status === "ABERTA" && week.closeDue < new Date(),
        dispatchFrom: week.dispatchFrom, dispatchTo: week.dispatchTo,
        deliveryDate: week.deliveryDate, note: week.note,
        // v0.46 — histórico do ciclo no painel: quando fechou/foi enviada e
        // por quem (closedBy de semanas antigas gravou o NOME cru — o
        // resolveUserNames devolve ele como veio; linhas novas gravam o ID)
        closedAt: week.closedAt, closedBy: week.closedBy ? closedName ?? null : null, sentAt: week.sentAt,
      },
      progresso: {
        escolasCom: escolas.filter((s) => s.itens > 0).length,
        totalEscolas: escolas.length,
        totalItens: entries.length,
      },
      escolas,
      fornecedores: [...bySupplier.values()].map((g) => ({
        supplierId: g.supplierId, name: g.name, isAF: g.isAF, qty: g.qty,
        schools: [...g.schools].sort((a, b) => a.localeCompare(b)),
        items: g.items.sort((a, b) => a.product.localeCompare(b.product)),
      })).sort((a, b) => b.qty - a.qty),
      guias: {
        total: guides.length,
        confirmadas: guides.filter((g) => g.confirmedAt).length,
        suplementares: guides.filter((g) => g.isSupplement).length,
        porEscola: guides.map((g) => ({
          school: g.school.name, number: g.number, isSupplement: g.isSupplement, reason: g.reason,
          confirmed: !!g.confirmedAt, confirmedAt: g.confirmedAt, route: g.route,
          items: g.items.map((i) => ({ product: prodName(i.productId), qty: i.quantity, unit: i.unit })),
        })),
      },
      pedidos,
    });
  }

  const now = new Date();
  // todas as semanas — o calendário do painel navega qualquer mês sem falsos "sem registro"
  const weeksAll = await db.week.findMany({ orderBy: { startDate: "asc" } });
  // janela viva para pendências: 2 recentes + semanas a partir de now−35d
  const cutoff = new Date(now.getTime() - 35 * 86400000);
  const recent = await db.week.findMany({
    where: { startDate: { lt: cutoff } },
    orderBy: { startDate: "desc" },
    take: 2,
  });
  const all = [...recent.reverse(), ...weeksAll.filter((w) => w.startDate >= cutoff)];

  const pendencias: { kind: string; label: string; weekId?: string }[] = [];
  // v0.17 — fim do N+1 das pendências: antes eram 2–3 consultas POR semana
  // (entries distintas + count de escolas + guias pendentes, tudo dentro do
  // loop); agora 3 consultas no total, agrupadas por semana
  // v0.49 — padaria/produção (isProduction) não lança — fora da base do
  // "sem lançar" (mesma régua do closeCheck); o denominador do progresso
  // acompanha. Escolas ativas só.
  const totalSchools = await db.school.count({ where: { active: true, isProduction: false } });
  const horizon = new Date(now.getTime() + 14 * 86400000);
  const inWindow = all.filter((w) => w.startDate <= horizon);
  const openIds = inWindow.filter((w) => w.status === "ABERTA").map((w) => w.id);
  const sentIds = inWindow.filter((w) => w.status === "ENVIADA").map((w) => w.id);
  // v0.46 — lançamento REAL (quantity > 0): linha que só existe como artefato
  // da 2ª digitação (quantity 0) não conta a escola como "lançou" — o painel
  // e o fechamento (closeCheck) passam a usar a MESMA régua
  // v0.56 — a contagem de escolas com lançamento passou a cobrir TODAS as
  // semanas abertas (não só as da janela de pendências): o calendário usa
  // `escolasCom` para decidir se o clique abre o preview ou vai direto para
  // a grade de lançamento. Continua sendo 1 groupBy só.
  const openAllIds = weeksAll.filter((w) => w.status === "ABERTA").map((w) => w.id);
  const entryRows = openAllIds.length
    ? await db.weekEntry.groupBy({ by: ["weekId", "schoolId"], where: { weekId: { in: openAllIds }, quantity: { gt: 0 } } })
    : [];
  const schoolsWithEntries = new Map<string, number>();
  // v0.49 — ids de escolas ATIVAS: escola que lançou e depois foi inativada
  // não conta no numerador (o painel chegou a mostrar "27/26 escolas" — >100%)
  const activeIds = new Set(
    (await db.school.findMany({ where: { active: true }, select: { id: true } })).map((s) => s.id),
  );
  for (const r of entryRows) {
    if (!activeIds.has(r.schoolId)) continue;
    schoolsWithEntries.set(r.weekId, (schoolsWithEntries.get(r.weekId) ?? 0) + 1);
  }

  const live = weeksAll.map((w) => ({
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
    // v0.56 — escolas com lançamento real nesta semana (ABERTA); nas demais
    // situações é null — quem lê só olha este campo com a semana aberta
    escolasCom: w.status === "ABERTA" ? schoolsWithEntries.get(w.id) ?? 0 : null,
  }));
  // v0.46 — escolas com lançamento NÃO conferido por semana aberta (a
  // pendência que TRAVA o fechamento e que o painel nunca mostrou): linhas
  // sem 2ª digitação, divergentes ou "só na conferência" — mesma regra da
  // tela e do closeCheck
  const checkRows = openIds.length
    ? await db.weekEntry.findMany({
        where: { weekId: { in: openIds } },
        select: { weekId: true, schoolId: true, quantity: true, quantity2: true },
      })
    : [];
  const semConferencia = new Map<string, Set<string>>(); // weekId → schoolIds
  for (const r of checkRows) {
    const pend =
      (r.quantity > 0 && (r.quantity2 === null || r.quantity2 === undefined)) ||
      (r.quantity2 !== null && r.quantity2 !== undefined && Math.abs(r.quantity2 - r.quantity) >= 0.001) ||
      (r.quantity <= 0 && r.quantity2 !== null && r.quantity2 !== undefined && r.quantity2 > 0);
    if (!pend) continue;
    let set = semConferencia.get(r.weekId);
    if (!set) { set = new Set(); semConferencia.set(r.weekId, set); }
    set.add(r.schoolId);
  }
  const guideRows = sentIds.length
    ? await db.dispatchGuide.groupBy({
        by: ["weekId"],
        where: { weekId: { in: sentIds }, confirmedAt: null, isSupplement: false },
        _count: { _all: true },
      })
    : [];
  const pendGuides = new Map(guideRows.map((r) => [r.weekId, r._count._all]));
  for (const w of inWindow) {
    if (w.status === "ABERTA") {
      const faltam = totalSchools - (schoolsWithEntries.get(w.id) ?? 0);
      if (faltam > 0) {
        pendencias.push({
          kind: "lancamento",
          label: w.closeDue < now
            ? `Semana ${fmtBR(w.startDate)} — fechamento atrasado (${faltam} escolas sem lançar)`
            : `Semana ${fmtBR(w.startDate)} — ${faltam} escolas sem lançar · fecha ${fmtBR(w.closeDue)}`,
          weekId: w.id,
        });
      }
      // v0.46 — a pendência que TRAVA o fechamento, agora visível no painel
      const conf = semConferencia.get(w.id)?.size ?? 0;
      if (conf > 0) {
        pendencias.push({
          kind: "conferencia",
          label: `Semana ${fmtBR(w.startDate)} — ${conf} escolas sem conferência (2ª digitação) — trava o fechamento`,
          weekId: w.id,
        });
      }
    }
    if (w.status === "FECHADA") {
      pendencias.push({ kind: "distribuir", label: `Semana ${fmtBR(w.startDate)} — fechada, aguardando distribuição e envio`, weekId: w.id });
    }
    if (w.status === "ENVIADA") {
      const pend = pendGuides.get(w.id) ?? 0;
      if (pend > 0) {
        pendencias.push({ kind: "despacho", label: `Semana ${fmtBR(w.startDate)} — ${pend} guias a confirmar despacho`, weekId: w.id });
      }
    }
  }

  // Estoque: disponível por produto (físico − comprometido) — alerta quando ≤ 0
  // v0.17 — mesmo motor do Estoque CD (stockLayers): UMA implementação da
  // verdade (o painel recalculava na mão — 2ª cópia da mesma conta, que um
  // dia ia divergir)
  const prods = await db.product.findMany({ where: { isStockable: true, active: true } });
  const layers = await stockLayers(prods.map((p) => p.id));
  const alerts = prods
    .map((p) => ({ name: p.name, available: layers.get(p.id)?.available ?? 0, unit: p.unit }))
    // D9 (v0.58): a faixa diz "disponível negativo" — item com disponível
    // exatamente 0 (sem estoque e sem reserva) não tem nada a cobrir
    .filter((p) => p.available < 0)
    .sort((a, b) => a.available - b.available);

  // v0.18 — semana em andamento (card de abertura do Iniciar): a cabeça do
  // ciclo semanal. ABERTA mais antiga (a próxima a fechar — atrasada ou não);
  // sem abertas, a FECHADA mais antiga (distribuir); sem fechadas, a ENVIADA
  // mais recente (entregas em curso); nada na janela viva → a próxima semana
  // do calendário (ex.: ano recém-preparado, primeira semana ainda longe).
  const porInicio = (a: { startDate: Date }, b: { startDate: Date }) => a.startDate.getTime() - b.startDate.getTime();
  const focus =
    inWindow.filter((w) => w.status === "ABERTA").sort(porInicio)[0] ??
    inWindow.filter((w) => w.status === "FECHADA").sort(porInicio)[0] ??
    [...inWindow].sort(porInicio).reverse().find((w) => w.status === "ENVIADA") ??
    weeksAll.filter((w) => w.startDate > now).sort(porInicio)[0] ??
    null;
  const atual = focus ? {
    id: focus.id,
    label: `Semana ${fmtBR(focus.startDate)}`,
    status: focus.status,
    startDate: focus.startDate,
    closeDue: focus.closeDue,
    closeLate: focus.status === "ABERTA" && focus.closeDue < now,
    dispatchFrom: focus.dispatchFrom,
    dispatchTo: focus.dispatchTo,
    deliveryDate: focus.deliveryDate,
    note: focus.note,
    // ABERTA: quantas escolas já lançaram (do mesmo groupBy das pendências —
    // sem consulta extra); ENVIADA: guias do CD ainda a confirmar despacho
    progresso: focus.status === "ABERTA"
      ? { escolasCom: schoolsWithEntries.get(focus.id) ?? 0, totalEscolas: totalSchools }
      : null,
    guiasPend: focus.status === "ENVIADA" ? pendGuides.get(focus.id) ?? 0 : null,
    // v0.56 — mesma régua das semanas da lista: semana aberta sem lançamento
    escolasCom: focus.status === "ABERTA" ? schoolsWithEntries.get(focus.id) ?? 0 : null,
  } : null;

  // v0.6.11 — o herói da página inicial lê data.schoolPulse e data.resumo, que
  // a API nunca mandou: ficava "0/0 · 0% da rede", conferência 0/0 e
  // estimativa R$ 0 para sempre. Base do pulso = MESMA régua das pendências
  // (escolas ativas fora da padaria/produção); estado escola a escola pela
  // 2ª digitação (classifySchoolStatus do dashboard-pulse — o mesmo das
  // provas unitárias). Estimativa pela MESMA receita da grade
  // (estimateRef no semestre da semana) — o número do painel tem que bater
  // com o da tela de lançamento.
  let schoolPulse: SchoolPulseItem[] = [];
  let resumo: { totalLinhas: number; valorEstimado: number; estoqueCriticoTotal: number } | null = null;
  if (focus) {
    const pulseSchools = await db.school.findMany({
      where: { active: true, isProduction: false },
      orderBy: { name: "asc" },
      select: { id: true, name: true, phase: true },
    });
    const focusEntries = await db.weekEntry.findMany({
      where: { weekId: focus.id },
      select: { schoolId: true, productId: true, quantity: true, quantity2: true },
    });
    const rowsBySchool = new Map<string, { quantity: number; quantity2: number | null }[]>();
    for (const e of focusEntries) {
      let arr = rowsBySchool.get(e.schoolId);
      if (!arr) { arr = []; rowsBySchool.set(e.schoolId, arr); }
      arr.push({ quantity: e.quantity, quantity2: e.quantity2 == null ? null : Number(e.quantity2) });
    }
    schoolPulse = pulseSchools.map((s) => {
      const cls = classifySchoolStatus(rowsBySchool.get(s.id) ?? []);
      return { id: s.id, name: s.name, phase: s.phase, status: cls.status, itens: cls.itens, pendentesConf: cls.pendentesConf };
    });

    const lancados = focusEntries.filter((e) => e.quantity > 0);
    const productIds = [...new Set(lancados.map((e) => e.productId))];
    const prodRows: { id: string; price: unknown; price2: unknown }[] = productIds.length
      ? await db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, price: true, price2: true } })
      : [];
    const licitRows: { productId: string; price: unknown; price2: unknown }[] = productIds.length
      ? await db.licitation.findMany({
          where: { productId: { in: productIds }, active: true },
          select: { productId: true, price: true, price2: true },
        })
      : [];
    const refById = new Map<string, { price: number; price2: number | null }>(
      prodRows.map((p) => [p.id, { price: Number(p.price), price2: p.price2 == null ? null : Number(p.price2) }]),
    );
    const licitsByProduct = new Map<string, { price: number; price2: number | null }[]>();
    for (const l of licitRows) {
      const arr = licitsByProduct.get(l.productId) ?? [];
      arr.push({ price: Number(l.price), price2: l.price2 == null ? null : Number(l.price2) });
      licitsByProduct.set(l.productId, arr);
    }
    let valor = 0;
    for (const e of lancados) {
      const ref = refById.get(e.productId) ?? { price: 0, price2: null };
      valor += e.quantity * estimateRef(licitsByProduct.get(e.productId) ?? [], ref, focus.semester);
    }
    resumo = {
      totalLinhas: lancados.length,
      valorEstimado: Math.round(valor * 100) / 100,
      estoqueCriticoTotal: alerts.length,
    };
  }

  return NextResponse.json({ weeks: live, pendencias, estoqueAlertas: alerts.slice(0, 8), atual, schoolPulse, resumo });
}
