// LRV Alimenta — Gerador vetorial de PDF A4 para Folhas de Pedido (Alimentação Escolar)
// Projetado prioritariamente para impressão P&B de alta legibilidade nas cozinhas escolares:
// letras grandes e nítidas, linhas bem separadas, zebra clara para não pular linha à caneta
// e zero ruído técnico no cabeçalho ou rodapé.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import {
  OFFICIAL_PREFEITURA,
  type FolhaBakerySchedule,
  type FolhaColumnRow,
  type FolhaPagePlan,
} from "./folha-pedido";
import { toWinAnsiSafe, type GeneratedPdfResult } from "./informativo-pdf";

const A4_WIDTH = 595.28; // 210mm
const A4_HEIGHT = 841.89; // 297mm
const MARGIN_X = 22;
const MARGIN_TOP = 20;
const MARGIN_BOTTOM = 18;
const CONTENT_W = A4_WIDTH - MARGIN_X * 2; // 551.28pt
const COL_GAP = 10;
const HALF_W = (CONTENT_W - COL_GAP) / 2; // 270.64pt

// Paleta pensada para ficar elegante em tela/cor E com contraste impecável em impressora P&B
const C = {
  brand: rgb(15 / 255, 107 / 255, 71 / 255), // #0f6b47 — imprime como cinza bem escuro
  brandTint: rgb(220 / 255, 236 / 255, 227 / 255), // #dcece3 — imprime como cinza médio-claro distinto da zebra
  brandDeep: rgb(12 / 255, 68 / 255, 44 / 255),
  cdDeep: rgb(25 / 255, 52 / 255, 88 / 255),
  cdTint: rgb(222 / 255, 232 / 255, 245 / 255),
  ink: rgb(10 / 255, 14 / 255, 22 / 255), // preto puro legível para leitura fácil
  muted: rgb(62 / 255, 74 / 255, 90 / 255),
  line: rgb(135 / 255, 146 / 255, 160 / 255), // grade bem visível em P&B (não apaga na impressão)
  lineStrong: rgb(55 / 255, 65 / 255, 81 / 255), // bordas principais firmes
  headBg: rgb(232 / 255, 237 / 255, 242 / 255),
  zebra: rgb(241 / 255, 243 / 255, 245 / 255), // zebra nítida em laser P&B para guiar a caneta
  panel: rgb(247 / 255, 249 / 255, 250 / 255),
  white: rgb(1, 1, 1),
};

function fitText(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const safe = toWinAnsiSafe(text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  let out = safe;
  while (out.length > 3 && font.widthOfTextAtSize(out + "...", size) > maxWidth) {
    out = out.slice(0, -1);
  }
  return out.trimEnd() + "...";
}

function drawCheckbox(page: PDFPage, x: number, y: number, size = 7.8) {
  page.drawRectangle({
    x,
    y,
    width: size,
    height: size,
    color: C.white,
    borderColor: C.ink,
    borderWidth: 0.9,
  });
}

function drawColumnTable(
  page: PDFPage,
  x: number,
  topY: number,
  width: number,
  rows: FolhaColumnRow[],
  rowH: number,
  headerH: number,
  isBackCd: boolean,
  fontRegular: PDFFont,
  fontBold: PDFFont,
) {
  const pedidoW = 39;
  const estoqueW = 44;
  const prodW = width - pedidoW - estoqueW; // ~187.6pt

  // Cabeçalho da tabela: PEDIDO | PRODUTO | ESTOQUE
  const thY = topY - headerH;
  page.drawRectangle({
    x,
    y: thY,
    width,
    height: headerH,
    color: C.headBg,
    borderColor: C.lineStrong,
    borderWidth: 0.9,
  });
  page.drawLine({
    start: { x: x + pedidoW, y: thY },
    end: { x: x + pedidoW, y: topY },
    thickness: 0.8,
    color: C.lineStrong,
  });
  page.drawLine({
    start: { x: x + pedidoW + prodW, y: thY },
    end: { x: x + pedidoW + prodW, y: topY },
    thickness: 0.8,
    color: C.lineStrong,
  });

  const thSize = 8.2;
  const thTextY = thY + (headerH - thSize) / 2 + 1.4;
  const drawCentered = (label: string, colX: number, colW: number) => {
    const w = fontBold.widthOfTextAtSize(label, thSize);
    page.drawText(label, { x: colX + (colW - w) / 2, y: thTextY, size: thSize, font: fontBold, color: C.ink });
  };
  drawCentered("PEDIDO", x, pedidoW);
  drawCentered("PRODUTO", x + pedidoW, prodW);
  drawCentered("ESTOQUE", x + pedidoW + prodW, estoqueW);

  let y = thY;
  let itemIdxInCat = 0;

  // Fontes generosas e nítidas — mínimo 8pt mesmo em páginas muito cheias,
  // subindo até 9.8pt nas folhas folgadas (v0.6.17: faixa nova abaixo de 14pt
  // para acompanhar o piso de linha de 10.2pt)
  const itemFontSize =
    rowH >= 17 ? 9.6 : rowH >= 15.5 ? 9.2 : rowH >= 14 ? 8.9 : rowH >= 12 ? 8.5 : 8.0;
  const catFontSize = rowH >= 16 ? 8.8 : rowH >= 12 ? 8.3 : 7.9;

  for (const row of rows) {
    y -= rowH;

    if (row.type === "category") {
      itemIdxInCat = 0;
      const catFill = isBackCd ? C.cdTint : C.brandTint;
      const catInk = isBackCd ? C.cdDeep : C.brandDeep;

      page.drawRectangle({
        x,
        y,
        width,
        height: rowH,
        color: catFill,
        borderColor: C.lineStrong,
        borderWidth: 0.8,
      });

      const catTitle = toWinAnsiSafe(
        row.continuation ? `${row.label.toUpperCase()} (CONTINUAÇÃO)` : row.label.toUpperCase(),
      );
      const fittedCat = fitText(catTitle, fontBold, catFontSize, width - 10);
      const cw = fontBold.widthOfTextAtSize(fittedCat, catFontSize);
      page.drawText(fittedCat, {
        x: x + (width - cw) / 2,
        y: y + (rowH - catFontSize) / 2 + 1.4,
        size: catFontSize,
        font: fontBold,
        color: catInk,
      });
      continue;
    }

    // Zebra bem visível em P&B para guiar a vista e evitar erro de linha
    const bg = itemIdxInCat % 2 === 1 ? C.zebra : C.white;
    itemIdxInCat++;

    page.drawRectangle({
      x,
      y,
      width,
      height: rowH,
      color: bg,
      borderColor: C.line,
      borderWidth: 0.65,
    });

    // Divisórias verticais firmes para a escrita à caneta em PEDIDO e ESTOQUE
    page.drawLine({
      start: { x: x + pedidoW, y },
      end: { x: x + pedidoW, y: y + rowH },
      thickness: 0.7,
      color: C.lineStrong,
    });
    page.drawLine({
      start: { x: x + pedidoW + prodW, y },
      end: { x: x + pedidoW + prodW, y: y + rowH },
      thickness: 0.7,
      color: C.lineStrong,
    });

    const label = fitText(row.label, fontRegular, itemFontSize, prodW - 9);
    page.drawText(label, {
      x: x + pedidoW + 4.5,
      y: y + (rowH - itemFontSize) / 2 + 1.6,
      size: itemFontSize,
      font: fontRegular,
      color: C.ink,
    });
  }

  // Moldura externa firme ao redor da tabela
  const totalH = topY - y;
  page.drawRectangle({
    x,
    y,
    width,
    height: totalH,
    borderColor: C.lineStrong,
    borderWidth: 0.95,
  });
}

function drawBakeryScheduleBox(
  page: PDFPage,
  schedule: FolhaBakerySchedule,
  topY: number,
  fontRegular: PDFFont,
  fontBold: PDFFont,
): number {
  const headerH = 16;
  const rowH = 20;
  const boxH = headerH + rowH * 2;
  const bottomY = topY - boxH;

  // Moldura externa
  page.drawRectangle({
    x: MARGIN_X,
    y: bottomY,
    width: CONTENT_W,
    height: boxH,
    color: C.white,
    borderColor: C.lineStrong,
    borderWidth: 0.9,
  });

  // Faixa de título
  const titleY = topY - headerH;
  page.drawRectangle({
    x: MARGIN_X,
    y: titleY,
    width: CONTENT_W,
    height: headerH,
    color: C.brandTint,
    borderColor: C.lineStrong,
    borderWidth: 0.8,
  });
  const titleText = "PROGRAMAÇÃO DA SEMANA — LANCHE E PÃES";
  const tw = fontBold.widthOfTextAtSize(titleText, 8.2);
  page.drawText(titleText, {
    x: MARGIN_X + (CONTENT_W - tw) / 2,
    y: titleY + 4.5,
    size: 8.2,
    font: fontBold,
    color: C.brandDeep,
  });

  // Divisória entre linha 1 (Lanche) e linha 2 (Pão Francês | Pão de Cachorro-Quente)
  const midY = bottomY + rowH;
  page.drawLine({
    start: { x: MARGIN_X, y: midY },
    end: { x: MARGIN_X + CONTENT_W, y: midY },
    thickness: 0.65,
    color: C.line,
  });

  const fs = 8.9;

  // Linha 1: Qual é o lanche da semana?
  const r1Base = midY + 6.5;
  const lancheLbl = "Lanche da semana:";
  page.drawText(lancheLbl, { x: MARGIN_X + 8, y: r1Base, size: fs, font: fontBold, color: C.ink });
  const lancheStart = MARGIN_X + 12 + fontBold.widthOfTextAtSize(lancheLbl, fs);
  if (schedule.lanche.trim()) {
    page.drawText(fitText(schedule.lanche, fontBold, 9.3, MARGIN_X + CONTENT_W - lancheStart - 10), {
      x: lancheStart,
      y: r1Base,
      size: 9.3,
      font: fontBold,
      color: C.brandDeep,
    });
  } else {
    page.drawLine({
      start: { x: lancheStart, y: r1Base - 1.5 },
      end: { x: MARGIN_X + CONTENT_W - 10, y: r1Base - 1.5 },
      thickness: 0.7,
      color: C.lineStrong,
    });
  }

  // Linha 2 dividida ao meio: Qtd. Pão Francês | Qtd. Pão de Cachorro-Quente
  const splitX = MARGIN_X + CONTENT_W / 2;
  page.drawLine({
    start: { x: splitX, y: bottomY },
    end: { x: splitX, y: midY },
    thickness: 0.7,
    color: C.line,
  });

  const r2Base = bottomY + 6.5;

  const pfLbl = "Qtd. Pão Francês:";
  page.drawText(pfLbl, { x: MARGIN_X + 8, y: r2Base, size: fs, font: fontBold, color: C.ink });
  const pfStart = MARGIN_X + 12 + fontBold.widthOfTextAtSize(pfLbl, fs);
  if (schedule.paoFrances.trim()) {
    page.drawText(fitText(schedule.paoFrances, fontBold, 9.4, splitX - pfStart - 10), {
      x: pfStart,
      y: r2Base,
      size: 9.4,
      font: fontBold,
      color: C.brandDeep,
    });
  } else {
    page.drawLine({
      start: { x: pfStart, y: r2Base - 1.5 },
      end: { x: splitX - 10, y: r2Base - 1.5 },
      thickness: 0.7,
      color: C.lineStrong,
    });
  }

  const pqLbl = "Qtd. Pão de Cachorro-Quente:";
  page.drawText(pqLbl, { x: splitX + 8, y: r2Base, size: fs, font: fontBold, color: C.ink });
  const pqStart = splitX + 12 + fontBold.widthOfTextAtSize(pqLbl, fs);
  if (schedule.paoCachorroQuente.trim()) {
    page.drawText(fitText(schedule.paoCachorroQuente, fontBold, 9.4, MARGIN_X + CONTENT_W - pqStart - 10), {
      x: pqStart,
      y: r2Base,
      size: 9.4,
      font: fontBold,
      color: C.brandDeep,
    });
  } else {
    page.drawLine({
      start: { x: pqStart, y: r2Base - 1.5 },
      end: { x: MARGIN_X + CONTENT_W - 10, y: r2Base - 1.5 },
      thickness: 0.7,
      color: C.lineStrong,
    });
  }

  return bottomY;
}

function drawQualityFooter(
  page: PDFPage,
  plan: FolhaPagePlan,
  bottomY: number,
  boxH: number,
  fontRegular: PDFFont,
  fontBold: PDFFont,
) {
  const isCd = plan.side === "back";
  const headerH = 16;
  const headerBg = isCd ? C.cdTint : C.brandTint;
  const headerInk = isCd ? C.cdDeep : C.brandDeep;

  page.drawRectangle({
    x: MARGIN_X,
    y: bottomY,
    width: CONTENT_W,
    height: boxH,
    color: C.white,
    borderColor: C.lineStrong,
    borderWidth: 0.9,
  });

  const titleY = bottomY + boxH - headerH;
  page.drawRectangle({
    x: MARGIN_X,
    y: titleY,
    width: CONTENT_W,
    height: headerH,
    color: headerBg,
    borderColor: C.lineStrong,
    borderWidth: 0.8,
  });
  const titleText = fitText(plan.quality.title.toUpperCase(), fontBold, 8.2, CONTENT_W - 16);
  const tw = fontBold.widthOfTextAtSize(titleText, 8.2);
  page.drawText(titleText, {
    x: MARGIN_X + (CONTENT_W - tw) / 2,
    y: titleY + 4.5,
    size: 8.2,
    font: fontBold,
    color: headerInk,
  });

  const innerH = boxH - headerH;
  const lineH = innerH / 4;
  const fs = 8.4;

  const rowTop = (idx: number) => titleY - idx * lineH;
  const textBase = (idx: number) => rowTop(idx) - lineH + (lineH - fs) / 2 + 1.3;

  for (let i = 1; i <= 3; i++) {
    const ly = rowTop(i);
    page.drawLine({
      start: { x: MARGIN_X, y: ly },
      end: { x: MARGIN_X + CONTENT_W, y: ly },
      thickness: 0.6,
      color: C.line,
    });
  }

  // Linha 0: Pergunta + ☐ Sim   ☐ Não
  const qText = fitText(plan.quality.question, fontRegular, fs, CONTENT_W - 115);
  const qBase = textBase(0);
  page.drawText(qText, { x: MARGIN_X + 8, y: qBase, size: fs, font: fontRegular, color: C.ink });
  const simX = MARGIN_X + 8 + fontRegular.widthOfTextAtSize(qText, fs) + 12;
  drawCheckbox(page, simX, qBase - 0.5, 7.6);
  page.drawText("Sim", { x: simX + 11, y: qBase, size: fs, font: fontBold, color: C.ink });
  const naoX = simX + 38;
  drawCheckbox(page, naoX, qBase - 0.5, 7.6);
  page.drawText("Não", { x: naoX + 11, y: qBase, size: fs, font: fontBold, color: C.ink });

  // Linha 1: Qual? ☐ opções
  const optBase = textBase(1);
  page.drawText("Qual?", { x: MARGIN_X + 8, y: optBase, size: fs, font: fontBold, color: C.ink });
  let curX = MARGIN_X + 42;
  for (const opt of plan.quality.options) {
    const label = toWinAnsiSafe(opt);
    const needed = 11 + fontRegular.widthOfTextAtSize(label, fs) + 14;
    if (curX + needed > MARGIN_X + CONTENT_W - 6) break;
    drawCheckbox(page, curX, optBase - 0.5, 7.6);
    page.drawText(label, { x: curX + 11, y: optBase, size: fs, font: fontRegular, color: C.ink });
    curX += needed;
  }

  // Linha 2: Fornecedor / Produto
  const detBase = textBase(2);
  const detLabel = toWinAnsiSafe(plan.quality.detailLabel);
  page.drawText(detLabel, { x: MARGIN_X + 8, y: detBase, size: fs, font: fontRegular, color: C.ink });
  const detLineStart = MARGIN_X + 12 + fontRegular.widthOfTextAtSize(detLabel, fs);
  page.drawLine({
    start: { x: detLineStart, y: detBase - 1.5 },
    end: { x: MARGIN_X + CONTENT_W - 8, y: detBase - 1.5 },
    thickness: 0.7,
    color: C.lineStrong,
  });

  // Linha 3: Resolução / Assinatura
  const footBase = textBase(3);
  const rawFooter = plan.quality.footerLabel;
  if (rawFooter.includes("☐")) {
    const segments = rawFooter.split("☐");
    let fx = MARGIN_X + 8;
    for (let s = 0; s < segments.length; s++) {
      const seg = toWinAnsiSafe(segments[s]);
      if (seg) {
        page.drawText(seg, { x: fx, y: footBase, size: fs, font: fontBold, color: C.ink });
        fx += fontBold.widthOfTextAtSize(seg, fs) + 5;
      }
      if (s < segments.length - 1) {
        drawCheckbox(page, fx, footBase - 0.5, 7.6);
        fx += 11;
      }
    }
    if (fx < MARGIN_X + CONTENT_W - 30) {
      page.drawLine({
        start: { x: fx + 2, y: footBase - 1.5 },
        end: { x: MARGIN_X + CONTENT_W - 8, y: footBase - 1.5 },
        thickness: 0.7,
        color: C.lineStrong,
      });
    }
  } else {
    const footLabel = toWinAnsiSafe(rawFooter);
    page.drawText(footLabel, { x: MARGIN_X + 8, y: footBase, size: fs, font: fontBold, color: C.ink });
    const fLineStart = MARGIN_X + 12 + fontBold.widthOfTextAtSize(footLabel, fs);
    page.drawLine({
      start: { x: fLineStart, y: footBase - 1.5 },
      end: { x: MARGIN_X + CONTENT_W - 8, y: footBase - 1.5 },
      thickness: 0.7,
      color: C.lineStrong,
    });
  }
}

function drawPageOnPdf(
  pdf: PDFDocument,
  plan: FolhaPagePlan,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  logoImg: PDFImage | null,
) {
  const page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
  const isCd = plan.side === "back";
  const accent = isCd ? C.cdDeep : C.brand;

  const topEdge = A4_HEIGHT - MARGIN_TOP;

  // Filete fino superior
  page.drawRectangle({
    x: MARGIN_X,
    y: topEdge - 2.5,
    width: CONTENT_W,
    height: 2.5,
    color: accent,
  });

  let cursorY = topEdge - 7;

  if (isCd) {
    // Verso (Centro de Distribuição): cabeçalho limpo de 1 faixa — maximiza espaço para letras maiores!
    const titleH = 22;
    const titleText = fitText(plan.title.toUpperCase(), fontBold, 11.2, CONTENT_W - 12);
    const tw = fontBold.widthOfTextAtSize(titleText, 11.2);
    page.drawText(titleText, {
      x: MARGIN_X + (CONTENT_W - tw) / 2,
      y: cursorY - 14,
      size: 11.2,
      font: fontBold,
      color: C.ink,
    });
    cursorY -= titleH;
  } else {
    // Frente (Escolas ou Padaria): cabeçalho limpo com Brasão + Título oficial (sem caixa lateral de ruído)
    const headerH = 36;
    let textStartX = MARGIN_X;
    if (logoImg) {
      const targetH = 33;
      const scale = targetH / logoImg.height;
      const drawW = Math.min(34, logoImg.width * scale);
      page.drawImage(logoImg, {
        x: MARGIN_X,
        y: cursorY - targetH - 1,
        width: drawW,
        height: targetH,
      });
      textStartX = MARGIN_X + drawW + 10;
    }

    const titleMaxW = MARGIN_X + CONTENT_W - textStartX;
    page.drawText(fitText(OFFICIAL_PREFEITURA, fontBold, 7.6, titleMaxW), {
      x: textStartX,
      y: cursorY - 8.5,
      size: 7.6,
      font: fontBold,
      color: accent,
    });
    page.drawText(fitText(plan.title, fontBold, 13.4, titleMaxW), {
      x: textStartX,
      y: cursorY - 22.5,
      size: 13.4,
      font: fontBold,
      color: C.ink,
    });
    page.drawText(fitText(plan.subtitle, fontRegular, 8.0, titleMaxW), {
      x: textStartX,
      y: cursorY - 33.5,
      size: 8.0,
      font: fontRegular,
      color: C.muted,
    });

    cursorY -= headerH + 6;

    // Faixa de identificação em branco (na Padaria não exibe "Unidade:", apenas Semana e Resp.)
    const fieldsH = 22;
    const fieldsY = cursorY - fieldsH;
    page.drawRectangle({
      x: MARGIN_X,
      y: fieldsY,
      width: CONTENT_W,
      height: fieldsH,
      color: C.panel,
      borderColor: C.lineStrong,
      borderWidth: 0.75,
    });

    const fSize = 9.0;
    const fTextY = fieldsY + 7.2;

    if (plan.hideUnitField) {
      // Padaria: sem "Unidade", apenas Semana e Responsável bem espaçosos
      page.drawText("Semana:", { x: MARGIN_X + 10, y: fTextY, size: fSize, font: fontBold, color: C.ink });
      page.drawText("_____/_____  a  _____/_____", {
        x: MARGIN_X + 54,
        y: fTextY,
        size: fSize,
        font: fontRegular,
        color: C.ink,
      });

      const respX = MARGIN_X + 240;
      page.drawText("Responsável:", { x: respX, y: fTextY, size: fSize, font: fontBold, color: C.ink });
      page.drawLine({
        start: { x: respX + 64, y: fTextY - 1.5 },
        end: { x: MARGIN_X + CONTENT_W - 10, y: fTextY - 1.5 },
        thickness: 0.7,
        color: C.lineStrong,
      });
    } else {
      const uLabel = plan.fixedUnitLabel ? "Unidade:" : "Escola:";
      page.drawText(uLabel, { x: MARGIN_X + 8, y: fTextY, size: fSize, font: fontBold, color: C.ink });
      const uLineX = MARGIN_X + 12 + fontBold.widthOfTextAtSize(uLabel, fSize);
      const semanaX = MARGIN_X + 245;

      if (plan.fixedUnitLabel) {
        page.drawText(fitText(plan.fixedUnitLabel, fontBold, 9.2, semanaX - uLineX - 10), {
          x: uLineX,
          y: fTextY,
          size: 9.2,
          font: fontBold,
          color: accent,
        });
      } else {
        page.drawLine({
          start: { x: uLineX, y: fTextY - 1.5 },
          end: { x: semanaX - 12, y: fTextY - 1.5 },
          thickness: 0.7,
          color: C.lineStrong,
        });
      }

      page.drawText("Semana:", { x: semanaX, y: fTextY, size: fSize, font: fontBold, color: C.ink });
      page.drawText("____/____ a ____/____", {
        x: semanaX + 43,
        y: fTextY,
        size: fSize,
        font: fontRegular,
        color: C.ink,
      });

      const respX = MARGIN_X + 392;
      page.drawText("Resp.:", { x: respX, y: fTextY, size: fSize, font: fontBold, color: C.ink });
      page.drawLine({
        start: { x: respX + 32, y: fTextY - 1.5 },
        end: { x: MARGIN_X + CONTENT_W - 8, y: fTextY - 1.5 },
        thickness: 0.7,
        color: C.lineStrong,
      });
    }

    cursorY = fieldsY - 6;

    // Quadro exclusivo de Programação da Padaria (Lanche, Pão Francês, Pão de Cachorro-Quente)
    if (plan.bakerySchedule?.enabled) {
      cursorY = drawBakeryScheduleBox(page, plan.bakerySchedule, cursorY, fontRegular, fontBold) - 6;
    }
  }

  // Rodapé de Qualidade + paginação discreta
  const hasFooterNum = plan.totalPages > 1;
  const pageFooterH = hasFooterNum ? 11 : 0;
  const qualityH = 74;
  const qualityBottomY = MARGIN_BOTTOM + pageFooterH;
  const tableBottomLimit = qualityBottomY + qualityH + 7;
  const tableTopY = cursorY;
  const availH = tableTopY - tableBottomLimit;

  const colHeaderH = 18;
  const maxRows = Math.max(plan.leftRows.length, plan.rightRows.length, 1);
  const rawRowH = (availH - colHeaderH) / maxRows;
  // Linhas confortáveis para escrita manual (entre 13.8pt e 18.8pt).
  // v0.6.17 — o piso era 13.8pt e, a partir de ~45 linhas por coluna, a
  // tabela crescia além do limite e cobria o rodapé de qualidade. Agora a
  // linha encolhe até 10.2pt (com fonte menor, ver drawColumnTable) para a
  // folha SEMPRE caber inteira antes de recomendar desmarcar itens.
  const rowH = Math.max(10.2, Math.min(18.8, rawRowH));

  if (plan.leftRows.length === 0 && plan.rightRows.length === 0) {
    page.drawRectangle({
      x: MARGIN_X,
      y: tableTopY - 48,
      width: CONTENT_W,
      height: 48,
      color: C.panel,
      borderColor: C.line,
      borderWidth: 0.7,
    });
    const emptyMsg = "Nenhum item selecionado para esta página.";
    const ew = fontRegular.widthOfTextAtSize(emptyMsg, 9.2);
    page.drawText(emptyMsg, {
      x: MARGIN_X + (CONTENT_W - ew) / 2,
      y: tableTopY - 27,
      size: 9.2,
      font: fontRegular,
      color: C.muted,
    });
  } else {
    drawColumnTable(
      page,
      MARGIN_X,
      tableTopY,
      HALF_W,
      plan.leftRows,
      rowH,
      colHeaderH,
      isCd,
      fontRegular,
      fontBold,
    );
    if (plan.rightRows.length > 0) {
      drawColumnTable(
        page,
        MARGIN_X + HALF_W + COL_GAP,
        tableTopY,
        HALF_W,
        plan.rightRows,
        rowH,
        colHeaderH,
        isCd,
        fontRegular,
        fontBold,
      );
    }
  }

  drawQualityFooter(page, plan, qualityBottomY, qualityH, fontRegular, fontBold);

  // Rodapé minimalista apenas com paginação quando há frente e verso (sem texto técnico)
  if (hasFooterNum) {
    const pgText = toWinAnsiSafe(`Página ${plan.pageIndex} de ${plan.totalPages}`);
    const pw = fontRegular.widthOfTextAtSize(pgText, 7.2);
    page.drawText(pgText, {
      x: MARGIN_X + CONTENT_W - pw,
      y: MARGIN_BOTTOM + 1,
      size: 7.2,
      font: fontRegular,
      color: C.muted,
    });
  }
}

export async function buildFolhaPedidoPdf(
  pages: FolhaPagePlan[],
  title: string,
  logoPngBytes?: Uint8Array | null,
): Promise<GeneratedPdfResult> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(toWinAnsiSafe(title));
  pdf.setAuthor("Prefeitura Municipal de Lucas do Rio Verde - Coordenação de Alimentação Escolar");
  pdf.setCreator("LRV Alimenta");

  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  let logoImg: PDFImage | null = null;
  if (logoPngBytes && logoPngBytes.length > 0) {
    try {
      logoImg = await pdf.embedPng(logoPngBytes);
    } catch {
      logoImg = null;
    }
  }

  for (const plan of pages) {
    drawPageOnPdf(pdf, plan, fontRegular, fontBold, logoImg);
  }

  const bytes = await pdf.save();
  return {
    bytes,
    pageCount: pdf.getPageCount(),
    sizeBytes: bytes.byteLength,
  };
}
