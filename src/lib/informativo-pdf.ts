// LRV Alimenta — Gerador vetorial de PDF A4 oficial com pdf-lib
// Funciona tanto no navegador (prévia instantânea) quanto no servidor Vercel Free Tier
// (sem Chromium/Puppeteer, ~50–120ms por escola, ~40–60 KB com brasão embutido).

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import {
  DEFAULT_KITCHEN_INSTRUCTION,
  fmtInformativoQty,
  groupInformativoItems,
  summarizeInformativo,
  type InformativoDocument,
  type InformativoOptions,
} from "./informativo";

const A4_WIDTH = 595.28; // 210mm em pontos
const A4_HEIGHT = 841.89; // 297mm em pontos
const MARGIN_X = 38;
const MARGIN_TOP = 36;
const MARGIN_BOTTOM = 44;
const CONTENT_W = A4_WIDTH - MARGIN_X * 2;

// Paleta institucional sóbria — funciona com nitidez em tela e em impressora P&B
const C = {
  brand: rgb(15 / 255, 107 / 255, 71 / 255), // #0f6b47 esmeralda fechado
  brandLight: rgb(236 / 255, 250 / 255, 243 / 255), // #ecfaf3
  brandBorder: rgb(167 / 255, 224 / 255, 198 / 255),
  cdBg: rgb(238 / 255, 244 / 255, 252 / 255), // #eef4fc
  cdText: rgb(30 / 255, 58 / 255, 95 / 255),
  cdBorder: rgb(191 / 255, 214 / 255, 245 / 255),
  ink: rgb(15 / 255, 23 / 255, 42 / 255), // #0f172a
  muted: rgb(88 / 255, 102 / 255, 122 / 255), // #58667a
  subtle: rgb(134 / 255, 146 / 255, 163 / 255),
  line: rgb(208 / 255, 216 / 255, 224 / 255),
  lineStrong: rgb(148 / 255, 163 / 255, 184 / 255),
  panel: rgb(247 / 255, 249 / 255, 248 / 255),
  zebra: rgb(248 / 255, 250 / 255, 252 / 255),
  headBg: rgb(241 / 255, 245 / 255, 249 / 255),
  white: rgb(1, 1, 1),
};

/**
 * StandardFonts do PDF usam WinAnsi (ISO-8859-1 + extras): suporta TODOS os
 * acentos do português (áàâãéêíóôõúç–—·ºª), mas falha em emojis/símbolos fora
 * da tabela. Sanitizamos apenas caracteres fora do WinAnsi.
 */
export function toWinAnsiSafe(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2022]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = toWinAnsiSafe(text);
  if (!safe) return [""];
  const words = safe.split(" ");
  const lines: string[] = [];
  let cur = "";

  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(cand, size) <= maxWidth) {
      cur = cand;
    } else {
      if (cur) lines.push(cur);
      // Palavra muito longa: quebra por caractere para nunca estourar a célula
      if (font.widthOfTextAtSize(w, size) > maxWidth) {
        let part = "";
        for (const ch of w) {
          if (font.widthOfTextAtSize(part + ch, size) <= maxWidth) {
            part += ch;
          } else {
            if (part) lines.push(part);
            part = ch;
          }
        }
        cur = part;
      } else {
        cur = w;
      }
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawDashedRect(
  page: PDFPage,
  x: number,
  y: number,
  w: number,
  h: number,
  color: ReturnType<typeof rgb>,
) {
  const dash = 4;
  const gap = 3;
  // Horizontal top & bottom
  for (let cx = x; cx < x + w; cx += dash + gap) {
    const x2 = Math.min(cx + dash, x + w);
    page.drawLine({ start: { x: cx, y }, end: { x: x2, y }, thickness: 0.75, color });
    page.drawLine({ start: { x: cx, y: y + h }, end: { x: x2, y: y + h }, thickness: 0.75, color });
  }
  // Vertical left & right
  for (let cy = y; cy < y + h; cy += dash + gap) {
    const y2 = Math.min(cy + dash, y + h);
    page.drawLine({ start: { x, y: cy }, end: { x, y: y2 }, thickness: 0.75, color });
    page.drawLine({ start: { x: x + w, y: cy }, end: { x: x + w, y: y2 }, thickness: 0.75, color });
  }
}

export interface GeneratedPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  sizeBytes: number;
}

export async function buildInformativoPdf(
  doc: InformativoDocument,
  options: InformativoOptions,
  logoPngBytes?: Uint8Array | null,
): Promise<GeneratedPdfResult> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(toWinAnsiSafe(`Guia de Conferência de Alimentação Escolar — ${doc.weekLabel} — ${doc.schoolName}`));
  pdf.setAuthor("Prefeitura Municipal de Lucas do Rio Verde - Coordenação de Alimentação Escolar");
  pdf.setCreator("LRV Alimenta");

  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  let logoImg: PDFImage | null = null;
  if (logoPngBytes && logoPngBytes.byteLength > 0) {
    try {
      logoImg = await pdf.embedPng(logoPngBytes);
    } catch {
      logoImg = null;
    }
  }

  const groups = groupInformativoItems(doc.items);
  const summary = summarizeInformativo(doc);
  const instruction = options.instructionText.trim() || DEFAULT_KITCHEN_INSTRUCTION;

  // Cálculo responsivo das larguras de coluna da tabela A4
  const checkW = options.showCheckColumn ? 24 : 0;
  const qtyW = 68;
  const obsW = options.showObsColumn ? 88 : 0;
  const brandW = options.showObsColumn ? 132 : 168;
  const prodW = CONTENT_W - checkW - qtyW - brandW - obsW;

  const colX = {
    check: MARGIN_X,
    prod: MARGIN_X + checkW,
    qty: MARGIN_X + checkW + prodW,
    brand: MARGIN_X + checkW + prodW + qtyW,
    obs: MARGIN_X + checkW + prodW + qtyW + brandW,
  };

  let page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
  let pageNumber = 1;
  let y = A4_HEIGHT - MARGIN_TOP;

  // ── Cabeçalho completo da Página 1 ──────────────────────────────────────────
  const drawFirstPageHeader = (p: PDFPage) => {
    // Faixa fina institucional no topo
    p.drawRectangle({
      x: MARGIN_X,
      y: A4_HEIGHT - 22,
      width: CONTENT_W,
      height: 2.5,
      color: C.brand,
    });

    const headerTop = A4_HEIGHT - 32;
    let textLeft = MARGIN_X;
    if (logoImg) {
      const dims = logoImg.scaleToFit(36, 36);
      p.drawImage(logoImg, {
        x: MARGIN_X,
        y: headerTop - 36,
        width: dims.width,
        height: dims.height,
      });
      textLeft = MARGIN_X + 44;
    }

    p.drawText(toWinAnsiSafe("PREFEITURA MUNICIPAL DE LUCAS DO RIO VERDE - MT"), {
      x: textLeft,
      y: headerTop - 10,
      size: 7.5,
      font: fontBold,
      color: C.brand,
    });
    p.drawText(toWinAnsiSafe("Guia de Conferência de Alimentação Escolar"), {
      x: textLeft,
      y: headerTop - 24,
      size: 12.2,
      font: fontBold,
      color: C.ink,
    });
    p.drawText(toWinAnsiSafe("Secretaria Municipal de Educação · Coordenação de Alimentação Escolar"), {
      x: textLeft,
      y: headerTop - 35,
      size: 7.6,
      font: fontRegular,
      color: C.muted,
    });

    // Bloco direito: Semana + Entrega prevista
    const boxW = 166;
    const boxX = MARGIN_X + CONTENT_W - boxW;
    const boxY = headerTop - 38;
    p.drawRectangle({
      x: boxX,
      y: boxY,
      width: boxW,
      height: 38,
      color: C.panel,
      borderColor: C.line,
      borderWidth: 0.75,
    });
    p.drawText(toWinAnsiSafe(doc.weekLabel.toUpperCase()), {
      x: boxX + 9,
      y: boxY + 25,
      size: 9.5,
      font: fontBold,
      color: C.brand,
    });
    p.drawText(toWinAnsiSafe(`Período: ${doc.monthLabel}`), {
      x: boxX + 9,
      y: boxY + 14.5,
      size: 7.5,
      font: fontRegular,
      color: C.muted,
    });
    p.drawText(toWinAnsiSafe(`Entrega: ${doc.deliveryDateLabel}`), {
      x: boxX + 9,
      y: boxY + 5,
      size: 7.5,
      font: fontBold,
      color: C.ink,
    });

    // Divisor inferior do cabeçalho
    const divY = headerTop - 46;
    p.drawLine({
      start: { x: MARGIN_X, y: divY },
      end: { x: MARGIN_X + CONTENT_W, y: divY },
      thickness: 0.75,
      color: C.line,
    });

    // Faixa da Unidade Escolar
    const unitBoxH = 38;
    const unitBoxY = divY - 8 - unitBoxH;
    p.drawRectangle({
      x: MARGIN_X,
      y: unitBoxY,
      width: CONTENT_W,
      height: unitBoxH,
      color: C.panel,
      borderColor: C.line,
      borderWidth: 0.75,
    });
    p.drawText(toWinAnsiSafe("UNIDADE ESCOLAR"), {
      x: MARGIN_X + 10,
      y: unitBoxY + 26,
      size: 7,
      font: fontBold,
      color: C.muted,
    });
    p.drawText(toWinAnsiSafe(doc.schoolName), {
      x: MARGIN_X + 10,
      y: unitBoxY + 11,
      size: 12,
      font: fontBold,
      color: C.ink,
    });

    const summaryText = toWinAnsiSafe(summary.summaryLine);
    const summaryW = fontBold.widthOfTextAtSize(summaryText, 8);
    p.drawText(summaryText, {
      x: MARGIN_X + CONTENT_W - 10 - summaryW,
      y: unitBoxY + 14,
      size: 8,
      font: fontBold,
      color: C.brand,
    });

    // Caixa de instrução para a cozinha (borda tracejada sutil)
    const instrLines = wrapText(instruction, fontRegular, 8.2, CONTENT_W - 22);
    const instrH = 18 + instrLines.length * 11 + 6;
    const instrY = unitBoxY - 8 - instrH;
    p.drawRectangle({
      x: MARGIN_X,
      y: instrY,
      width: CONTENT_W,
      height: instrH,
      color: rgb(252 / 255, 253 / 255, 252 / 255),
    });
    drawDashedRect(p, MARGIN_X, instrY, CONTENT_W, instrH, C.lineStrong);
    p.drawText(toWinAnsiSafe("Instrução para a cozinha (conferência no recebimento):"), {
      x: MARGIN_X + 10,
      y: instrY + instrH - 13,
      size: 8,
      font: fontBold,
      color: C.ink,
    });
    instrLines.forEach((line, idx) => {
      p.drawText(line, {
        x: MARGIN_X + 10,
        y: instrY + instrH - 25 - idx * 11,
        size: 8.2,
        font: fontRegular,
        color: C.muted,
      });
    });

    return instrY - 12;
  };

  // ── Cabeçalho compacto para Página 2+ ───────────────────────────────────────
  const drawContinuationHeader = (p: PDFPage) => {
    p.drawRectangle({
      x: MARGIN_X,
      y: A4_HEIGHT - 22,
      width: CONTENT_W,
      height: 2,
      color: C.brand,
    });
    let textLeft = MARGIN_X;
    if (logoImg) {
      const dims = logoImg.scaleToFit(20, 20);
      p.drawImage(logoImg, {
        x: MARGIN_X,
        y: A4_HEIGHT - 46,
        width: dims.width,
        height: dims.height,
      });
      textLeft = MARGIN_X + 26;
    }
    p.drawText(toWinAnsiSafe(`Guia de Conferência de Alimentação Escolar · ${doc.schoolName}`), {
      x: textLeft,
      y: A4_HEIGHT - 36,
      size: 9.5,
      font: fontBold,
      color: C.ink,
    });
    p.drawText(toWinAnsiSafe(`${doc.weekLabel} (${doc.monthLabel}) · Entrega: ${doc.deliveryDateLabel}`), {
      x: textLeft,
      y: A4_HEIGHT - 46,
      size: 7.5,
      font: fontRegular,
      color: C.muted,
    });
    const contY = A4_HEIGHT - 54;
    p.drawLine({
      start: { x: MARGIN_X, y: contY },
      end: { x: MARGIN_X + CONTENT_W, y: contY },
      thickness: 0.6,
      color: C.line,
    });
    return contY - 10;
  };

  // ── Cabeçalho da tabela (repetido no topo de cada página) ───────────────────
  const drawTableHeader = (p: PDFPage, topY: number): number => {
    const h = 21;
    const rowY = topY - h;
    p.drawRectangle({
      x: MARGIN_X,
      y: rowY,
      width: CONTENT_W,
      height: h,
      color: C.headBg,
      borderColor: C.lineStrong,
      borderWidth: 0.75,
    });

    const textY = rowY + 7;
    if (options.showCheckColumn) {
      p.drawText("OK", {
        x: colX.check + 5,
        y: textY,
        size: 7,
        font: fontBold,
        color: C.muted,
      });
    }
    p.drawText("PRODUTO", { x: colX.prod + 6, y: textY, size: 7.5, font: fontBold, color: C.ink });

    const qtyHdr = "QTD";
    const qtyHdrW = fontBold.widthOfTextAtSize(qtyHdr, 7.5);
    p.drawText(qtyHdr, { x: colX.qty + qtyW - 7 - qtyHdrW, y: textY, size: 7.5, font: fontBold, color: C.ink });

    p.drawText("MARCA APROVADA", { x: colX.brand + 7, y: textY, size: 7.5, font: fontBold, color: C.ink });

    if (options.showObsColumn) {
      p.drawText("OBS. / CONF.", { x: colX.obs + 6, y: textY, size: 7.2, font: fontBold, color: C.muted });
    }
    return rowY;
  };

  const addNewPage = () => {
    page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
    pageNumber++;
    y = drawContinuationHeader(page);
    y = drawTableHeader(page, y);
  };

  y = drawFirstPageHeader(page);
  y = drawTableHeader(page, y);

  // ── Linhas agrupadas por Fornecedor / Estoque Central ───────────────────────
  for (const group of groups) {
    const groupHeaderH = 20;
    const minNextRowH = 20;

    // Nunca deixa o título de um fornecedor órfão no fim da página
    if (y - (groupHeaderH + minNextRowH) < MARGIN_BOTTOM) {
      addNewPage();
    }

    const gY = y - groupHeaderH;
    page.drawRectangle({
      x: MARGIN_X,
      y: gY,
      width: CONTENT_W,
      height: groupHeaderH,
      color: group.isEstoqueCentral ? C.cdBg : C.brandLight,
      borderColor: group.isEstoqueCentral ? C.cdBorder : C.brandBorder,
      borderWidth: 0.75,
    });

    const gTitle = group.isEstoqueCentral
      ? "ESTOQUE CENTRAL (CD)"
      : `FORNECEDOR / ORIGEM: ${group.supplierName.toUpperCase()}`;
    page.drawText(toWinAnsiSafe(gTitle), {
      x: MARGIN_X + 8,
      y: gY + 6.5,
      size: 8.2,
      font: fontBold,
      color: group.isEstoqueCentral ? C.cdText : C.brand,
    });

    const gCount = toWinAnsiSafe(`${group.items.length} ${group.items.length === 1 ? "item" : "itens"}`);
    const gCountW = fontRegular.widthOfTextAtSize(gCount, 7.5);
    page.drawText(gCount, {
      x: MARGIN_X + CONTENT_W - 8 - gCountW,
      y: gY + 6.5,
      size: 7.5,
      font: fontRegular,
      color: C.muted,
    });
    y = gY;

    group.items.forEach((item, idx) => {
      const prodLines = wrapText(item.productName, fontRegular, 8.6, prodW - 12);
      const brandLines = wrapText(item.approvedBrand?.trim() || "—", fontRegular, 7.8, brandW - 12);
      const maxLines = Math.max(prodLines.length, brandLines.length, 1);
      const rowH = Math.max(20, maxLines * 10.5 + 8);

      if (y - rowH < MARGIN_BOTTOM) {
        addNewPage();
        // Repete faixa discreta "(continuação)" do fornecedor na página nova
        const contH = 16;
        const cY = y - contH;
        page.drawRectangle({
          x: MARGIN_X,
          y: cY,
          width: CONTENT_W,
          height: contH,
          color: group.isEstoqueCentral ? C.cdBg : C.brandLight,
          borderColor: group.isEstoqueCentral ? C.cdBorder : C.brandBorder,
          borderWidth: 0.5,
        });
        page.drawText(
          toWinAnsiSafe(
            `${group.isEstoqueCentral ? "ESTOQUE CENTRAL (CD)" : group.supplierName.toUpperCase()} (continuação)`,
          ),
          {
            x: MARGIN_X + 8,
            y: cY + 4.5,
            size: 7.5,
            font: fontBold,
            color: group.isEstoqueCentral ? C.cdText : C.brand,
          },
        );
        y = cY;
      }

      const rY = y - rowH;
      if (idx % 2 === 1) {
        page.drawRectangle({
          x: MARGIN_X,
          y: rY,
          width: CONTENT_W,
          height: rowH,
          color: C.zebra,
        });
      }

      // Bordas sutis da linha
      page.drawRectangle({
        x: MARGIN_X,
        y: rY,
        width: CONTENT_W,
        height: rowH,
        borderColor: C.line,
        borderWidth: 0.5,
      });

      // Divisórias verticais leves
      for (const vx of [
        options.showCheckColumn ? colX.prod : null,
        colX.qty,
        colX.brand,
        options.showObsColumn ? colX.obs : null,
      ]) {
        if (vx === null) continue;
        page.drawLine({
          start: { x: vx, y: rY },
          end: { x: vx, y: rY + rowH },
          thickness: 0.4,
          color: C.line,
        });
      }

      // Quadradinho [ ] para conferência à caneta
      if (options.showCheckColumn) {
        const boxS = 9.5;
        page.drawRectangle({
          x: colX.check + (checkW - boxS) / 2,
          y: rY + (rowH - boxS) / 2,
          width: boxS,
          height: boxS,
          borderColor: C.lineStrong,
          borderWidth: 0.85,
          color: C.white,
        });
      }

      // Produto
      prodLines.forEach((line, li) => {
        page.drawText(line, {
          x: colX.prod + 6,
          y: rY + rowH - 12.5 - li * 10.5,
          size: 8.6,
          font: fontRegular,
          color: C.ink,
        });
      });

      // Quantidade + Unidade (alinhada à direita)
      const qtyStr = toWinAnsiSafe(fmtInformativoQty(item.quantity));
      const unitStr = toWinAnsiSafe(` ${item.unit}`);
      const qtyWidth = fontBold.widthOfTextAtSize(qtyStr, 9.2);
      const unitWidth = fontRegular.widthOfTextAtSize(unitStr, 7.2);
      const rightEdge = colX.qty + qtyW - 7;
      const baseMidY = rY + rowH - 13;
      page.drawText(qtyStr, {
        x: rightEdge - unitWidth - qtyWidth,
        y: baseMidY,
        size: 9.2,
        font: fontBold,
        color: C.ink,
      });
      page.drawText(unitStr, {
        x: rightEdge - unitWidth,
        y: baseMidY + 0.3,
        size: 7.2,
        font: fontRegular,
        color: C.muted,
      });

      // Marca aprovada
      brandLines.forEach((line, li) => {
        page.drawText(line, {
          x: colX.brand + 7,
          y: rY + rowH - 12.5 - li * 10,
          size: 7.8,
          font: fontRegular,
          color: item.approvedBrand ? C.ink : C.subtle,
        });
      });

      y = rY;
    });
  }

  // ── Bloco final de assinatura (nunca dividido entre páginas) ────────────────
  const sigBlockH = 74;
  if (y - sigBlockH < MARGIN_BOTTOM + 8) {
    page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
    pageNumber++;
    y = drawContinuationHeader(page) - 8;
  }

  const sigLineY = y - 42;
  const leftSigW = 240;
  const rightSigX = MARGIN_X + CONTENT_W - 220;

  page.drawLine({
    start: { x: MARGIN_X + 10, y: sigLineY },
    end: { x: MARGIN_X + 10 + leftSigW, y: sigLineY },
    thickness: 0.7,
    color: C.lineStrong,
  });
  page.drawText(toWinAnsiSafe("Responsável pelo recebimento / Cozinha"), {
    x: MARGIN_X + 10,
    y: sigLineY - 11,
    size: 7.8,
    font: fontBold,
    color: C.ink,
  });
  page.drawText(toWinAnsiSafe("Data da conferência: ____ / ____ / ________"), {
    x: MARGIN_X + 10,
    y: sigLineY - 22,
    size: 7.4,
    font: fontRegular,
    color: C.muted,
  });

  page.drawLine({
    start: { x: rightSigX, y: sigLineY },
    end: { x: rightSigX + 210, y: sigLineY },
    thickness: 0.7,
    color: C.lineStrong,
  });
  page.drawText(toWinAnsiSafe("Coordenação de Alimentação Escolar"), {
    x: rightSigX,
    y: sigLineY - 11,
    size: 7.8,
    font: fontBold,
    color: C.ink,
  });
  page.drawText(toWinAnsiSafe("Prefeitura de Lucas do Rio Verde - MT"), {
    x: rightSigX,
    y: sigLineY - 22,
    size: 7.4,
    font: fontRegular,
    color: C.muted,
  });

  // ── Rodapé discreto em TODAS as páginas ("Página X de Y") ───────────────────
  const allPages = pdf.getPages();
  const totalPages = allPages.length;
  allPages.forEach((p, i) => {
    const footY = 22;
    p.drawLine({
      start: { x: MARGIN_X, y: footY + 11 },
      end: { x: MARGIN_X + CONTENT_W, y: footY + 11 },
      thickness: 0.5,
      color: C.line,
    });
    const leftFoot = toWinAnsiSafe(
      `LRV Alimenta · Documento automático para conferência de entrega · ${doc.schoolName}`,
    );
    p.drawText(leftFoot, {
      x: MARGIN_X,
      y: footY,
      size: 7,
      font: fontRegular,
      color: C.subtle,
    });
    const rightFoot = toWinAnsiSafe(`Página ${i + 1} de ${totalPages}`);
    const rightW = fontBold.widthOfTextAtSize(rightFoot, 7.2);
    p.drawText(rightFoot, {
      x: MARGIN_X + CONTENT_W - rightW,
      y: footY,
      size: 7.2,
      font: fontBold,
      color: C.muted,
    });
  });

  const bytes = await pdf.save();
  return {
    bytes,
    pageCount: totalPages,
    sizeBytes: bytes.byteLength,
  };
}
