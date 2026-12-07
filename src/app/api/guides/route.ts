import { NextResponse } from "next/server";
import { db, lockWeek } from "@/lib/db";
import { requireSession, isGestor, canMoveStock } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { confirmGuideStock, lockStock, stockLayers } from "@/lib/estoque";
import { fmtBR } from "@/lib/calendar";
import { resolveUserNames } from "@/lib/usernames";
import { leCorpo, corpoRuim } from "@/lib/body";

// /api/guides — guias de despacho do CD (2 vias) + confirmação + suplemento
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const guides = await db.dispatchGuide.findMany({ where: { weekId } });
  const items = await db.dispatchGuideItem.findMany({ where: { guideId: { in: guides.map((g) => g.id) } } });
  const schools = await db.school.findMany();
  const products = await db.product.findMany();
  const prodById = new Map(products.map((p) => [p.id, p]));
  const schoolById = new Map(schools.map((s) => [s.id, s]));
  // v0.17 — confirmedBy guarda o ID do usuário; o impresso mostra o NOME
  // (antes: guias confirmadas pelo fluxo normal exibiam o ID cru em "por …")
  const confirmers = await resolveUserNames(guides.map((g) => g.confirmedBy ?? ""));

  const out = guides
    .sort((a, b) => a.number - b.number)
    .map((g) => ({
      id: g.id, number: g.number, school: schoolById.get(g.schoolId)?.name ?? "?",
      schoolId: g.schoolId, route: g.route, isSupplement: g.isSupplement, reason: g.reason,
      generatedAt: g.generatedAt.toISOString(), confirmedAt: g.confirmedAt?.toISOString() ?? null,
      confirmedBy: g.confirmedBy ? (confirmers.get(g.confirmedBy) ?? g.confirmedBy) : null,
      contactName: schoolById.get(g.schoolId)?.contactName ?? null,
      items: items.filter((i) => i.guideId === g.id).map((i) => ({
        productId: i.productId, product: prodById.get(i.productId)?.name ?? "?",
        licitCode: prodById.get(i.productId)?.licitCode ?? null,
        approvedBrand: prodById.get(i.productId)?.approvedBrand ?? null,
        quantity: i.quantity, unit: i.unit,
      })),
    }));

  return NextResponse.json({
    week: { id: week.id, label: `Semana ${fmtBR(week.startDate)}`, status: week.status, dispatchFrom: week.dispatchFrom, dispatchTo: week.dispatchTo },
    guides: out,
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  // D12 (v0.59): corpo que não é objeto (null, lista, texto) responde 400 em
  // vez de derrubar a rota com TypeError ao ler body.action
  const body = (await leCorpo(req)) as {
    action: string; guideId?: string; guideIds?: string[];
    weekId?: string; schoolId?: string; items?: { productId: string; quantity: number }[]; reason?: string;
  } | null;
  if (!body) return corpoRuim();

  // Confirmar despacho físico (estocista/admin) — baixa o estoque
  // v0.16 — a baixa é atômica (transação com trava na guia): clique duplo ou
  // 2 abas confirmando juntas = só a primeira baixa, a segunda recebe 409.
  if (body.action === "confirm" && body.guideId) {
    if (!canMoveStock(me)) {
      return NextResponse.json({ error: "Somente Adm, Nutricionista ou estoquista confirma despacho" }, { status: 403 });
    }
    // v0.44 — confirmedBy grava o ID sempre (antes este caminho gravava o
    // NOME e o suplemento gravava o ID: metade do histórico não casava com
    // a outra). O nome é resolvido na leitura (resolveUserNames acima).
    const res = await confirmGuideStock(body.guideId, me.id);
    if (res.blocked) {
      // v0.45 — semana reaberta/em reedição recusa despacho (antes confirmava
      // com as quantidades antigas e corrompia o comprometido)
      return NextResponse.json({ error: res.blocked }, { status: 409 });
    }
    if (res.already) {
      const g = await db.dispatchGuide.findUnique({ where: { id: body.guideId } });
      if (!g) return NextResponse.json({ error: "Guia inexistente" }, { status: 404 });
      return NextResponse.json({ error: "Guia já confirmada" }, { status: 409 });
    }
    const w = await db.week.findUnique({ where: { id: res.weekId ?? "" }, select: { startDate: true } });
    await sign({
      userId: me.id, userName: me.name, action: "DESPACHAR", entity: "guia", entityId: body.guideId,
      detail: { numero: res.number, escola: res.schoolId, itens: res.itens, semana: w ? fmtBR(w.startDate) : "" },
    });
    return NextResponse.json({ ok: true, itens: res.itens });
  }

  // Despachar em LOTE (rota inteira em 1 clique) — mesma baixa da confirmação
  // individual, guia por guia (cada guia é uma transação própria: se uma
  // falhar, as outras continuam e o CD vê na tela qual ficou para trás).
  // Pula silenciosamente as já despachadas e as suplementares (estas baixam
  // o estoque na própria criação — confirmar de novo seria baixa dupla).
  if (body.action === "confirm-batch" && Array.isArray(body.guideIds)) {
    if (!canMoveStock(me)) {
      return NextResponse.json({ error: "Somente Adm, Nutricionista ou estoquista confirma despacho" }, { status: 403 });
    }
    let count = 0;
    let blocked = 0;
    for (const id of body.guideIds) {
      const res = await confirmGuideStock(id, me.id); // v0.44 — ID, não nome
      if (res.already) continue; // já confirmada ou suplementar — pula
      if (res.blocked) { blocked++; continue; } // v0.45 — semana reaberta: pula, não baixa
      count++;
      const w = await db.week.findUnique({ where: { id: res.weekId ?? "" }, select: { startDate: true } });
      await sign({
        userId: me.id, userName: me.name, action: "DESPACHAR", entity: "guia", entityId: id,
        detail: { numero: res.number, escola: res.schoolId, itens: res.itens, semana: w ? fmtBR(w.startDate) : "", lote: true },
      });
    }
    return NextResponse.json({ ok: true, count, ...(blocked > 0 ? { blocked } : {}) });
  }

  // Lançamento extra pós-despacho (guia suplementar) — só acréscimo, com motivo
  if (body.action === "supplement" && body.weekId && body.schoolId && Array.isArray(body.items)) {
    if (!isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista lança extra" }, { status: 403 });
    if (!body.reason || body.reason.trim().length < 3) {
      return NextResponse.json({ error: "Motivo obrigatório" }, { status: 422 });
    }
    const week = await db.week.findUnique({ where: { id: body.weekId } });
    if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    if (week.status !== "ENVIADA") {
      return NextResponse.json({ error: "Lançamento extra só existe em semana enviada — reabra e edite normalmente" }, { status: 409 });
    }
    if (body.items.length === 0) return NextResponse.json({ error: "Itens vazios" }, { status: 422 });

    const products = await db.product.findMany({ where: { id: { in: body.items.map((i) => i.productId) } } });
    const school = await db.school.findUnique({ where: { id: body.schoolId } });
    if (!school) return NextResponse.json({ error: "Escola inexistente" }, { status: 404 });

    // v0.49 — validação ANTES de gravar: itens inválidos (produto
    // desconhecido, não-estocável, quantidade ≤ 0) não passam mais em
    // silêncio — voltam nomeados no 422 (a auditoria contava o que foi
    // ENVIADO, não o que foi APLICADO). E guia suplementar CONFIRMADA não
    // nasce mais VAZIA: "nenhum item válido" criava a guia com confirmedAt
    // gravado e NADA dentro — documento fantasma para sempre.
    const valid: { it: (typeof body.items)[number]; qty: number; p: (typeof products)[number] }[] = [];
    const invalid: string[] = [];
    for (const it of body.items) {
      const p = products.find((x) => x.id === it.productId);
      if (!p) { invalid.push(`produto desconhecido (${it.productId})`); continue; }
      if (!p.isStockable) { invalid.push(`${p.name} (não é estocável)`); continue; }
      // v0.54 — quantidade normalizada ANTES do teste: string "5" passava no
      // "it.quantity > 0" (comparação frouxa) e explodia no createMany do
      // Prisma, que exige number. Agora vira 422 nomeado, como os demais.
      const qty = Number(it.quantity);
      if (!Number.isFinite(qty) || !(qty > 0)) { invalid.push(`${p.name} (quantidade ≤ 0)`); continue; }
      valid.push({ it, qty, p });
    }
    if (invalid.length > 0) {
      return NextResponse.json(
        { error: `Itens inválidos — nada gravado: ${invalid.join("; ")}` },
        { status: 422 },
      );
    }
    if (valid.length === 0) {
      return NextResponse.json({ error: "Nenhum item válido — guia suplementar não nasce vazia" }, { status: 422 });
    }

    // v0.6.9 — a guia suplementar baixa o estoque AGORA: não pode passar do
    // disponível (antes 500 kg com 21 kg disponíveis despachava e deixava o
    // físico negativo em silêncio). v0.6.15 — a conferência do disponível
    // entrou PARA DENTRO da transação, depois das travas: era lida LÁ FORA —
    // um suplemento junto com uma baixa/perda manual do mesmo item, ou dois
    // suplementos de semanas diferentes, liam os dois o MESMO disponível e
    // os dois passavam. O lockWeek serializa os suplementos da mesma semana;
    // o lockStock por produto (em ordem de id, para duas requisições nunca se
    // travarem em cruz) serializa com a baixa manual, a perda e a contagem.
    class SuplementoRecusado extends Error {
      constructor(msg: string, readonly status: number) { super(msg); }
    }
    let guideId: string;
    try {
      guideId = await db.$transaction(async (tx) => {
        // v0.51 — mesma trava lógica das demais mutações do ciclo (padrão
        // v0.43/v0.45): o status era conferido LÁ FORA, antes da transação —
        // uma reabertura exatamente durante um suplemento em voo deixava a
        // guia nascer em semana ABERTA. O lockWeek serializa contra
        // reabrir/fechar/distribuir, e o status é re-conferido AQUI dentro.
        await lockWeek(tx, body.weekId!);
        const fresh = await tx.week.findUnique({ where: { id: body.weekId! }, select: { status: true } });
        if (fresh?.status !== "ENVIADA") {
          throw new SuplementoRecusado("Semana reaberta em andamento — lançamento extra cancelado; edite pela grade normal", 409);
        }
        // v0.43 — trava a linha da semana ANTES de calcular o número: dois
        // suplementos simultâneos liam o mesmo max+1 e geravam número IGUAL
        // (o schema não tem unique em semana+nº p/ segurar). O UPDATE pega o
        // lock de linha do Postgres — o segundo espera o primeiro commitar e
        // só então lê o máximo já com o número novo dele.
        await tx.week.update({ where: { id: body.weekId! }, data: { note: week.note } });

        // v0.6.15 — disponível relido AQUI, com o produto travado. A soma é
        // por produto: dois itens repetidos no mesmo pedido não passam mais
        // um por um se, juntos, passarem do disponível.
        for (const pid of [...new Set(valid.map((v) => v.p.id))].sort()) await lockStock(tx, pid);
        const camadas = await stockLayers(valid.map((v) => v.p.id), tx);
        const pedidoPorProduto = new Map<string, number>();
        for (const v of valid) pedidoPorProduto.set(v.p.id, (pedidoPorProduto.get(v.p.id) ?? 0) + v.qty);
        const acima = [...pedidoPorProduto].filter(([pid, qtd]) => qtd > (camadas.get(pid)?.available ?? 0) + 0.001);
        if (acima.length > 0) {
          throw new SuplementoRecusado(
            `Saída maior que o disponível no CD — nada gravado: ${acima
              .map(([pid, qtd]) => `${valid.find((v) => v.p.id === pid)!.p.name} (pedido ${qtd}, disponível ${camadas.get(pid)?.available ?? 0} ${valid.find((v) => v.p.id === pid)!.p.unit})`)
              .join("; ")}. Para compra, use pedido extra.`,
            422,
          );
        }

        const maxNum = await tx.dispatchGuide.findFirst({ where: { weekId: body.weekId! }, orderBy: { number: "desc" } });
        // Nasce CONFIRMADA: a baixa do estoque acontece agora, na própria criação
        // — não há um 2º momento de despacho físico, e o botão "confirmar" nem
        // deve aparecer para ela (seria baixa dupla).
        const guide = await tx.dispatchGuide.create({
          data: {
            weekId: body.weekId!, schoolId: body.schoolId!, number: (maxNum?.number ?? 0) + 1,
            isSupplement: true, reason: body.reason, route: school!.route ?? null,
            confirmedAt: new Date(), confirmedBy: me.id,
          },
        });
        await tx.dispatchGuideItem.createMany({
          data: valid.map((v) => ({ guideId: guide.id, productId: v.it.productId, quantity: v.qty, unit: v.p!.unit })),
        });
        await tx.stockMovement.createMany({
          data: valid.map((v) => ({
            productId: v.it.productId, type: "DESPACHO" as const, quantity: v.qty,
            weekId: body.weekId!, schoolId: body.schoolId!, createdBy: me.id,
            note: `Suplemento: ${body.reason}`,
          })),
        });
        return guide.id;
      }, { timeout: 30000, maxWait: 15000 });
    } catch (e) {
      // v0.6.15 — recusa devolve o motivo na tela (antes o erro de dentro da
      // transação virava 500 genérico)
      if (e instanceof SuplementoRecusado) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
    await sign({
      userId: me.id, userName: me.name, action: "SUPLEMENTO", entity: "guia", entityId: guideId,
      reason: body.reason,
      detail: { escola: school.name, itens: valid.length, semana: fmtBR(week.startDate) },
    });
    return NextResponse.json({ ok: true, guideId, applied: valid.length });
  }

  return NextResponse.json({ error: "Ação desconhecida" }, { status: 400 });
}
