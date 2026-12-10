import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_INFORMATIVO_OPTIONS,
  buildInformativoEmailHtml,
  buildInformativoPdfFilename,
  buildInformativoSubject,
  buildTuesdayCronExpression,
  formatDeliveryDateLabelUTC,
  formatMonthLabelUTC,
  groupInformativoItems,
  parseEmailList,
  sanitizeInformativoConfig,
  selectTargetWeekForTuesdayCron,
  summarizeInformativo,
} from "./informativo";
import { buildInformativoPdf, toWinAnsiSafe } from "./informativo-pdf";
import { PREVIEW_SCENARIOS } from "./informativo-samples";

test("groupInformativoItems places ESTOQUE CENTRAL last and sorts suppliers and products alphabetically", () => {
  const groups = groupInformativoItems([
    { productName: "Feijão carioca", quantity: 5, unit: "pct", approvedBrand: "Camil", supplierName: "ESTOQUE CENTRAL", isStockable: true },
    { productName: "Arroz tipo 1", quantity: 10, unit: "pct", approvedBrand: "Tio João", supplierName: "ESTOQUE CENTRAL", isStockable: true },
    { productName: "Tomate italiano", quantity: 8, unit: "kg", approvedBrand: null, supplierName: "ZETA FRUTAS" },
    { productName: "Banana nanica", quantity: 12, unit: "kg", approvedBrand: "AF", supplierName: "COOPERLAF" },
    { productName: "Abóbora cabotiá", quantity: 4, unit: "kg", approvedBrand: "AF", supplierName: "COOPERLAF" },
    { productName: "Item zerado", quantity: 0, unit: "kg", approvedBrand: null, supplierName: "COOPERLAF" },
  ]);

  assert.equal(groups.length, 3);
  assert.equal(groups[0].supplierName, "COOPERLAF");
  assert.deepEqual(groups[0].items.map((i) => i.productName), ["Abóbora cabotiá", "Banana nanica"]);
  assert.equal(groups[1].supplierName, "ZETA FRUTAS");
  assert.equal(groups[2].isEstoqueCentral, true);
  assert.deepEqual(groups[2].items.map((i) => i.productName), ["Arroz tipo 1", "Feijão carioca"]);
});

test("parseEmailList normalizes semicolons, trims spaces, deduplicates and filters invalid entries", () => {
  assert.deepEqual(
    parseEmailList(" Escola@LRV.mt.gov.br ; cozinha@gmail.com; escola@lrv.mt.gov.br , invalido "),
    ["escola@lrv.mt.gov.br", "cozinha@gmail.com"],
  );
  assert.deepEqual(parseEmailList(""), []);
  assert.deepEqual(parseEmailList(null), []);
});

test("subject, pdf filename and Tuesday Cuiaba UTC-4 cron expression use Alimentação Escolar terminology", () => {
  const doc = PREVIEW_SCENARIOS[0].doc;
  assert.equal(
    buildInformativoSubject(doc),
    "*NÃO RESPONDA* · Guia de Alimentação Escolar — Semana 26/10 — Creche GIRASSOL",
  );
  assert.equal(buildInformativoPdfFilename(doc), "Guia-Alimentacao-Escolar-26-10-Creche-GIRASSOL.pdf");
  assert.equal(buildTuesdayCronExpression(14).cron, "0 18 * * 2");
  assert.equal(buildTuesdayCronExpression(15).cron, "0 19 * * 2");
  assert.equal(buildTuesdayCronExpression(16).cron, "0 20 * * 2");
});

test("selectTargetWeekForTuesdayCron picks next week ENVIADA in Cuiaba timezone", () => {
  // Terça 20/10/2026 às 14:00 Cuiabá = 18:00 UTC
  const tuesdayNow = new Date("2026-10-20T18:00:00.000Z");
  const weeks = [
    { id: "w-current", status: "ENVIADA", startDate: new Date("2026-10-19T00:00:00.000Z"), deliveryDate: new Date("2026-10-19T00:00:00.000Z") },
    { id: "w-next-open", status: "FECHADA", startDate: new Date("2026-10-26T00:00:00.000Z"), deliveryDate: new Date("2026-10-26T00:00:00.000Z") },
    { id: "w-next-sent", status: "ENVIADA", startDate: new Date("2026-10-26T00:00:00.000Z"), deliveryDate: new Date("2026-10-27T00:00:00.000Z") },
    { id: "w-far", status: "ENVIADA", startDate: new Date("2026-11-02T00:00:00.000Z"), deliveryDate: new Date("2026-11-02T00:00:00.000Z") },
  ];
  const chosen = selectTargetWeekForTuesdayCron(weeks, tuesdayNow);
  assert.equal(chosen?.id, "w-next-sent");
  assert.equal(formatMonthLabelUTC(new Date("2026-10-26T00:00:00.000Z")), "Outubro/2026");
  assert.equal(formatDeliveryDateLabelUTC(new Date("2026-10-26T00:00:00.000Z")), "26/10/2026 (segunda-feira)");
});

test("sanitizeInformativoConfig clamps fields and validates replyTo email", () => {
  const cfg = sanitizeInformativoConfig({
    showCheckColumn: false,
    tuesdayHourCuiaba: 15,
    replyTo: "Coord@LRV.mt.gov.br; invalido",
    autoEnabled: false,
  });
  assert.equal(cfg.showCheckColumn, false);
  assert.equal(cfg.showObsColumn, true);
  assert.equal(cfg.tuesdayHourCuiaba, 15);
  assert.equal(cfg.replyTo, "coord@lrv.mt.gov.br");
  assert.equal(cfg.autoEnabled, false);
});

test("buildInformativoEmailHtml escapes special characters, respects options, and avoids broken empty logo", () => {
  const doc = {
    ...PREVIEW_SCENARIOS[0].doc,
    schoolName: 'Escola <Teste> & "Cozinha"',
  };
  const htmlWithTable = buildInformativoEmailHtml(doc, { ...DEFAULT_INFORMATIVO_OPTIONS, showTableInEmail: true });
  assert.ok(htmlWithTable.includes("Escola &lt;Teste&gt; &amp; &quot;Cozinha&quot;"));
  assert.ok(htmlWithTable.includes("Guia de Conferência de Alimentação Escolar"));
  assert.ok(htmlWithTable.includes("Coordenação de Alimentação Escolar"));
  assert.ok(!htmlWithTable.includes("Merenda"));
  assert.ok(htmlWithTable.includes("ESTOQUE CENTRAL (CD)"));
  assert.ok(htmlWithTable.includes("COOPERLAF"));

  const htmlCompact = buildInformativoEmailHtml(doc, { ...DEFAULT_INFORMATIVO_OPTIONS, showTableInEmail: false }, "");
  assert.ok(!htmlCompact.includes("Resumo dos itens previstos para entrega"));
  assert.ok(!htmlCompact.includes("<img "));
});

test("buildInformativoPdf generates valid single-page and multi-page A4 PDFs with embedded logo", async () => {
  const logoPath = path.resolve(process.cwd(), "public", "brasao-lrv.png");
  const logoBytes = fs.existsSync(logoPath) ? new Uint8Array(fs.readFileSync(logoPath)) : null;

  const smallDoc = PREVIEW_SCENARIOS[0].doc;
  const smallPdf = await buildInformativoPdf(smallDoc, DEFAULT_INFORMATIVO_OPTIONS, logoBytes);
  assert.equal(Buffer.from(smallPdf.bytes.slice(0, 5)).toString("ascii"), "%PDF-");
  assert.equal(smallPdf.pageCount, 1);
  assert.ok(smallPdf.sizeBytes > 1000);

  const bigDoc = PREVIEW_SCENARIOS[1].doc;
  const bigPdf = await buildInformativoPdf(bigDoc, DEFAULT_INFORMATIVO_OPTIONS, logoBytes);
  assert.equal(Buffer.from(bigPdf.bytes.slice(0, 5)).toString("ascii"), "%PDF-");
  assert.ok(bigPdf.pageCount >= 2, `Expected >=2 pages for 32-item school, got ${bigPdf.pageCount}`);
  assert.equal(summarizeInformativo(bigDoc).totalItems, 32);

  assert.equal(toWinAnsiSafe("Creche IRMÃ DULCE — 26/10 📦"), "Creche IRMÃ DULCE — 26/10");
});
