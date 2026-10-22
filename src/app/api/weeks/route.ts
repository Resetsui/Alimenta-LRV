import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { fmtBR, pipelineDefaults, mondaysOf } from "@/lib/calendar";
import { reserveWeek, releaseWeekReservations } from "@/lib/estoque";
import { closeCheck } from "@/lib/fechamento";

// /api/weeks — GET lista | PATCH editar datas | POST ações (close/reopen/prepareYear)
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const year = Number(url.searchParams.get("year") ?? 0);

  const weeks = await db.week.findMany(
    year ? { where: { startDate: { gte: new Date(year, 0, 1), lt: new Date(year + 1, 0, 1) } } } : undefined
  );
  weeks.sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
  return NextResponse.json({
    weeks: weeks.map((w) => ({
      id: w.id, label: `Semana ${fmtBR(w.startDate)}`, status: w.status,
      startDate: w.startDate, endDate: w.endDate, semester: w.semester,
      monthIndex: w.monthIndex, weekIndex: w.weekIndex, closeDue: w.closeDue,
      dispatchFrom: w.dispatchFrom, dispatchTo: w.dispatchTo, deliveryDate: w.deliveryDate,
      note: w.note, closedAt: w.closedAt, sentAt: w.sentAt, year: w.startDate.getFullYear(),
    })),
  });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const body = await req.json() as {
    id: string; startDate?: string; closeDue?: string; dispatchFrom?: string;
    dispatchTo?: string; deliveryDate?: string; note?: string | null;
    shiftFollowing?: boolean;
  };
  const week = await db.week.findUnique({ where: { id: body.id } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const data: Record<string, unknown> = {};
  if (body.startDate) {
    const sd = new Date(body.startDate);
    const def = pipelineDefaults(sd);
    data.startDate = sd;
    data.endDate = def.endDate;
    data.closeDue = body.closeDue ? new Date(body.closeDue) : def.closeDue;
    data.dispatchFrom = body.dispatchFrom ? new Date(body.dispatchFrom) : def.dispatchFrom;
    data.dispatchTo = body.dispatchTo ? new Date(body.dispatchTo) : def.dispatchTo;
    data.deliveryDate = body.deliveryDate ? new Date(body.deliveryDate) : def.deliveryDate;
    data.semester = sd.getMonth() + 1 >= 2 && sd.getMonth() + 1 <= 7 ? 1 : 2;
    data.monthIndex = sd.getMonth() + 1;
  } else {
    for (const k of ["closeDue", "dispatchFrom", "dispatchTo", "deliveryDate"] as const) {
      const v = (body as unknown as Record<string, string | undefined>)[k];
      if (v) data[k] = new Date(v);
    }
  }
  if (body.note !== undefined) data.note = body.note;

  const updated = await db.week.update({ where: { id: body.id }, data });

  // v0.14 — atalho "deslocar as semanas seguintes junto": em vez de arrastar
  // semana por semana no recesso/feriado, o Adm move UMA e assinala a opção;
  // todas as semanas seguintes do MESMO ano andam os mesmos dias (datas
  // relativas e horas personalizadas preservadas — é um deslocamento, não um
  // recálculo). Semestre/mês são recalculados a partir da nova data de início.
  // ⚠️ a própria semana editada fica FORA da lista (id != week.id): com a data
  // nova já gravada ela casaria no filtro "depois da data original" e seria
  // deslocada duas vezes.
  let moved = 0;
  let deltaDays = 0;
  if (body.shiftFollowing && body.startDate && updated.startDate.getTime() !== week.startDate.getTime()) {
    deltaDays = Math.round((updated.startDate.getTime() - week.startDate.getTime()) / 86400000);
    const shift = (d: Date) => new Date(d.getTime() + deltaDays * 86400000);
    const following = await db.week.findMany({
      where: { yearId: week.yearId, startDate: { gt: week.startDate }, id: { not: week.id } },
      orderBy: { startDate: "asc" },
    });
    for (const w of following) {
      const nsd = shift(w.startDate);
      await db.week.update({
        where: { id: w.id },
        data: {
          startDate: nsd,
          endDate: shift(w.endDate),
          closeDue: shift(w.closeDue),
          dispatchFrom: w.dispatchFrom ? shift(w.dispatchFrom) : null,
          dispatchTo: w.dispatchTo ? shift(w.dispatchTo) : null,
          deliveryDate: w.deliveryDate ? shift(w.deliveryDate) : null,
          semester: nsd.getMonth() + 1 >= 2 && nsd.getMonth() + 1 <= 7 ? 1 : 2,
          monthIndex: nsd.getMonth() + 1,
        },
      });
      moved++;
    }
    await sign({
      userId: me.id, userName: me.name, action: "UPDATE", entity: "semana", entityId: body.id,
      detail: { de: fmtBR(week.startDate), para: fmtBR(updated.startDate), deslocadas: moved, dias: deltaDays },
    });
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
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

  const body = await req.json() as {
    action: string; weekId?: string; reason?: string; value?: number; acknowledge?: boolean;
  };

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

    const n = await reserveWeek(week.id, me.id);
    await db.week.update({
      where: { id: week.id },
      data: { status: "FECHADA", closedAt: new Date(), closedBy: me.name },
    });
    await sign({
      userId: me.id, userName: me.name, action: "FECHAR", entity: "semana", entityId: week.id,
      detail: {
        reservas: n, label: `Semana ${fmtBR(week.startDate)}`,
        deficits: check.deficits.length, semLicitacao: check.semLicitacao.length,
        escolasSemLancamento: check.escolasSemLancamento.length,
      },
    });
    return NextResponse.json({ ok: true, reservas: n, warnings: check.warnings });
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
    const n = await releaseWeekReservations(week.id, me.id);
    await db.week.update({ where: { id: week.id }, data: { status: "ABERTA" } });
    await sign({
      userId: me.id, userName: me.name, action: "REABRIR", entity: "semana", entityId: week.id,
      reason: body.reason, detail: { releases: n },
    });
    return NextResponse.json({ ok: true, releases: n });
  }

  if (body.action === "prepareYear") {
    const value = body.value ?? new Date().getFullYear() + 1;
    const exists = await db.year.findUnique({ where: { value } });
    if (exists) return NextResponse.json({ error: `Ano ${value} já existe` }, { status: 409 });
    const year = await db.year.create({ data: { value } });
    const from = new Date(value, 1, 1);
    const to = new Date(value, 11, 21);
    const mondays = mondaysOf(from, to);
    let idx = 0;
    for (const sd of mondays) {
      const def = pipelineDefaults(sd);
      await db.week.create({
        data: {
          yearId: year.id, startDate: sd, endDate: def.endDate,
          semester: sd.getMonth() + 1 >= 2 && sd.getMonth() + 1 <= 7 ? 1 : 2,
          monthIndex: sd.getMonth() + 1, weekIndex: ++idx,
          closeDue: def.closeDue, dispatchFrom: def.dispatchFrom, dispatchTo: def.dispatchTo,
          deliveryDate: def.deliveryDate,
        },
      });
    }
    await db.year.update({ where: { id: year.id }, data: { active: true } });
    await db.year.updateMany({ where: { value: { not: value } }, data: { active: false } });
    await sign({
      userId: me.id, userName: me.name, action: "PREPARAR_ANO", entity: "ano", entityId: year.id,
      detail: { value, semanas: mondays.length },
    });
    return NextResponse.json({ ok: true, semanas: mondays.length });
  }

  return NextResponse.json({ error: "Ação desconhecida" }, { status: 400 });
}
