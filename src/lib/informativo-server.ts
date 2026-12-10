// LRV Alimenta — Motor servidor do Informativo Semanal das Escolas
// Monta os documentos reais a partir do pedido semanal oficial (SupplierOrder isExtra=false)
// e das guias oficiais do CD (DispatchGuide isSupplement=false), gera o PDF A4 vetorial
// com o brasão da Prefeitura e envia via API transacional da Brevo.
//
// Compatível 100% com PostgreSQL (Supabase/Vercel) e SQLite local — usa a tabela
// Setting já existente no schema para configuração, e-mails principais (TO) e
// histórico de envio por semana (sem exigir migração destrutiva de banco).

import { readFile } from "node:fs/promises";
import path from "node:path";
import { db } from "./db";
import { sign } from "./audit";
import { fmtBR } from "./calendar";
import { phaseSeqOf } from "./school-format";
import {
  DEFAULT_INFORMATIVO_CONFIG,
  ESTOQUE_CENTRAL_LABEL,
  buildInformativoEmailHtml,
  buildInformativoPdfFilename,
  buildInformativoSubject,
  formatDeliveryDateLabelUTC,
  formatMonthLabelUTC,
  parseEmailList,
  sanitizeInformativoConfig,
  type InformativoConfig,
  type InformativoDocument,
  type InformativoItem,
} from "./informativo";
import { buildInformativoPdf } from "./informativo-pdf";

const KEY_CONFIG = "informativo:config";
const KEY_SCHOOL_EMAILS = "informativo:school-emails";
const KEY_LOCK = "informativo:lock";
const logKeyOf = (weekId: string) => `informativo:log:${weekId}`;
const LOCK_TTL_MS = 5 * 60 * 1000;

export interface SchoolDispatchEntry {
  status: "sent" | "error";
  sentAt: string;
  sentBy: string;
  via: "manual" | "cron";
  to: string[];
  cc: string[];
  itemCount: number;
  messageId?: string;
  error?: string;
}

export interface WeekDispatchLog {
  weekId: string;
  updatedAt: string;
  lastRunBy?: string;
  lastRunVia?: "manual" | "cron";
  schools: Record<string, SchoolDispatchEntry>;
}

export interface BrevoEnvStatus {
  configured: boolean;
  senderEmail: string | null;
  senderName: string;
}

const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

let cachedBrasao: Uint8Array | null | undefined;

export async function loadBrasaoBytes(): Promise<Uint8Array | null> {
  if (cachedBrasao !== undefined) return cachedBrasao;
  try {
    const filePath = path.join(process.cwd(), "public", "brasao-lrv.png");
    const buf = await readFile(filePath);
    cachedBrasao = new Uint8Array(buf);
  } catch {
    cachedBrasao = null;
  }
  return cachedBrasao;
}

export function getBrevoEnvStatus(): BrevoEnvStatus {
  const apiKey = process.env.BREVO_API_KEY?.trim() ?? "";
  const senderEmail = process.env.BREVO_SENDER_EMAIL?.trim() ?? "";
  const senderName =
    process.env.BREVO_SENDER_NAME?.trim() ||
    "Coordenação de Alimentação Escolar · LRV Alimenta";
  return {
    configured: Boolean(apiKey && senderEmail),
    senderEmail: senderEmail || null,
    senderName,
  };
}

function resolvePublicLogoUrl(): string {
  const explicit = process.env.NEXTAUTH_URL?.trim();
  if (explicit && /^https:\/\/[^/]+/i.test(explicit)) {
    return `${explicit.replace(/\/+$/, "")}/brasao-lrv.png`;
  }
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    const clean = vercelUrl.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    return `https://${clean}/brasao-lrv.png`;
  }
  return "";
}

export async function getInformativoConfig(): Promise<InformativoConfig> {
  const row = await db.setting.findUnique({ where: { key: KEY_CONFIG } });
  if (!row) return { ...DEFAULT_INFORMATIVO_CONFIG };
  try {
    return sanitizeInformativoConfig(JSON.parse(row.value) as Partial<InformativoConfig>);
  } catch {
    return { ...DEFAULT_INFORMATIVO_CONFIG };
  }
}

export async function saveInformativoConfig(
  patch: Partial<InformativoConfig>,
): Promise<InformativoConfig> {
  const current = await getInformativoConfig();
  const next = sanitizeInformativoConfig({ ...current, ...patch });
  await db.setting.upsert({
    where: { key: KEY_CONFIG },
    create: { key: KEY_CONFIG, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}

export async function getSchoolEmailMap(): Promise<Record<string, string>> {
  const row = await db.setting.findUnique({ where: { key: KEY_SCHOOL_EMAILS } });
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) clean[k] = v.trim();
    }
    return clean;
  } catch {
    return {};
  }
}

export async function setSchoolPrimaryEmail(
  schoolId: string,
  rawEmail: string | null | undefined,
): Promise<string> {
  const map = await getSchoolEmailMap();
  const normalized = parseEmailList(rawEmail).join(", ");
  if (normalized) {
    map[schoolId] = normalized;
  } else {
    delete map[schoolId];
  }
  await db.setting.upsert({
    where: { key: KEY_SCHOOL_EMAILS },
    create: { key: KEY_SCHOOL_EMAILS, value: JSON.stringify(map) },
    update: { value: JSON.stringify(map) },
  });
  return normalized;
}

export async function getWeekDispatchLog(weekId: string): Promise<WeekDispatchLog> {
  const row = await db.setting.findUnique({ where: { key: logKeyOf(weekId) } });
  if (!row) {
    return { weekId, updatedAt: "", schools: {} };
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<WeekDispatchLog>;
    return {
      weekId,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      lastRunBy: parsed.lastRunBy,
      lastRunVia: parsed.lastRunVia,
      schools: parsed.schools && typeof parsed.schools === "object" ? parsed.schools : {},
    };
  } catch {
    return { weekId, updatedAt: "", schools: {} };
  }
}

export async function saveWeekDispatchLog(log: WeekDispatchLog): Promise<void> {
  await db.setting.upsert({
    where: { key: logKeyOf(log.weekId) },
    create: { key: logKeyOf(log.weekId), value: JSON.stringify(log) },
    update: { value: JSON.stringify(log) },
  });
}

async function acquireDispatchLock(by: string): Promise<boolean> {
  const now = Date.now();
  const payload = JSON.stringify({ at: now, by });
  // INSERT direto em vez de "consulta + grava": o teste de simultaneidade
  // mostrou que duas chamadas no mesmo instante passavam AMBAS pela checagem
  // (janela entre o findUnique e o upsert) e enviavam duas vezes. Com INSERT,
  // quem ganha a corrida grava e quem chega depois recebe o conflito de chave
  // única (P2002). Trava vencida (> TTL) = processo morreu com ela: remove e
  // tenta uma única vez.
  try {
    await db.setting.create({ data: { key: KEY_LOCK, value: payload } });
    return true;
  } catch (e) {
    if ((e as { code?: string })?.code !== "P2002") return false;
    const row = await db.setting.findUnique({ where: { key: KEY_LOCK } }).catch(() => null);
    const at = (() => {
      try {
        return (JSON.parse(row?.value ?? "{}") as { at?: number }).at;
      } catch {
        return undefined;
      }
    })();
    if (typeof at === "number" && now - at < LOCK_TTL_MS) return false;
    await db.setting.deleteMany({ where: { key: KEY_LOCK } });
    try {
      await db.setting.create({ data: { key: KEY_LOCK, value: payload } });
      return true;
    } catch {
      return false;
    }
  }
}

async function releaseDispatchLock(): Promise<void> {
  await db.setting.delete({ where: { key: KEY_LOCK } }).catch(() => {});
}

export interface WeekInformativoBundle {
  week: {
    id: string;
    label: string;
    monthLabel: string;
    deliveryDateLabel: string;
    status: string;
    startDate: string;
    deliveryDate: string | null;
  };
  documents: InformativoDocument[];
}

/**
 * Monta os informativos OFICIAIS de uma semana (somente pedido semanal oficial:
 * SupplierOrder isExtra=false na última versão + DispatchGuide isSupplement=false).
 * Pedidos extras e guias suplementares ficam propositalmente de fora.
 */
export async function buildWeekInformativoDocuments(
  weekId: string,
): Promise<WeekInformativoBundle | null> {
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return null;

  const [orders, guides, schools, products, emailMap] = await Promise.all([
    db.supplierOrder.findMany({
      where: { weekId, isExtra: false },
      include: { supplier: true },
      orderBy: { version: "asc" },
    }),
    db.dispatchGuide.findMany({
      where: { weekId, isSupplement: false },
      include: { items: true },
    }),
    db.school.findMany({ where: { active: true } }),
    db.product.findMany(),
    getSchoolEmailMap(),
  ]);

  // Mantém somente a maior versão vigente de cada fornecedor (REV mais recente)
  const latestOrderBySupplier = new Map<string, (typeof orders)[number]>();
  for (const o of orders) {
    const cur = latestOrderBySupplier.get(o.supplierId);
    if (!cur || o.version > cur.version) {
      latestOrderBySupplier.set(o.supplierId, o);
    }
  }
  const latestOrders = [...latestOrderBySupplier.values()];
  const latestOrderIds = latestOrders.map((o) => o.id);
  const orderItems = latestOrderIds.length
    ? await db.supplierOrderItem.findMany({ where: { orderId: { in: latestOrderIds } } })
    : [];

  const orderById = new Map(latestOrders.map((o) => [o.id, o]));
  const prodById = new Map(products.map((p) => [p.id, p]));
  const schoolById = new Map(schools.map((s) => [s.id, s]));

  // Agrupa os itens por escola (fornecedores diretos + Estoque Central CD)
  const itemsBySchool = new Map<string, InformativoItem[]>();
  const pushItem = (schoolId: string, item: InformativoItem) => {
    const list = itemsBySchool.get(schoolId) ?? [];
    list.push(item);
    itemsBySchool.set(schoolId, list);
  };

  for (const oi of orderItems) {
    if (!oi.schoolId || !(oi.quantity > 0)) continue;
    const ord = orderById.get(oi.orderId);
    if (!ord) continue;
    const prod = prodById.get(oi.productId);
    pushItem(oi.schoolId, {
      productName: prod?.name ?? "Produto",
      quantity: oi.quantity,
      unit: oi.unit || prod?.unit || "un",
      approvedBrand: prod?.approvedBrand ?? null,
      supplierName: ord.supplier.name,
      isStockable: false,
    });
  }

  for (const g of guides) {
    for (const gi of g.items) {
      if (!(gi.quantity > 0)) continue;
      const prod = prodById.get(gi.productId);
      pushItem(g.schoolId, {
        productName: prod?.name ?? "Produto",
        quantity: gi.quantity,
        unit: gi.unit || prod?.unit || "un",
        approvedBrand: prod?.approvedBrand ?? null,
        supplierName: ESTOQUE_CENTRAL_LABEL,
        isStockable: true,
      });
    }
  }

  const refDate = week.deliveryDate ?? week.startDate;
  const weekLabel = `Semana ${fmtBR(week.startDate)}`;
  const monthLabel = formatMonthLabelUTC(refDate);
  const deliveryDateLabel = formatDeliveryDateLabelUTC(refDate);

  const documents: InformativoDocument[] = [];
  for (const [schoolId, items] of itemsBySchool.entries()) {
    const school = schoolById.get(schoolId);
    if (!school || items.length === 0) continue;
    documents.push({
      schoolId: school.id,
      schoolName: school.name,
      schoolPhase: school.phase,
      weekLabel,
      monthLabel,
      deliveryDateLabel,
      emailTo: emailMap[school.id] ?? "",
      emailCc: school.cookEmails ?? "",
      items,
    });
  }

  documents.sort(
    (a, b) =>
      phaseSeqOf(a.schoolName, a.schoolPhase) - phaseSeqOf(b.schoolName, b.schoolPhase) ||
      a.schoolName.localeCompare(b.schoolName, "pt-BR"),
  );

  return {
    week: {
      id: week.id,
      label: weekLabel,
      monthLabel,
      deliveryDateLabel,
      status: week.status,
      startDate: week.startDate.toISOString(),
      deliveryDate: week.deliveryDate?.toISOString() ?? null,
    },
    documents,
  };
}

export async function sendInformativoEmailViaBrevo(params: {
  doc: InformativoDocument;
  config: InformativoConfig;
  overrideTo?: string[];
  overrideCc?: string[];
  subjectPrefix?: string;
}): Promise<{ messageId: string | null; pdfPages: number; pdfSizeBytes: number }> {
  const apiKey = process.env.BREVO_API_KEY?.trim() ?? "";
  const brevo = getBrevoEnvStatus();
  if (!brevo.configured || !apiKey || !brevo.senderEmail) {
    throw new Error(
      "Brevo ainda não configurado no servidor. Defina BREVO_API_KEY e BREVO_SENDER_EMAIL nas variáveis de ambiente da Vercel.",
    );
  }

  const toList = params.overrideTo ?? parseEmailList(params.doc.emailTo);
  if (toList.length === 0) {
    throw new Error(`A unidade ${params.doc.schoolName} está sem e-mail principal (TO) válido.`);
  }
  const ccList = (params.overrideCc ?? parseEmailList(params.doc.emailCc)).filter(
    (email) => !toList.includes(email),
  );

  const logoBytes = await loadBrasaoBytes();
  const pdf = await buildInformativoPdf(params.doc, params.config, logoBytes);
  const pdfFilename = buildInformativoPdfFilename(params.doc);
  const publicLogoUrl = resolvePublicLogoUrl();
  const htmlContent = buildInformativoEmailHtml(params.doc, params.config, publicLogoUrl);
  const baseSubject = buildInformativoSubject(params.doc);
  const subject = params.subjectPrefix ? `${params.subjectPrefix} ${baseSubject}` : baseSubject;

  const payload: Record<string, unknown> = {
    sender: {
      name: brevo.senderName,
      email: brevo.senderEmail,
    },
    to: toList.map((email) => ({ email })),
    subject,
    htmlContent,
    attachment: [
      {
        name: pdfFilename,
        content: Buffer.from(pdf.bytes).toString("base64"),
      },
    ],
  };

  if (ccList.length > 0) {
    payload.cc = ccList.map((email) => ({ email }));
  }
  if (params.config.replyTo) {
    payload.replyTo = { email: params.config.replyTo };
  }

  const res = await fetch(BREVO_ENDPOINT, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify(payload),
    // Brevo travada/lenta não pode segurar a função até o teto do maxDuration
    // da Vercel: 15s é folga larga para uma chamada transacional.
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
    const detail = errBody.message || `HTTP ${res.status}`;
    throw new Error(`Brevo recusou o envio: ${detail}`);
  }

  const data = (await res.json().catch(() => ({}))) as { messageId?: string };
  return {
    messageId: typeof data.messageId === "string" ? data.messageId : null,
    pdfPages: pdf.pageCount,
    pdfSizeBytes: pdf.sizeBytes,
  };
}

export interface DispatchBatchResult {
  weekId: string;
  weekLabel: string;
  sent: number;
  skippedAlreadySent: number;
  skippedNoEmail: number;
  failed: { schoolId: string; schoolName: string; error: string }[];
  log: WeekDispatchLog;
}

export async function dispatchWeekInformativos(params: {
  weekId: string;
  actorId?: string;
  actorName: string;
  via: "manual" | "cron";
  onlySchoolId?: string;
  forceResend?: boolean;
}): Promise<DispatchBatchResult> {
  const brevo = getBrevoEnvStatus();
  if (!brevo.configured) {
    throw new Error(
      "Envio real desativado neste ambiente: configure BREVO_API_KEY e BREVO_SENDER_EMAIL na Vercel.",
    );
  }

  const bundle = await buildWeekInformativoDocuments(params.weekId);
  if (!bundle) {
    throw new Error("Semana inexistente.");
  }
  if (bundle.week.status !== "ENVIADA") {
    throw new Error(
      `A ${bundle.week.label} ainda está ${bundle.week.status.toLowerCase()}. Só é possível disparar semanas marcadas como ENVIADA.`,
    );
  }

  // Trava para TODO disparo (lote e individual). Sem ela, um "Enviar" clicado
  // enquanto o lote da semana roda podia enviar duas vezes para a mesma escola:
  // a checagem de "já enviado" acontece antes do envio, então duas chamadas
  // simultâneas passam pelas duas. Com a trava, a segunda falha alto.
  const locked = await acquireDispatchLock(params.actorName);
  if (!locked) {
    throw new Error(
      "Já existe um disparo de informativos em andamento — aguarde alguns instantes antes de tentar novamente.",
    );
  }

  try {
    const [config, log] = await Promise.all([
      getInformativoConfig(),
      getWeekDispatchLog(params.weekId),
    ]);

    const targets = params.onlySchoolId
      ? bundle.documents.filter((d) => d.schoolId === params.onlySchoolId)
      : bundle.documents;

    if (params.onlySchoolId && targets.length === 0) {
      throw new Error("Esta unidade não possui itens no pedido semanal oficial desta semana.");
    }

    let sent = 0;
    let skippedAlreadySent = 0;
    let skippedNoEmail = 0;
    const failed: { schoolId: string; schoolName: string; error: string }[] = [];

    // Envio em blocos de 6 em paralelo. Sequencial puro estourava o teto de
    // 60s do maxDuration na Vercel quando a semana tem muitas unidades
    // (cada envio = PDF + chamada Brevo). O log é gravado ao fim de CADA bloco:
    // se o processo morrer no meio do lote, o que já enviou fica registrado
    // e o próximo disparo segue só com o que falta (idempotência).
    const CHUNK = 6;
    for (let i = 0; i < targets.length; i += CHUNK) {
      const chunk = targets.slice(i, i + CHUNK);
      const outcomes = await Promise.all(
        chunk.map(async (doc) => {
          const prev = log.schools[doc.schoolId];
          if (!params.onlySchoolId && !params.forceResend && prev?.status === "sent") {
            return { doc, kind: "skip" as const };
          }
          const toList = parseEmailList(doc.emailTo);
          if (toList.length === 0) return { doc, kind: "noEmail" as const };
          const ccList = parseEmailList(doc.emailCc).filter((e) => !toList.includes(e));
          try {
            const res = await sendInformativoEmailViaBrevo({ doc, config });
            return { doc, kind: "sent" as const, toList, ccList, res };
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Erro desconhecido ao enviar";
            return { doc, kind: "error" as const, toList, ccList, msg };
          }
        }),
      );

      for (const o of outcomes) {
        const nowIso = new Date().toISOString();
        if (o.kind === "skip") {
          skippedAlreadySent++;
          continue;
        }
        if (o.kind === "noEmail") {
          skippedNoEmail++;
          continue;
        }
        if (o.kind === "sent") {
          log.schools[o.doc.schoolId] = {
            status: "sent",
            sentAt: nowIso,
            sentBy: params.actorName,
            via: params.via,
            to: o.toList,
            cc: o.ccList,
            itemCount: o.doc.items.length,
            messageId: o.res.messageId ?? undefined,
          };
          sent++;
        } else {
          log.schools[o.doc.schoolId] = {
            status: "error",
            sentAt: nowIso,
            sentBy: params.actorName,
            via: params.via,
            to: o.toList,
            cc: o.ccList,
            itemCount: o.doc.items.length,
            error: o.msg,
          };
          failed.push({ schoolId: o.doc.schoolId, schoolName: o.doc.schoolName, error: o.msg });
        }
      }
      log.updatedAt = new Date().toISOString();
      log.lastRunBy = params.actorName;
      log.lastRunVia = params.via;
      await saveWeekDispatchLog(log);
    }

    await sign({
      userId: params.actorId,
      userName: params.actorName,
      action: "INFORMATIVO",
      entity: "semana",
      entityId: params.weekId,
      detail: {
        semana: bundle.week.label,
        via: params.via,
        escola: params.onlySchoolId ?? "todas",
        enviados: sent,
        jaEnviados: skippedAlreadySent,
        semEmail: skippedNoEmail,
        falhas: failed.length,
      },
    });

    return {
      weekId: params.weekId,
      weekLabel: bundle.week.label,
      sent,
      skippedAlreadySent,
      skippedNoEmail,
      failed,
      log,
    };
  } finally {
    await releaseDispatchLock();
  }
}
