import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { leCorpo, corpoRuim, idTexto } from "@/lib/body";
import { parseEmailList, type InformativoConfig } from "@/lib/informativo";
import {
  buildWeekInformativoDocuments,
  dispatchWeekInformativos,
  getBrevoEnvStatus,
  getInformativoConfig,
  getWeekDispatchLog,
  saveInformativoConfig,
  sendInformativoEmailViaBrevo,
  setSchoolPrimaryEmail,
} from "@/lib/informativo-server";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/informativo?weekId=...
// Devolve o panorama completo do informativo semanal oficial (documentos reais,
// status de envio por escola, configuração salva e status da Brevo — sem expor segredos).
// Restrito a Adm/Nutrição: expõe e-mails das unidades. A aba só aparece para
// esses papéis no Impressos; aqui é a segunda tranca.
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isGestor(me)) {
    return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  }

  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  if (!weekId) return NextResponse.json({ error: "weekId obrigatório" }, { status: 422 });

  const [bundle, config, log] = await Promise.all([
    buildWeekInformativoDocuments(weekId),
    getInformativoConfig(),
    getWeekDispatchLog(weekId),
  ]);
  if (!bundle) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const brevo = getBrevoEnvStatus();
  let sent = 0;
  let pending = 0;
  let missingEmail = 0;
  let failed = 0;

  for (const doc of bundle.documents) {
    const entry = log.schools[doc.schoolId];
    if (entry?.status === "sent") {
      sent++;
    } else if (entry?.status === "error") {
      failed++;
    } else if (parseEmailList(doc.emailTo).length === 0) {
      missingEmail++;
    } else {
      pending++;
    }
  }

  return NextResponse.json({
    week: bundle.week,
    config,
    brevo,
    log,
    documents: bundle.documents,
    counts: {
      total: bundle.documents.length,
      sent,
      pending,
      missingEmail,
      failed,
    },
  });
}

// POST /api/informativo
// Ações administrativas (Adm / Nutrição):
//   - save-config: salva preferências do PDF, texto de instrução e agendamento
//   - save-school-emails: salva e-mail principal (TO) e CC merendeiras de uma unidade
//   - send-test: dispara 1 e-mail teste real via Brevo para a caixa de entrada informada
//   - send-school: dispara (ou reenvia) o informativo de 1 unidade escolar
//   - send-week: dispara todas as unidades pendentes da semana ENVIADA
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isGestor(me)) {
    return NextResponse.json(
      { error: "Somente Administração ou Nutrição pode configurar ou enviar informativos." },
      { status: 403 },
    );
  }

  const body = await leCorpo(req);
  if (!body) return corpoRuim();

  const action = typeof body.action === "string" ? body.action : "";

  if (action === "save-config") {
    const patch: Partial<InformativoConfig> = {};
    if (typeof body.showCheckColumn === "boolean") patch.showCheckColumn = body.showCheckColumn;
    if (typeof body.showObsColumn === "boolean") patch.showObsColumn = body.showObsColumn;
    if (typeof body.showTableInEmail === "boolean") patch.showTableInEmail = body.showTableInEmail;
    if (typeof body.autoEnabled === "boolean") patch.autoEnabled = body.autoEnabled;
    if (typeof body.instructionText === "string") patch.instructionText = body.instructionText;
    if (typeof body.replyTo === "string") patch.replyTo = body.replyTo;
    // tuesdayHourCuiaba NÃO é configurável aqui: o agendamento real mora no
    // vercel.json (estático — mudar exige deploy). Aceitar 15/16 pela API faria
    // a tela anunciar um horário que o cron não cumpre. O sanitize mantém 14.

    const saved = await saveInformativoConfig(patch);
    await sign({
      userId: me.id,
      userName: me.name,
      action: "UPDATE",
      entity: "informativo-config",
      detail: {
        autoEnabled: saved.autoEnabled,
        tuesdayHourCuiaba: saved.tuesdayHourCuiaba,
        showCheckColumn: saved.showCheckColumn,
        showObsColumn: saved.showObsColumn,
        showTableInEmail: saved.showTableInEmail,
      },
    });
    return NextResponse.json({ ok: true, config: saved });
  }

  if (action === "save-school-emails") {
    const schoolId = idTexto(body.schoolId);
    if (!schoolId) return NextResponse.json({ error: "schoolId obrigatório" }, { status: 422 });
    const school = await db.school.findUnique({ where: { id: schoolId }, select: { id: true, name: true } });
    if (!school) return NextResponse.json({ error: "Escola não encontrada" }, { status: 404 });

    const emailToRaw = typeof body.emailTo === "string" ? body.emailTo : "";
    const emailCcRaw = typeof body.emailCc === "string" ? body.emailCc : "";
    const cleanTo = await setSchoolPrimaryEmail(schoolId, emailToRaw);
    const cleanCc = parseEmailList(emailCcRaw).join(", ");

    await db.school.update({
      where: { id: schoolId },
      data: { cookEmails: cleanCc || null },
    });

    await sign({
      userId: me.id,
      userName: me.name,
      action: "UPDATE",
      entity: "escola-emails",
      entityId: schoolId,
      detail: { escola: school.name, toCount: parseEmailList(cleanTo).length, ccCount: parseEmailList(cleanCc).length },
    });

    return NextResponse.json({ ok: true, emailTo: cleanTo, emailCc: cleanCc });
  }

  if (action === "send-test") {
    const weekId = idTexto(body.weekId);
    const schoolId = idTexto(body.schoolId);
    const targetRaw = typeof body.targetEmail === "string" ? body.targetEmail : "";
    const validTargets = parseEmailList(targetRaw);
    if (!weekId) return NextResponse.json({ error: "weekId obrigatório" }, { status: 422 });
    if (validTargets.length === 0) {
      return NextResponse.json({ error: "Informe um e-mail de destino válido para o teste." }, { status: 422 });
    }

    const [bundle, config] = await Promise.all([
      buildWeekInformativoDocuments(weekId),
      getInformativoConfig(),
    ]);
    if (!bundle) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

    const doc =
      (schoolId ? bundle.documents.find((d) => d.schoolId === schoolId) : null) ??
      bundle.documents[0];
    if (!doc) {
      return NextResponse.json(
        { error: "Esta semana ainda não tem pedidos oficiais gerados para montar o teste." },
        { status: 422 },
      );
    }

    try {
      const res = await sendInformativoEmailViaBrevo({
        doc,
        config,
        overrideTo: [validTargets[0]],
        overrideCc: [],
        subjectPrefix: "[TESTE]",
      });
      await sign({
        userId: me.id,
        userName: me.name,
        action: "INFORMATIVO_TESTE",
        entity: "semana",
        entityId: weekId,
        detail: { escola: doc.schoolName, destino: validTargets[0], paginas: res.pdfPages },
      });
      return NextResponse.json({
        ok: true,
        target: validTargets[0],
        schoolName: doc.schoolName,
        pdfPages: res.pdfPages,
        pdfKb: Math.max(1, Math.round(res.pdfSizeBytes / 1024)),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Falha ao enviar e-mail teste.";
      return NextResponse.json({ error: msg }, { status: 400 });
    }
  }

  if (action === "send-school") {
    const weekId = idTexto(body.weekId);
    const schoolId = idTexto(body.schoolId);
    if (!weekId || !schoolId) {
      return NextResponse.json({ error: "weekId e schoolId são obrigatórios" }, { status: 422 });
    }
    try {
      const result = await dispatchWeekInformativos({
        weekId,
        actorId: me.id,
        actorName: me.name,
        via: "manual",
        onlySchoolId: schoolId,
        forceResend: true,
      });
      if (result.failed.length > 0) {
        return NextResponse.json({ error: result.failed[0].error, result }, { status: 502 });
      }
      if (result.skippedNoEmail > 0) {
        return NextResponse.json(
          { error: "Cadastre um e-mail principal (TO) válido antes de enviar." },
          { status: 422 },
        );
      }
      return NextResponse.json({ ok: true, result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Não foi possível enviar o informativo.";
      return NextResponse.json({ error: msg }, { status: 400 });
    }
  }

  if (action === "send-week") {
    const weekId = idTexto(body.weekId);
    if (!weekId) return NextResponse.json({ error: "weekId obrigatório" }, { status: 422 });
    try {
      const result = await dispatchWeekInformativos({
        weekId,
        actorId: me.id,
        actorName: me.name,
        via: "manual",
      });
      return NextResponse.json({ ok: true, result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Não foi possível disparar a semana.";
      return NextResponse.json({ error: msg }, { status: 400 });
    }
  }

  return NextResponse.json({ error: "Ação inválida" }, { status: 400 });
}
