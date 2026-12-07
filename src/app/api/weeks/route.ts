import { NextResponse } from "next/server";
import type { Week } from "@prisma/client";
import { db, lockWeek } from "@/lib/db";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { fmtBR, pipelineDefaults, mondaysOf, semesterOf, CLOSE_HOUR_UTC } from "@/lib/calendar";
import { reserveWeek, releaseWeekReservations } from "@/lib/estoque";
import { closeCheck } from "@/lib/fechamento";
import { leCorpo, corpoRuim } from "@/lib/body";

// /api/weeks — GET lista | PATCH editar datas | POST ações (close/reopen/prepareYear)
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  // v0.44 — a correção única de closeDue legado (17:00→19:00 UTC, v0.19) saiu
  // daqui e virou o passo de banco do patch (db-v044.sql): escrever dentro de
  // um GET era efeito colateral escondido em toda listagem.
  const url = new URL(req.url);
  const year = Number(url.searchParams.get("year") ?? 0);

  // v0.44 — recorte do ano em UTC (datas "puras" vivem à meia-noite UTC —
  // getFullYear/setMonth LOCAIS deslocam o limite em servidor fora do fuso
  // UTC: a semana de 29/dez aparecia no ano seguinte)
  const weeks = await db.week.findMany(
    year
      ? { where: { startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } } }
      : undefined
  );
  weeks.sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
  return NextResponse.json({
    // v0.44 — years: os anos que EXISTEM no banco — são os botões do
    // calendário do Cadastros, que eram uma lista fixa hardcoded (chegava
    // 2029 e os botões acabavam antes do sistema).
    // v0.61 (D6) — SÓ anos reais: antes o GET acrescentava "ano corrente + 1"
    // na mesma lista (o fantasma do botão "Preparar") e o cliente não
    // conseguia saber se o ano seguinte já existia — oferecia um ano já
    // preparado. O alvo do "Preparar" agora é derivado no cliente desta lista
    // (cadastros.tsx).
    years: await db.year.findMany({
      select: { value: true },
      orderBy: { value: "asc" },
    }).then((ys) => ys.map((y) => y.value)),
    weeks: weeks.map((w) => ({
      id: w.id, label: `Semana ${fmtBR(w.startDate)}`, status: w.status,
      startDate: w.startDate, endDate: w.endDate, semester: w.semester,
      monthIndex: w.monthIndex, weekIndex: w.weekIndex, closeDue: w.closeDue,
      dispatchFrom: w.dispatchFrom, dispatchTo: w.dispatchTo, deliveryDate: w.deliveryDate,
      note: w.note, closedAt: w.closedAt, sentAt: w.sentAt, year: w.startDate.getUTCFullYear(),
    })),
  });
}

// v0.49 — datas recebidas como dia puro ("yyyy-mm-dd", o formato do diálogo):
// new Date("yyyy-mm-dd") nasce MEIA-NOITE UTC — para o closeDue isso quebrava
// a convenção v0.19 (19h UTC = 15h Cuiabá): semana editada "fechava" 19h mais
// cedo. closeDue puro nasce 19h UTC; as demais datas seguem meia-noite UTC.
const parseDayDate = (v: string, hourUTC?: number): Date => {
  if (hourUTC !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) {
    return new Date(`${v.trim()}T${String(hourUTC).padStart(2, "0")}:00:00.000Z`);
  }
  return new Date(v);
};

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });

  // D12 (v0.59): corpo que não é objeto responde 400 em vez de 500
  const body = (await leCorpo(req)) as {
    id?: string; startDate?: string; closeDue?: string; dispatchFrom?: string;
    dispatchTo?: string; deliveryDate?: string; note?: string | null;
    shiftFollowing?: boolean;
  } | null;
  if (!body) return corpoRuim();
  // v0.54 — corpo validado ANTES de tocar o banco: id ausente virava P2002/
  // P2025 cru (500) no findUnique, e data malformada ("xx" ou número)
  // virava Invalid Date que explodia no update com mensagem indecifrável.
  if (!body?.id || typeof body.id !== "string") {
    return NextResponse.json({ error: "id da semana obrigatório" }, { status: 422 });
  }
  const dateField = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
  const badDate = (["startDate", "closeDue", "dispatchFrom", "dispatchTo", "deliveryDate"] as const)
    .filter((k) => body[k] !== undefined && body[k] !== null)
    .filter((k) => {
      const d = new Date(body[k] as string);
      return !dateField(body[k]) || Number.isNaN(d.getTime());
    });
  if (badDate.length > 0) {
    return NextResponse.json({ error: `Data(s) inválida(s): ${badDate.join(", ")}` }, { status: 422 });
  }
  const week = await db.week.findUnique({ where: { id: body.id } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  // v0.49 — a semana não sai do ano dela: empurrar a startDate para janeiro
  // virava semestre/mês recalculados num Week ainda preso ao Year antigo —
  // a semana sumia das listagens do ano e os totais por ano divergiam.
  if (body.startDate && new Date(body.startDate).getUTCFullYear() !== week.startDate.getUTCFullYear()) {
    return NextResponse.json(
      { error: `A semana não pode sair do ano dela (${week.startDate.getUTCFullYear()}) — prepare o novo ano no calendário e monte as semanas lá.` },
      { status: 400 },
    );
  }

  const data: Record<string, unknown> = {};
  if (body.startDate) {
    const sd = new Date(body.startDate);
    const def = pipelineDefaults(sd);
    data.startDate = sd;
    data.endDate = def.endDate;
    data.closeDue = body.closeDue ? parseDayDate(body.closeDue, CLOSE_HOUR_UTC) : def.closeDue;
    data.dispatchFrom = body.dispatchFrom ? new Date(body.dispatchFrom) : def.dispatchFrom;
    data.dispatchTo = body.dispatchTo ? new Date(body.dispatchTo) : def.dispatchTo;
    data.deliveryDate = body.deliveryDate ? new Date(body.deliveryDate) : def.deliveryDate;
    data.semester = semesterOf(sd.getUTCMonth() + 1); // v0.44 — regra única (calendar.ts); mês em UTC
    data.monthIndex = sd.getUTCMonth() + 1;
  } else {
    for (const k of ["closeDue", "dispatchFrom", "dispatchTo", "deliveryDate"] as const) {
      const v = (body as unknown as Record<string, string | undefined>)[k];
      if (v) data[k] = k === "closeDue" ? parseDayDate(v, CLOSE_HOUR_UTC) : new Date(v);
    }
  }
  if (body.note !== undefined) data.note = body.note;

  // v0.14 — atalho "deslocar as semanas seguintes junto": em vez de arrastar
  // semana por semana no recesso/feriado, o Adm move UMA e assinala a opção;
  // todas as semanas seguintes do MESMO ano andam os mesmos dias (datas
  // relativas e horas personalizadas preservadas — é um deslocamento, não um
  // recálculo). Semestre/mês são recalculados a partir da nova data de início.
  // ⚠️ a própria semana editada fica FORA do UPDATE (id <> week.id): com a data
  // nova já gravada ela casaria no filtro "depois da data original" e seria
  // deslocada duas vezes.
  // v0.16 — a edição da semana e o deslocamento das seguintes acontecem na
  // MESMA transação, e as seguintes andam num UPDATE só (SQL com interval).
  // Antes eram N updates 1-a-1 SEM transação — numa ano cheio (~45 semanas)
  // podia estourar o tempo da função na Vercel e deixar o calendário
  // deslocado PELA METADE.
  const willShift = Boolean(body.shiftFollowing && body.startDate);
  const newStart = body.startDate ? new Date(body.startDate) : null;
  const deltaDays = willShift && newStart
    ? Math.round((newStart.getTime() - week.startDate.getTime()) / 86400000)
    : 0;

  let updated: Week | null = null;
  let moved = 0;
  if (willShift && deltaDays !== 0) {
    const r = await db.$transaction(async (tx) => {
      const u = await tx.week.update({ where: { id: body.id }, data });
      const n = await tx.$executeRaw`
        UPDATE controle."Week" SET
          "startDate"    = "startDate" + (${deltaDays} * interval '1 day'),
          "endDate"      = "endDate" + (${deltaDays} * interval '1 day'),
          "closeDue"     = "closeDue" + (${deltaDays} * interval '1 day'),
          "dispatchFrom" = "dispatchFrom" + (${deltaDays} * interval '1 day'),
          "dispatchTo"   = "dispatchTo" + (${deltaDays} * interval '1 day'),
          "deliveryDate" = "deliveryDate" + (${deltaDays} * interval '1 day'),
          "monthIndex"   = EXTRACT(MONTH FROM "startDate" + (${deltaDays} * interval '1 day'))::int,
          "semester"     = CASE
            WHEN EXTRACT(MONTH FROM "startDate" + (${deltaDays} * interval '1 day')) BETWEEN 2 AND 7 THEN 1
            ELSE 2 END
        WHERE "yearId" = ${week.yearId}
          AND "startDate" > ${week.startDate}
          AND "id" <> ${week.id}
          -- v0.49 — semana ENVIADA tem data histórica (a entrega aconteceu):
          -- o deslocamento não reescreve o passado. FECHADA/ABERTA seguintes
          -- andam junto (operação ainda por vir).
          AND "status" <> 'ENVIADA'
          -- v0.6.9 — o deslocamento não pode levar a semana para outro ano
          -- (ela sumiria das listagens do ano, que filtram por yearId)
          AND EXTRACT(YEAR FROM "startDate" + (${deltaDays} * interval '1 day')) = ${week.startDate.getUTCFullYear()}
      `;
      return { updated: u, moved: n };
    }, { timeout: 30000, maxWait: 15000 });
    updated = r.updated;
    moved = r.moved;
    if (moved > 0) {
      await sign({
        userId: me.id, userName: me.name, action: "UPDATE", entity: "semana", entityId: body.id,
        detail: { de: fmtBR(week.startDate), para: fmtBR(updated.startDate), deslocadas: moved, dias: deltaDays },
      });
    }
  } else {
    updated = await db.week.update({ where: { id: body.id }, data });
  }

  await sign({
    userId: me.id, userName: me.name, action: "UPDATE", entity: "semana", entityId: body.id,
    detail: { de: fmtBR(week.startDate), para: body.startDate ? fmtBR(new Date(body.startDate)) : "datas", note: body.note },
  });
  return NextResponse.json({
    ok: true,
    week: { id: updated.id, label: `Semana ${fmtBR(updated.startDate)}` },
    moved, deltaDays,
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });

  // D12 (v0.59): corpo que não é objeto (null, lista, texto) responde 400 em
  // vez de derrubar a rota com TypeError ao ler body.action
  const body = (await leCorpo(req)) as {
    action: string; weekId?: string; reason?: string; value?: number; acknowledge?: boolean;
  } | null;
  if (!body) return corpoRuim();

  if (body.action === "close" && body.weekId) {
    const week = await db.week.findUnique({ where: { id: body.weekId } });
    if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    if (week.status !== "ABERTA") return NextResponse.json({ error: "Semana não está aberta" }, { status: 409 });

    // v0.2 — checagem pré-fechamento: nunca mais fecha no escuro.
    // v0.4 — a tela de checagem também abre quando há escolas sem conferência
    //        cega, mesmo sem nenhum aviso vermelho.
    // v0.6.1 — escolas com lançamento não conferidas TRAVAM o fechamento:
    //        trava dura, o acknowledge não passa por cima (regra do gestor).
    //        Itens acima do saldo / sem saldo (empenho pendente) seguem como
    //        aviso contornável — "fechar mesmo assim".
    const check = await closeCheck(week.id);
    if (check.escolasNaoConferidas.length > 0) {
      return NextResponse.json({ requiresAck: true, blocked: true, check });
    }
    if (!body.acknowledge && check.warnings > 0) {
      return NextResponse.json({ requiresAck: true, check });
    }

    // v0.16 — fechamento ATÔMICO com trava anti-clique-duplo: o updateMany só
    // marca FECHADA se a semana ainda estiver ABERTA — quem chegar primeiro
    // fecha e reserva tudo (1 INSERT para a semana inteira); o segundo clique
    // (ou a 2ª aba aberta) não reserva nada e recebe "não está aberta".
    // Antes: reserva item a item SEM transação — clique duplo podia reservar
    // 2×, e uma queda no meio deixava a reserva pela metade.
    // v0.49 — a checagem que TRAVA re-roda DENTRO da transação, depois da
    // trava advisory: checar só fora era TOCTOU — uma conferência podia
    // nascer entre o clique e o close. O aviso vermelho (déficit) segue da
    // pré-checagem, contornável pelo acknowledge como sempre.
    const r = await db.$transaction(async (tx) => {
      await lockWeek(tx, week.id);
      // v0.6.15 — a LINHA da semana é travada ANTES da re-checagem. Os
      // lançamentos da grade (auto-save, conferência cega, resolução) travam
      // essa linha — e só ela (reserveOpenWeek em /api/entries), não a trava
      // consultiva. Sem isto, a re-checagem rodava com um lançamento em voo
      // ainda invisível (não commitado), a marcação de FECHADA esperava esse
      // lançamento terminar e a semana fechava com a escola dele sem
      // conferência cega — a trava dura do v0.6.1 era pulada nessa corrida.
      // O UPDATE pelo id espera o lançamento em voo; o filtro de status diz
      // se a semana continua ABERTA depois da espera.
      const linha = await tx.week.updateMany({ where: { id: week.id, status: "ABERTA" }, data: { note: week.note } });
      if (linha.count === 0) return { already: true as const, n: 0 };
      const recheck = await closeCheck(week.id, tx);
      if (recheck.escolasNaoConferidas.length > 0) {
        return { blocked: true as const, check: recheck };
      }
      const lock = await tx.week.updateMany({
        where: { id: week.id, status: "ABERTA" },
        // v0.46 — closedBy grava o ID (o nome é resolvido na leitura): mesma
        // padronização das guias desde a v0.17/v0.44 — semanas antigas com
        // nome cru continuam legíveis via resolveUserNames
        data: { status: "FECHADA", closedAt: new Date(), closedBy: me.id },
      });
      if (lock.count === 0) return { already: true as const, n: 0 };
      const n = await reserveWeek(tx, week.id, me.id);
      return {
        already: false as const, n,
        warnings: recheck.warnings, deficits: recheck.deficits.length,
        semLicitacao: recheck.semLicitacao.length, semLancamento: recheck.escolasSemLancamento.length,
      };
    }, { timeout: 60000, maxWait: 15000 });
    if ("blocked" in r) {
      // 200 com o shape de sempre: a tela reabre a checagem com o estado novo
      return NextResponse.json({ requiresAck: true, blocked: true, check: r.check });
    }
    if (r.already) {
      return NextResponse.json({ error: "Semana não está aberta" }, { status: 409 });
    }
    await sign({
      userId: me.id, userName: me.name, action: "FECHAR", entity: "semana", entityId: week.id,
      detail: {
        reservas: r.n, label: `Semana ${fmtBR(week.startDate)}`,
        deficits: r.deficits, semLicitacao: r.semLicitacao,
        escolasSemLancamento: r.semLancamento,
      },
    });
    return NextResponse.json({ ok: true, reservas: r.n, warnings: r.warnings });
  }

  if (body.action === "reopen" && body.weekId) {
    const week = await db.week.findUnique({ where: { id: body.weekId } });
    if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    if (week.status === "ABERTA") return NextResponse.json({ error: "Semana já está aberta" }, { status: 409 });
    if (!body.reason || body.reason.trim().length < 3) {
      return NextResponse.json({ error: "Motivo obrigatório para reabrir" }, { status: 422 });
    }
    const confirmed = await db.dispatchGuide.count({ where: { weekId: week.id, confirmedAt: { not: null } } });
    if (confirmed > 0) {
      return NextResponse.json(
        { error: "Semana já tem despacho físico confirmado — use lançamento extra (guia suplementar)" },
        { status: 409 }
      );
    }
    // v0.16 — reabertura atômica com trava (2 abas reabrindo juntas não
    // devolvem a reserva em dobro) e devolução em 1 INSERT só
    const r = await db.$transaction(async (tx) => {
      // v0.45 — trava advisory por semana ANTES de qualquer leitura: reabrir
      // e confirmar despacho/distribuir ao mesmo tempo não intercalam mais
      // (era possível confirmar guia com a semana virando ABERTA no meio)
      await lockWeek(tx, week.id);
      const lock = await tx.week.updateMany({
        where: { id: week.id, status: { not: "ABERTA" } },
        // v0.50 — reabrir LIMPA o fechamento: closedAt/closedBy de uma semana
        // ABERTA era metadado órfão (o painel só exibe para FECHADA, mas o
        // banco mentia — e uma 2ª conferência regravaria por cima sem saber)
        data: { status: "ABERTA", closedAt: null, closedBy: null },
      });
      if (lock.count === 0) return { already: true as const, n: 0 };
      // v0.52 — re-checagem DENTRO da transação: o count fora dela era corrida.
      // IMPORTANTE: lança (não return!) — no $transaction interativo o return
      // COMMITA, e o updateMany acima já tinha aberto a semana: uma guia
      // confirmada no meio da corrida deixaria semana ABERTA com despacho
      // físico e reservas não devolvidas, commitadas. O throw desfaz tudo.
      const confirmedNow = await tx.dispatchGuide.count({ where: { weekId: week.id, confirmedAt: { not: null } } });
      if (confirmedNow > 0) throw new Error("SEM_DESPACHADA");
      // v0.45 — guias NÃO confirmadas saem junto: eram o documento do plano
      // antigo e, com a semana em reedição, mentiam (quantidades velhas) — e a
      // re-distribuição só as recriava quando a semana estava zerada de guias.
      // Suplementar não existe neste ponto: nasce confirmada e a checagem
      // acima já recusou a semana que tem uma.
      await tx.dispatchGuideItem.deleteMany({ where: { guide: { weekId: week.id, isSupplement: false } } });
      await tx.dispatchGuide.deleteMany({ where: { weekId: week.id, isSupplement: false, confirmedAt: null } });
      const n = await releaseWeekReservations(tx, week.id, me.id);
      return { already: false as const, n };
    }, { timeout: 60000, maxWait: 15000 }).catch((e: Error) => {
      // v0.52 — a re-checagem interna agora desfaz (throw) em vez de commitar
      if (e.message === "SEM_DESPACHADA") {
        return { already: false as const, n: 0, despachada: true as const } as const;
      }
      throw e;
    });
    if (r.already) {
      return NextResponse.json({ error: "Semana já está aberta" }, { status: 409 });
    }
    if ("despachada" in r && r.despachada) {
      return NextResponse.json(
        { error: "Semana já tem despacho físico confirmado — use lançamento extra (guia suplementar)" },
        { status: 409 }
      );
    }
    await sign({
      userId: me.id, userName: me.name, action: "REABRIR", entity: "semana", entityId: week.id,
      reason: body.reason, detail: { releases: r.n },
    });
    return NextResponse.json({ ok: true, releases: r.n });
  }

  if (body.action === "prepareYear") {
    const value = body.value ?? new Date().getUTCFullYear() + 1;
    const exists = await db.year.findUnique({ where: { value } });
    if (exists) return NextResponse.json({ error: `Ano ${value} já existe` }, { status: 409 });
    // v0.44 — 1º/fev a 21/dez em UTC (datas puras à meia-noite UTC — ver
    // calendar.ts; o new Date(ano, mês, dia) LOCAL nascia noutro dia fora
    // do fuso UTC e a monday seguinte podia cair na semana "de antes")
    const from = new Date(Date.UTC(value, 1, 1));
    const to = new Date(Date.UTC(value, 11, 21));
    const mondays = mondaysOf(from, to);
    // v0.16 — ano inteiro numa transação, semanas num INSERT só (antes: 45
    // creates 1-a-1 sem transação — uma queda no meio deixava o ano PELA
    // METADE e o active ficava apontando para um ano sem semanas)
    const year = await db.$transaction(async (tx) => {
      const y = await tx.year.create({ data: { value } });
      const rows = mondays.map((sd, i) => {
        const def = pipelineDefaults(sd);
        return {
          yearId: y.id, startDate: sd, endDate: def.endDate,
          semester: semesterOf(sd.getUTCMonth() + 1), // v0.44 — regra única, mês em UTC
          monthIndex: sd.getUTCMonth() + 1, weekIndex: i + 1,
          closeDue: def.closeDue, dispatchFrom: def.dispatchFrom, dispatchTo: def.dispatchTo,
          deliveryDate: def.deliveryDate,
        };
      });
      if (rows.length > 0) await tx.week.createMany({ data: rows });
      await tx.year.update({ where: { id: y.id }, data: { active: true } });
      await tx.year.updateMany({ where: { value: { not: value } }, data: { active: false } });
      return y;
    }, { timeout: 30000, maxWait: 15000 });
    await sign({
      userId: me.id, userName: me.name, action: "PREPARAR_ANO", entity: "ano", entityId: year.id,
      detail: { value, semanas: mondays.length },
    });
    return NextResponse.json({ ok: true, semanas: mondays.length });
  }

  return NextResponse.json({ error: "Ação desconhecida" }, { status: 400 });
}
