import { db, lockWeek } from "./db";
import { sign } from "./audit";
import { fitSchools, isDeficit, pctRanges, type SplitSchool } from "./split";

// ─────────────────────────────────────────────────────────────────────────────
// LRV Alimenta — Motor de distribuição (perecíveis) · v0.6
//
//   1. Um único limitador: o SALDO disponível do fornecedor (trava dura —
//      o slider da tela nunca passa do % que o saldo permite)
//   2. Produto com 2+ fornecedores: divisão em % — o resto do pedido se
//      divide entre os demais, proporcional ao saldo
//   3. Escola nunca é quebrada em 2 fornecedores — o encaixe automático
//      aproxima os % (rodízio como desempate)
//   4. Déficit (pedido > soma dos saldos): não trava — o pedido segue e o
//      excedente vira pendência do fornecedor que receber (avisado na tela)
//
// v0.16 — applyPlan grava TUDO numa única transação (encaixes, pedidos REV,
// guias de estocáveis e o avanço para ENVIADA): ou a semana inteira é
// distribuída, ou nada é — nunca mais uma distribuição pela metade. As
// gravações são em lote (createMany com ids gerados aqui), poucas viagens ao
// banco: cabe com folga no limite de tempo da Vercel.
// ─────────────────────────────────────────────────────────────────────────────

export interface PlanSupplier {
  licitId: string; supplierId: string; supplierName: string;
  licitName: string | null; balance: number; balanceTotal: number | null;
  // v0.20 — preço licitado DESTE fornecedor (mesmo produto, 2 fornecedores
  // = 2 valores diferentes: aparece no chip da distribuição para decidir
  // o corte e sai no pedido impresso de cada um)
  price: number;
}
export interface PlanProduct {
  productId: string; productName: string; unit: string; total: number; category: string;
  suppliers: PlanSupplier[];          // ordenados por nome do fornecedor
  schools: SplitSchool[];             // quem pediu (o encaixe é calculado na tela)
  lastSupplier: Record<string, string>; // rodízio: último fornecedor por escola
}

// Sugere o plano da semana: quem pediu cada perecível e quais fornecedores
// têm saldo. A divisão em % é feita na tela (default proporcional ao saldo).
// v0.16 — item licitado de fornecedor INATIVO não entra (fornecedor inativado
// com histórico sai da distribuição sem quebrar os pedidos antigos).
export async function suggestPlan(weekId: string): Promise<PlanProduct[]> {
  const entries = await db.weekEntry.findMany({
    where: { weekId, product: { isStockable: false } },
    include: { product: true, school: true },
  });
  if (entries.length === 0) return [];

  const byProduct = new Map<string, typeof entries>();
  for (const e of entries) {
    const arr = byProduct.get(e.productId) ?? [];
    arr.push(e);
    byProduct.set(e.productId, arr);
  }
  const productIds = [...byProduct.keys()];

  // histórico de rodízio: último fornecedor por (produto, escola) em semanas
  // anteriores. v0.44 — só os produtos DESTA semana: o fit.findMany trazia o
  // ano inteiro (45 semanas × 26 escolas × todos os produtos) para usar um
  // punhado de chaves — a tela de distribuição abria mais devagar a cada
  // semana de histórico.
  const week = await db.week.findUnique({ where: { id: weekId } });
  // v0.49 — o rodízio não zera na virada do ano: o histórico agora cobre os
  // últimos ~400 dias e NÃO o yearId da semana — em janeiro, o "último
  // fornecedor" de dezembro do ano anterior tinha sumido do filtro e o
  // encaixe voltava a repetir fornecedor. Janela limitada preserva a
  // performance da v0.44 (só os produtos desta semana, poucas linhas).
  const rotFrom = week ? new Date(week.startDate.getTime() - 400 * 86400000) : null;
  const pastFits = week && rotFrom
    ? await db.fit.findMany({
        where: {
          productId: { in: productIds },
          week: { startDate: { lt: week.startDate, gte: rotFrom } },
        },
        include: { week: true },
      })
    : [];
  const lastSupplierAll = new Map<string, string>();
  for (const f of pastFits.sort((a, b) => a.week.startDate.getTime() - b.week.startDate.getTime())) {
    lastSupplierAll.set(`${f.productId}:${f.schoolId}`, f.supplierId);
  }

  // v0.44 — TODAS as licitações dos produtos da semana em UMA consulta (era
  // 1 findMany por produto dentro do loop — N+1 clássico: 40 perecíveis =
  // 40 idas ao banco antes de desenhar a tela). Ordenação por nome do
  // fornecedor feita em memória, igual ao orderBy antigo.
  const licitsAll = productIds.length
    ? await db.licitation.findMany({
        where: { productId: { in: productIds }, active: true, supplier: { active: true } },
        include: { supplier: true },
      })
    : [];
  const licitsByProduct = new Map<string, typeof licitsAll>();
  for (const l of licitsAll) {
    const arr = licitsByProduct.get(l.productId) ?? [];
    arr.push(l);
    licitsByProduct.set(l.productId, arr);
  }

  const plans: PlanProduct[] = [];
  for (const [productId, list] of byProduct) {
    const product = list[0].product;
    const licits = (licitsByProduct.get(productId) ?? [])
      .slice()
      .sort((a, b) => a.supplier.name.localeCompare(b.supplier.name, "pt-BR"));
    // v0.46 — a capacidade da escola vem junto (só para EXIBIÇÃO na tela de
    // distribuição; o motor de encaixe continua usando o pedido)
    const schools: SplitSchool[] = list.map((e) => ({
      schoolId: e.schoolId, schoolName: e.school.name, quantity: e.quantity,
      students: e.school.totalStudents, mealsPerDay: e.school.mealsPerDay,
      isProduction: e.school.isProduction,
    }));
    const total = list.reduce((s, e) => s + e.quantity, 0);

    if (licits.length === 0) {
      // sem licitação ativa: entra só para visualizar (não gera pedido)
      plans.push({
        productId, productName: product.name, unit: product.unit, total,
        category: product.category, suppliers: [], schools, lastSupplier: {},
      });
      continue;
    }

    const suppliers: PlanSupplier[] = licits.map((l) => ({
      licitId: l.id, supplierId: l.supplierId, supplierName: l.supplier.name,
      licitName: l.licitName, balance: l.balance, balanceTotal: l.balanceTotal,
      price: Number(l.price), // v0.44 — Decimal(12,2) → number na borda
    }));
    const lastSupplier: Record<string, string> = {};
    for (const s of schools) {
      const last = lastSupplierAll.get(`${productId}:${s.schoolId}`);
      if (last) lastSupplier[s.schoolId] = last;
    }
    plans.push({
      productId, productName: product.name, unit: product.unit, total,
      category: product.category, suppliers, schools, lastSupplier,
    });
  }
  return plans;
}

export interface ApplyPlanItem {
  productId: string;
  suppliers: { licitId: string; pct: number }[]; // divisão em % definida na tela
}

// Confirma o plano: valida os % (trava de saldo), refaz o encaixe com o mesmo
// motor da tela, salva Fits, pedidos (REV) e guias de estocáveis do CD.
export async function applyPlan(
  weekId: string, plans: ApplyPlanItem[], userName: string, userId: string,
): Promise<{ orders: number; guides: number }> {
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) throw new Error("Semana inexistente");

  // recalcula do banco — mesma fonte que alimentou a tela
  const suggested = new Map((await suggestPlan(weekId)).map((p) => [p.productId, p]));
  const unitByProduct = new Map([...suggested.values()].map((p) => [p.productId, p.unit]));
  const fitsData: { productId: string; schoolId: string; quantity: number; supplierId: string }[] = [];

  // v0.45 — payload PARCIAL não passa mais em silêncio: produto com fornecedor
  // que não veio no corpo = erro com nomes (antes o produto era pulado sem fit
  // nem pedido e a semana ia para ENVIADA como se estivesse completa —
  // "fantasma ausente" na bandeja do contratos). A tela oficial envia todos;
  // corrida tela↔servidor ou chamada direta à API agora falham alto.
  const missing = [...suggested.values()]
    .filter((p) => p.suppliers.length > 0 && !plans.some((x) => x.productId === p.productId));
  if (missing.length > 0) {
    throw new Error(
      `Plano incompleto — faltou definir % para: ${missing.map((m) => m.productName).join(", ")}. Recarregue a distribuição e confirme de novo.`
    );
  }

  for (const p of plans) {
    const plan = suggested.get(p.productId);
    if (!plan) continue;
    if (plan.suppliers.length === 0) continue; // sem licitação — não gera pedido

    // pcts: normalizados para somar 100 (fornecedor único = 100 sempre)
    let pcts: number[];
    if (plan.suppliers.length === 1) {
      pcts = [100];
    } else {
      const raw = plan.suppliers.map((s) => {
        const found = p.suppliers.find((x) => x.licitId === s.licitId);
        if (!found) throw new Error(`Fornecedor sem % definido para ${plan.productName}`);
        if (!Number.isFinite(found.pct) || found.pct < -0.01 || found.pct > 100.01) {
          throw new Error(`% inválido para ${plan.productName}`);
        }
        return found.pct;
      });
      const sum = raw.reduce((s, x) => s + x, 0);
      if (Math.abs(sum - 100) > 0.5) {
        throw new Error(`Os % de ${plan.productName} somam ${sum.toFixed(1)}% — precisa fechar 100%`);
      }
      pcts = raw.map((x) => (x / sum) * 100);
    }

    // TRAVA DURA: % dentro do que o saldo de cada fornecedor permite
    // (quando os saldos juntos cobrem o pedido)
    const balances = plan.suppliers.map((s) => s.balance);
    if (!isDeficit(balances, plan.total)) {
      const ranges = pctRanges(balances, plan.total);
      pcts.forEach((v, i) => {
        if (v < ranges[i].min - 0.5 || v > ranges[i].max + 0.5) {
          throw new Error(
            `${plan.productName}: ${Math.round(v)}% está fora do que o saldo do fornecedor permite`,
          );
        }
      });
    }

    // v0.53 — reler licitações frescas DENTRO da transação e revalidar os
    // mesmos ranges: os saldos usados acima vieram de um suggestPlan lido
    // FORA, e o sync-saldos (que atualiza balance sem lockWeek) pode ter
    // corrido no meio — a trava dura validava % contra saldos velhos e o
    // pedido ia além do empenhado real. O lockWeek abaixo serializa contra
    // fechar/reabrir/despachar, mas não contra o sync; esta re-checagem
    // cobre a janela. Erro alto (throw) = rollback total, como as outras
    // re-checagens.
    await db.$transaction(async (tx) => {
      const licits = await tx.licitation.findMany({
        where: { productId: p.productId, supplierId: { in: plan.suppliers.map((s) => s.supplierId) }, active: true, supplier: { active: true } },
        select: { supplierId: true, balance: true },
      });
      const freshBalances = plan.suppliers.map((s) => licits.find((l) => l.supplierId === s.supplierId)?.balance ?? s.balance);
      if (!isDeficit(freshBalances, plan.total)) {
        const freshRanges = pctRanges(freshBalances, plan.total);
        pcts.forEach((v, i) => {
          if (v < freshRanges[i].min - 0.5 || v > freshRanges[i].max + 0.5) {
            throw new Error(
              `${plan.productName}: ${Math.round(v)}% está fora do que o saldo do fornecedor permite (saldo atualizado) — recarregue a distribuição`,
            );
          }
        });
      }
    });

    // encaixe por escola inteira — mesma função que a tela usa para a prévia
    const targets = pcts.map((v) => (v / 100) * plan.total);
    const fit = fitSchools(
      plan.schools, balances, targets,
      plan.lastSupplier, plan.suppliers.map((s) => s.supplierId),
    );
    for (const [i, s] of plan.schools.entries()) {
      fitsData.push({
        productId: p.productId, schoolId: s.schoolId, quantity: s.quantity,
        supplierId: plan.suppliers[fit.keys[i]].supplierId,
      });
    }
  }

  // ── gravação: UMA transação para tudo ──────────────────────────────────────
  const result = await db.$transaction(async (tx) => {
    // v0.45 — trava advisory por semana ANTES das re-checagens: distribuir,
    // reabrir e confirmar despacho não intercalam mais suas transações
    await lockWeek(tx, weekId);
    // re-checagens DENTRO da transação (ninguém despacha/confere no meio)
    const w = await tx.week.findUnique({ where: { id: weekId }, select: { status: true } });
    if (!w) throw new Error("Semana inexistente");
    if (w.status === "ABERTA") throw new Error("Feche a semana antes de distribuir");
    const confirmed = await tx.dispatchGuide.count({ where: { weekId, confirmedAt: { not: null } } });
    if (confirmed > 0) throw new Error("Semana já despachada — use lançamento extra (suplemento)");

    // re-distribuição limpa o anterior (a semana ainda não despachou — garantido acima)
    await tx.fit.deleteMany({ where: { weekId } });
    // v0.29 — limpa TAMBÉM os pedidos semanais anteriores (e os itens deles).
    // Antes: mantinha os antigos e criava uma "REV" só para os fornecedores que
    // continuavam com encaixe — quem SAÍA da distribuição (saldo zerado no
    // contrato) nunca ganhava versão nova e ficava com a antiga como vigente
    // dele: o "pedido fantasma" no Impressos. Agora a semana é reconstruída do
    // zero: os pedidos gravados são exatamente os do plano atual. Extras
    // (isExtra=true) não são tocados.
    //
    // v0.42 — mas a VERSÃO dos pedidos recriados passa a ser INCREMENTAL por
    // fornecedor (maior versão existente + 1, contando os extras — o unique
    // do schema não distingue). A v0.29 resetava para 1 e quebrava a
    // idempotência da bandeja do contratos: a chave lá é
    // weekId:fornecedor:versão, então um pedido redistribuído (itens
    // DIFERENTES, mesma chave da v1) era ignorado para sempre se a v1 já
    // tinha sido confirmada. Com versão nova, redistribuir vira REV de
    // verdade: chave nova entra lá como PENDENTE e supera as antigas.
    const priorMax = await tx.supplierOrder.groupBy({
      by: ["supplierId"],
      where: { weekId },
      _max: { version: true },
    });
    const nextVersion = new Map(priorMax.map((r) => [r.supplierId, (r._max.version ?? 0) + 1]));
    await tx.supplierOrderItem.deleteMany({ where: { order: { weekId, isExtra: false } } });
    await tx.supplierOrder.deleteMany({ where: { weekId, isExtra: false } });
    const validFits = fitsData.filter((f) => f.quantity > 0);
    if (validFits.length > 0) {
      await tx.fit.createMany({
        data: validFits.map((f) => ({
          weekId, productId: f.productId, schoolId: f.schoolId,
          supplierId: f.supplierId, quantity: f.quantity, manual: false,
        })),
      });
    }

    // Pedidos por fornecedor — gravados de novo POR INTEIRO, com versão
    // INCREMENTAL (v0.42 — ver nota acima; histórico REV fica fora da semana
    // por decisão da v0.29: a auditoria registra a re-distribuição). Ids
    // gerados aqui para gravar pedido + itens em 2 INSERTs só.
    const bySupplier = new Map<string, { productId: string; schoolId: string; quantity: number }[]>();
    for (const f of validFits) {
      const arr = bySupplier.get(f.supplierId) ?? [];
      arr.push({ productId: f.productId, schoolId: f.schoolId, quantity: f.quantity });
      bySupplier.set(f.supplierId, arr);
    }
    let orders = 0;
    if (bySupplier.size > 0) {
      const orderRows = [...bySupplier.entries()].map(([supplierId, list]) => ({
        id: crypto.randomUUID(), weekId, supplierId,
        version: nextVersion.get(supplierId) ?? 1, createdBy: userId,
      }));
      await tx.supplierOrder.createMany({ data: orderRows });
      orders = orderRows.length;
      const orderItems = orderRows.flatMap((o) =>
        (bySupplier.get(o.supplierId) ?? []).map((f) => ({
          orderId: o.id, productId: f.productId, schoolId: f.schoolId,
          quantity: f.quantity, unit: unitByProduct.get(f.productId) ?? "",
        })),
      );
      if (orderItems.length > 0) await tx.supplierOrderItem.createMany({ data: orderItems });
    }

    // Guias de estocáveis (CD) — v0.45: RECONSTRUÍDAS a cada distribuição.
    // Antes só criava quando a semana estava zerada de guias (`count === 0`):
    // reabrir → editar → re-distribuir mantinha a guia com as quantidades
    // VELHAS e o CD despachava errado (e o confirm gravava RESERVA_RELEASE da
    // quantidade antiga — fantasma permanente no comprometido). Aqui não
    // existe guia confirmada (checado acima) nem suplementar (nasce
    // confirmada — ter uma já teria barrado a distribuição no mesmo check).
    await tx.dispatchGuideItem.deleteMany({ where: { guide: { weekId, isSupplement: false } } });
    await tx.dispatchGuide.deleteMany({ where: { weekId, isSupplement: false } });
    let guides = 0;
    const stockEntries = await tx.weekEntry.findMany({
      where: { weekId, product: { isStockable: true } },
      include: { product: true },
    });
    if (stockEntries.length > 0) {
      // numeração continua DEPOIS do que sobrou (defensivo: suplementar só
      // existiria se tivesse passado pela checagem de confirmadas)
      const baseNum =
        (await tx.dispatchGuide.aggregate({ where: { weekId }, _max: { number: true } }))._max.number ?? 0;
      const schools = await tx.school.findMany({ orderBy: { name: "asc" } });
      const bySchool = new Map<string, typeof stockEntries>();
      for (const e of stockEntries) {
        const arr = bySchool.get(e.schoolId) ?? [];
        arr.push(e);
        bySchool.set(e.schoolId, arr);
      }
      const guideRows: { id: string; weekId: string; schoolId: string; number: number; route: string | null }[] = [];
      let num = 0;
      for (const s of schools) {
        if (!bySchool.has(s.id)) continue;
        guideRows.push({ id: crypto.randomUUID(), weekId, schoolId: s.id, number: baseNum + ++num, route: s.route ?? null });
      }
      if (guideRows.length > 0) {
        await tx.dispatchGuide.createMany({ data: guideRows });
        guides = guideRows.length;
        const guideItems = guideRows.flatMap((g) =>
          (bySchool.get(g.schoolId) ?? []).map((e) => ({
            guideId: g.id, productId: e.productId, quantity: e.quantity, unit: e.product.unit,
          })),
        );
        await tx.dispatchGuideItem.createMany({ data: guideItems });
      }
    }

    // Semana avança para ENVIADA (pedidos enviados aos fornecedores). O
    // comentário sempre prometeu preservar a 1ª envia, mas o código quebrava
    // a própria promessa: após REABRIR (status ABERTA) o filtro
    // `not ENVIADA` casava de novo e o sentAt era SOBRESCRITO — a
    // "enviada em" do painel passava a mentir.
    // v0.50 — COALESCE mantém a data original quando ela já existe.
    await tx.$executeRaw`
      UPDATE controle."Week"
      SET "status" = 'ENVIADA', "sentAt" = COALESCE("sentAt", now())
      WHERE "id" = ${weekId} AND "status" <> 'ENVIADA'
    `;

    return { orders, guides };
  }, { timeout: 60000, maxWait: 15000 });

  await sign({
    userId, userName, action: "DISTRIBUIR", entity: "semana", entityId: weekId,
    detail: { produtos: plans.length, pedidos: result.orders, guias: result.guides },
  });

  return result;
}
