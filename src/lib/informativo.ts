// LRV Alimenta — Modelo puro do Informativo Semanal das Escolas (E-mail + PDF A4)
// Módulo sem dependência de banco ou browser: compartilhado entre prévia, testes
// e a futura rota de envio via Brevo na Vercel.

export const ESTOQUE_CENTRAL_LABEL = "ESTOQUE CENTRAL";

export const DEFAULT_KITCHEN_INSTRUCTION =
  "Confiram rigorosamente as quantidades abaixo no ato da entrega. Se houver qualquer divergência (falta, sobra ou avaria), não assinem a nota integralmente. Anotem a ressalva no verso da nota e comuniquem imediatamente a Coordenação de Alimentação Escolar.";

export interface InformativoItem {
  productName: string;
  quantity: number;
  unit: string;
  approvedBrand: string | null;
  supplierName: string; // "ESTOQUE CENTRAL" quando estocável do CD
  isStockable?: boolean;
}

export interface InformativoGroup {
  supplierName: string;
  isEstoqueCentral: boolean;
  items: InformativoItem[];
}

export interface InformativoDocument {
  schoolId: string;
  schoolName: string;
  schoolPhase?: string;
  weekLabel: string; // ex.: "Semana 26/10"
  monthLabel: string; // ex.: "Outubro/2026"
  deliveryDateLabel: string; // ex.: "26/10/2026 (segunda-feira)"
  generatedAtLabel?: string;
  emailTo: string;
  emailCc: string;
  items: InformativoItem[];
}

export interface InformativoOptions {
  showCheckColumn: boolean;
  showObsColumn: boolean;
  showTableInEmail: boolean;
  grayscalePreview: boolean;
  instructionText: string;
  tuesdayHourCuiaba: 14 | 15 | 16;
}

export interface InformativoConfig extends InformativoOptions {
  autoEnabled: boolean;
  replyTo: string;
}

export const DEFAULT_INFORMATIVO_OPTIONS: InformativoOptions = {
  showCheckColumn: true,
  showObsColumn: true,
  showTableInEmail: true,
  grayscalePreview: false,
  instructionText: DEFAULT_KITCHEN_INSTRUCTION,
  tuesdayHourCuiaba: 14,
};

export const DEFAULT_INFORMATIVO_CONFIG: InformativoConfig = {
  ...DEFAULT_INFORMATIVO_OPTIONS,
  autoEnabled: true,
  replyTo: "",
};

export function sanitizeInformativoConfig(raw: Partial<InformativoConfig> | null | undefined): InformativoConfig {
  const hour = raw?.tuesdayHourCuiaba;
  const tuesdayHourCuiaba: 14 | 15 | 16 = hour === 15 || hour === 16 ? hour : 14;
  const instr =
    typeof raw?.instructionText === "string" && raw.instructionText.trim()
      ? raw.instructionText.trim().slice(0, 800)
      : DEFAULT_KITCHEN_INSTRUCTION;
  const replyEmails = typeof raw?.replyTo === "string" ? parseEmailList(raw.replyTo) : [];

  return {
    showCheckColumn: typeof raw?.showCheckColumn === "boolean" ? raw.showCheckColumn : true,
    showObsColumn: typeof raw?.showObsColumn === "boolean" ? raw.showObsColumn : true,
    showTableInEmail: typeof raw?.showTableInEmail === "boolean" ? raw.showTableInEmail : true,
    grayscalePreview: false,
    instructionText: instr,
    tuesdayHourCuiaba,
    autoEnabled: typeof raw?.autoEnabled === "boolean" ? raw.autoEnabled : true,
    replyTo: replyEmails[0] ?? "",
  };
}

const MONTHS_PT = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
] as const;

const WEEKDAYS_PT = [
  "domingo", "segunda-feira", "terça-feira", "quarta-feira",
  "quinta-feira", "sexta-feira", "sábado",
] as const;

/** Formata mês/ano a partir de data pura UTC (ex.: "Outubro/2026"). */
export function formatMonthLabelUTC(dt: Date): string {
  return `${MONTHS_PT[dt.getUTCMonth()]}/${dt.getUTCFullYear()}`;
}

/** Formata data completa de entrega a partir de data pura UTC (ex.: "26/10/2026 (segunda-feira)"). */
export function formatDeliveryDateLabelUTC(dt: Date): string {
  const d = String(dt.getUTCDate()).padStart(2, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const y = dt.getUTCFullYear();
  return `${d}/${m}/${y} (${WEEKDAYS_PT[dt.getUTCDay()]})`;
}

export interface CronWeekCandidate {
  id: string;
  status: string;
  startDate: Date;
  deliveryDate: Date | null;
}

/**
 * Seleciona qual semana ENVIADA deve ser disparada na terça-feira à tarde:
 * busca a semana oficial cuja entrega cai na PRÓXIMA semana (entre +3 e +10 dias
 * corridos a partir da data civil de Cuiabá UTC-4).
 */
export function selectTargetWeekForTuesdayCron<T extends CronWeekCandidate>(
  weeks: T[],
  now: Date = new Date(),
): T | null {
  // Data civil em Cuiabá (UTC-4 fixo, sem horário de verão)
  const cuiabaMs = now.getTime() - 4 * 3600 * 1000;
  const cDate = new Date(cuiabaMs);
  const todayUtcMidnight = Date.UTC(cDate.getUTCFullYear(), cDate.getUTCMonth(), cDate.getUTCDate());
  const minMs = todayUtcMidnight + 3 * 86400000;
  const maxMs = todayUtcMidnight + 10 * 86400000;

  const eligible = weeks
    .filter((w) => {
      if (w.status !== "ENVIADA") return false;
      const ref = w.deliveryDate ?? w.startDate;
      const refUtc = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());
      return refUtc >= minMs && refUtc <= maxMs;
    })
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());

  return eligible[0] ?? null;
}

/** Formata quantidade no padrão LRV Alimenta (até 2 casas, vírgula decimal, sem zeros sobrando). */
export function fmtInformativoQty(n: number): string {
  const r = Math.round(n * 100) / 100;
  if (Number.isInteger(r)) return String(r);
  return r.toFixed(2).replace(/0+$/, "").replace(".", ",");
}

/** Normaliza lista de e-mails (converte `;` em `,`, remove espaços e duplicatas). */
export function parseEmailList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.replace(/;/g, ",").split(",")) {
    const clean = part.trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function isEstoqueCentralOrigin(supplierName: string, isStockable?: boolean): boolean {
  if (isStockable) return true;
  const up = supplierName.trim().toUpperCase();
  return up === ESTOQUE_CENTRAL_LABEL || up.startsWith("ESTOQUE CENTRAL");
}

/**
 * Ordenação fiel à regra da equipe:
 * 1) Fornecedores em ordem alfabética (pt-BR), com ESTOQUE CENTRAL sempre por último.
 * 2) Produtos em ordem alfabética (pt-BR) dentro de cada origem.
 */
export function groupInformativoItems(items: InformativoItem[]): InformativoGroup[] {
  const positive = items.filter((it) => Number.isFinite(it.quantity) && it.quantity > 0);
  const byOrigin = new Map<string, InformativoGroup>();

  for (const it of positive) {
    const isCd = isEstoqueCentralOrigin(it.supplierName, it.isStockable);
    const label = isCd ? `${ESTOQUE_CENTRAL_LABEL} (CD)` : it.supplierName.trim();
    const key = isCd ? "__CD__" : label.toUpperCase();
    let group = byOrigin.get(key);
    if (!group) {
      group = { supplierName: label, isEstoqueCentral: isCd, items: [] };
      byOrigin.set(key, group);
    }
    group.items.push(it);
  }

  const groups = [...byOrigin.values()];
  for (const g of groups) {
    g.items.sort((a, b) => a.productName.localeCompare(b.productName, "pt-BR"));
  }

  groups.sort((a, b) => {
    if (a.isEstoqueCentral && !b.isEstoqueCentral) return 1;
    if (!a.isEstoqueCentral && b.isEstoqueCentral) return -1;
    return a.supplierName.localeCompare(b.supplierName, "pt-BR");
  });

  return groups;
}

export function summarizeInformativo(doc: InformativoDocument): {
  totalItems: number;
  directSuppliers: number;
  hasEstoqueCentral: boolean;
  summaryLine: string;
} {
  const groups = groupInformativoItems(doc.items);
  const totalItems = groups.reduce((s, g) => s + g.items.length, 0);
  const hasEstoqueCentral = groups.some((g) => g.isEstoqueCentral);
  const directSuppliers = groups.filter((g) => !g.isEstoqueCentral).length;

  const parts: string[] = [];
  parts.push(`${totalItems} ${totalItems === 1 ? "item" : "itens"}`);
  if (directSuppliers > 0) {
    parts.push(`${directSuppliers} ${directSuppliers === 1 ? "fornecedor" : "fornecedores"}`);
  }
  if (hasEstoqueCentral) {
    parts.push("Estoque Central (CD)");
  }
  return {
    totalItems,
    directSuppliers,
    hasEstoqueCentral,
    summaryLine: parts.join(" · "),
  };
}

export function buildInformativoSubject(doc: Pick<InformativoDocument, "weekLabel" | "schoolName">): string {
  return `*NÃO RESPONDA* · Guia de Alimentação Escolar — ${doc.weekLabel} — ${doc.schoolName}`;
}

export function buildInformativoPdfFilename(doc: Pick<InformativoDocument, "weekLabel" | "schoolName">): string {
  const slug = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const wk = slug(doc.weekLabel.replace(/^semana\s*/i, "")) || "Semana";
  const sc = slug(doc.schoolName) || "Escola";
  return `Guia-Alimentacao-Escolar-${wk}-${sc}.pdf`;
}

/** Converte horário de Cuiabá (UTC-4, sem horário de verão) para expressão Cron da Vercel. */
export function buildTuesdayCronExpression(hourCuiaba: 14 | 15 | 16): {
  cron: string;
  utcHour: number;
  labelCuiaba: string;
} {
  const utcHour = hourCuiaba + 4; // Cuiabá = UTC-4 fixo
  return {
    cron: `0 ${utcHour} * * 2`,
    utcHour,
    labelCuiaba: `Terças-feiras às ${String(hourCuiaba).padStart(2, "0")}h00 (Cuiabá)`,
  };
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Gera o HTML final do e-mail (compatível com Gmail, Outlook, Webmail e celular).
 * Visual sóbrio na identidade do LRV Alimenta: verde esmeralda fechado (#0f6b47),
 * tipografia limpa, cabeçalho com brasão discreto e tabela opcional para leitura rápida.
 */
export function buildInformativoEmailHtml(
  doc: InformativoDocument,
  options: InformativoOptions,
  logoSrc = "/brasao-lrv.png",
): string {
  const groups = groupInformativoItems(doc.items);
  const summary = summarizeInformativo(doc);
  const pdfName = buildInformativoPdfFilename(doc);
  const instruction = options.instructionText.trim() || DEFAULT_KITCHEN_INSTRUCTION;

  const tableSection = options.showTableInEmail
    ? `
      <div style="margin-top:20px;">
        <div style="font-size:12px;font-weight:700;color:#475569;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:8px;">
          Resumo dos itens previstos para entrega
        </div>
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;border:1px solid #cbd5e1;font-size:13px;">
          <thead>
            <tr style="background-color:#f1f5f9;">
              <th align="left" style="padding:9px 10px;border-bottom:1px solid #cbd5e1;color:#334155;font-size:11px;text-transform:uppercase;letter-spacing:0.04em;">Produto</th>
              <th align="right" style="padding:9px 10px;border-bottom:1px solid #cbd5e1;color:#334155;font-size:11px;text-transform:uppercase;letter-spacing:0.04em;width:92px;">Qtd</th>
              <th align="left" style="padding:9px 10px;border-bottom:1px solid #cbd5e1;color:#334155;font-size:11px;text-transform:uppercase;letter-spacing:0.04em;width:165px;">Marca aprovada</th>
            </tr>
          </thead>
          <tbody>
            ${groups
              .map((g) => {
                const headerBg = g.isEstoqueCentral ? "#eff6ff" : "#ecfdf5";
                const headerFg = g.isEstoqueCentral ? "#1e3a5f" : "#065f46";
                const headerBorder = g.isEstoqueCentral ? "#bfdbfe" : "#a7f3d0";
                const groupHeader = `
                  <tr>
                    <td colspan="3" style="background-color:${headerBg};color:${headerFg};border-top:1px solid ${headerBorder};border-bottom:1px solid ${headerBorder};padding:8px 10px;font-weight:700;font-size:12px;letter-spacing:0.02em;">
                      ${g.isEstoqueCentral ? "ESTOQUE CENTRAL (CD)" : `FORNECEDOR · ${escapeHtml(g.supplierName)}`}
                      <span style="font-weight:400;color:#475569;font-size:11px;"> (${g.items.length} ${g.items.length === 1 ? "item" : "itens"})</span>
                    </td>
                  </tr>`;
                const rows = g.items
                  .map(
                    (it, idx) => `
                  <tr style="background-color:${idx % 2 === 1 ? "#f8fafc" : "#ffffff"};">
                    <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;color:#0f172a;">
                      ${escapeHtml(it.productName)}
                    </td>
                    <td align="right" style="padding:8px 10px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:nowrap;">
                      ${escapeHtml(fmtInformativoQty(it.quantity))} <span style="font-weight:400;color:#64748b;font-size:11px;">${escapeHtml(it.unit)}</span>
                    </td>
                    <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;">
                      ${escapeHtml(it.approvedBrand?.trim() || "—")}
                    </td>
                  </tr>`,
                  )
                  .join("");
                return groupHeader + rows;
              })
              .join("")}
          </tbody>
        </table>
      </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(buildInformativoSubject(doc))}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f6f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#0f172a;line-height:1.45;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f6f5;padding:20px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;background-color:#ffffff;border:1px solid #dce3df;border-radius:10px;overflow:hidden;">
          <!-- Faixa superior sutil na cor oficial -->
          <tr>
            <td style="height:4px;background-color:#0f6b47;font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Cabeçalho institucional -->
          <tr>
            <td style="padding:20px 24px 16px 24px;border-bottom:1px solid #e2e8f0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  ${
                    logoSrc
                      ? `<td width="46" valign="middle" style="padding-right:12px;">
                    <img src="${escapeHtml(logoSrc)}" alt="Brasão de Lucas do Rio Verde" width="38" height="38" style="display:block;width:38px;height:38px;object-fit:contain;" />
                  </td>`
                      : ""
                  }
                  <td valign="middle">
                    <div style="font-size:11px;font-weight:700;color:#0f6b47;letter-spacing:0.04em;text-transform:uppercase;">
                      Prefeitura de Lucas do Rio Verde – MT
                    </div>
                    <div style="font-size:16px;font-weight:700;color:#0f172a;margin-top:2px;">
                      Guia de Conferência de Alimentação Escolar
                    </div>
                    <div style="font-size:12px;color:#64748b;margin-top:1px;">
                      Secretaria Municipal de Educação · Coordenação de Alimentação Escolar
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Corpo principal -->
          <tr>
            <td style="padding:20px 24px;">
              <p style="margin:0 0 14px 0;font-size:14px;color:#1e293b;">
                À Coordenação, Direção e Equipe da Cozinha,
              </p>
              <p style="margin:0 0 16px 0;font-size:14px;color:#334155;">
                Segue em anexo o arquivo <b>PDF formatado em folha A4</b> pronto para impressão com os itens previstos para entrega na próxima semana.
              </p>

              <!-- Bloco de identificação da unidade -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8faf9;border:1px solid #dce5df;border-radius:8px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:0.04em;font-weight:600;">
                      Unidade escolar
                    </div>
                    <div style="font-size:16px;font-weight:700;color:#0f172a;margin-top:2px;">
                      ${escapeHtml(doc.schoolName)}
                    </div>
                    <div style="font-size:13px;color:#475569;margin-top:6px;">
                      <b>Período:</b> ${escapeHtml(doc.weekLabel)} (${escapeHtml(doc.monthLabel)})
                      &nbsp;·&nbsp;
                      <b>Entrega prevista:</b> ${escapeHtml(doc.deliveryDateLabel)}
                    </div>
                    <div style="font-size:12px;color:#0f6b47;font-weight:600;margin-top:6px;">
                      ${escapeHtml(summary.summaryLine)}
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Orientação para a cozinha -->
              <div style="margin-top:14px;padding:12px 14px;border:1px dashed #94a3b8;border-radius:8px;background-color:#fcfdfd;font-size:13px;color:#334155;">
                <b style="color:#0f172a;">Instrução para a cozinha:</b><br />
                ${escapeHtml(instruction)}
              </div>

              <!-- Referência discreta ao PDF anexo -->
              <div style="margin-top:14px;padding:10px 14px;background-color:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;font-size:12px;color:#14532d;">
                <b>Anexo pronto para imprimir (A4):</b> ${escapeHtml(pdfName)}
              </div>

              ${tableSection}
            </td>
          </tr>

          <!-- Rodapé -->
          <tr>
            <td style="padding:16px 24px;background-color:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
              <div style="font-size:12px;font-weight:600;color:#334155;">
                Coordenação de Alimentação Escolar · Prefeitura de Lucas do Rio Verde – MT
              </div>
              <div style="font-size:11px;color:#64748b;margin-top:4px;">
                E-mail gerado automaticamente pelo LRV Alimenta. Por favor, não responda a esta mensagem.
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
