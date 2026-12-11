import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  balanceGroupsIntoTwoColumns,
  buildDefaultTemplatesFromCatalog,
  buildFolhaPages,
  buildFolhaPdfFilename,
  formatProductSheetLabel,
  sanitizeFolhaStoreConfig,
  sortCatalogLikeLaunchGrid,
  type FolhaCatalogProduct,
} from "./folha-pedido";
import { buildFolhaPedidoPdf } from "./folha-pedido-pdf";

const SAMPLE_CATALOG: FolhaCatalogProduct[] = [
  { id: "p-abobora", name: "Abóbora Cabotiá", unit: "kg", category: "Hortaliças e Legumes", isStockable: false, adminOrder: 1, balance: 120, hasBalance: true },
  { id: "p-tomate", name: "Tomate", unit: "kg", category: "Hortaliças e Legumes", isStockable: false, adminOrder: 2, balance: 0, hasBalance: false },
  { id: "p-banana", name: "Banana nanica", unit: "kg", category: "Frutas e Polpas", isStockable: false, adminOrder: 1, balance: 200, hasBalance: true },
  { id: "p-patinho", name: "Carne bovina de 1ª (patinho)", unit: "kg", category: "Produtos Cárneos", isStockable: false, adminOrder: 1, balance: 80, hasBalance: true },
  { id: "p-salsicha", name: "Salsicha", unit: "kg", category: "Produtos Cárneos", isStockable: false, adminOrder: 2, balance: 50, hasBalance: true },
  { id: "p-ovino", name: "Carne de Ovino", unit: "kg", category: "Produtos Cárneos", isStockable: false, adminOrder: 3, balance: 40, hasBalance: true },
  { id: "p-coxa-osso", name: "Coxa e sobrecoxa", unit: "kg", category: "Produtos Cárneos", isStockable: false, adminOrder: 4, balance: 60, hasBalance: true },
  { id: "p-coxa-sosso", name: "Coxa e sobrecoxa S/ osso", unit: "pct", category: "Produtos Cárneos", isStockable: false, adminOrder: 5, balance: 70, hasBalance: true },
  { id: "p-manteiga", name: "Manteiga (500g)", unit: "un", category: "Doces e Manteiga", isStockable: false, adminOrder: 1, balance: 30, hasBalance: true },
  { id: "p-gas", name: "Cargas de P45", unit: "un", category: "Gás", isStockable: false, adminOrder: 1, balance: 10, hasBalance: true },
  { id: "p-acucar", name: "Açúcar", unit: "pct", category: "Estocáveis", isStockable: true, adminOrder: 1, balance: 100, hasBalance: true },
  { id: "p-arroz", name: "Arroz Branco", unit: "pct", category: "Estocáveis", isStockable: true, adminOrder: 2, balance: 250, hasBalance: true },
  { id: "p-formula", name: "Fórmula infantil APLV", unit: "un", category: "Estocáveis", isStockable: true, adminOrder: 3, balance: 15, hasBalance: true },
  { id: "p-maisena", name: "Biscoito maisena (345g)", unit: "pct", category: "Estocáveis", isStockable: true, adminOrder: 4, balance: 0, hasBalance: false },
  { id: "p-farinha", name: "Farinha Pura (25kg)", unit: "saco", category: "Exclusivo Padaria", isStockable: true, adminOrder: 1, balance: 40, hasBalance: true },
];

describe("Folhas de Pedido — motor puro e geração de PDF", () => {
  it("formata rótulo de produto sem duplicar unidade quando a embalagem já está no nome", () => {
    assert.equal(formatProductSheetLabel("Abóbora Cabotiá", "kg"), "Abóbora Cabotiá (kg)");
    assert.equal(formatProductSheetLabel("Manteiga (500g)", "un"), "Manteiga (500g)");
    assert.equal(formatProductSheetLabel("Fubá  (kg)", "kg"), "Fubá (kg)");
    assert.equal(formatProductSheetLabel("Extrato de tomate 1,7kg", "un"), "Extrato de tomate 1,7kg");
    assert.equal(formatProductSheetLabel("Abacaxi", "un"), "Abacaxi (unid.)");
  });

  it("ordena o catálogo exatamente na sequência da Grade de Lançamento (catOrder -> adminOrder -> nome)", () => {
    const order = ["Frutas e Polpas", "Hortaliças e Legumes", "Estocáveis"];
    const sorted = sortCatalogLikeLaunchGrid(SAMPLE_CATALOG, order);
    assert.equal(sorted[0].category, "Frutas e Polpas");
    assert.equal(sorted[1].category, "Hortaliças e Legumes");
    assert.equal(sorted[1].id, "p-abobora");
    assert.equal(sorted[2].id, "p-tomate");
  });

  it("monta os 4 modelos oficiais respeitando as diferenças de Creche, Darcy/Aquarela, Regular e Padaria", () => {
    const templates = buildDefaultTemplatesFromCatalog(SAMPLE_CATALOG);
    assert.equal(templates.length, 4);

    const creche = templates.find((t) => t.id === "creche")!;
    const darcy = templates.find((t) => t.id === "darcy-aquarela")!;
    const regular = templates.find((t) => t.id === "infantil-regular-integral")!;
    const padaria = templates.find((t) => t.id === "padaria")!;

    // Creche: tem fórmula, patinho e coxa s/ osso; NÃO tem açúcar, salsicha, coxa com osso, gás nem farinha de padaria
    assert.ok(creche.productIds.includes("p-formula"));
    assert.ok(creche.productIds.includes("p-patinho"));
    assert.ok(creche.productIds.includes("p-coxa-sosso"));
    assert.ok(!creche.productIds.includes("p-acucar"));
    assert.ok(!creche.productIds.includes("p-salsicha"));
    assert.ok(!creche.productIds.includes("p-coxa-osso"));
    assert.ok(!creche.productIds.includes("p-gas"));
    assert.ok(!creche.productIds.includes("p-farinha"));

    // Darcy/Aquarela: híbrido — tem fórmula + patinho + açúcar + salsicha, mas não ovino nem maisena
    assert.ok(darcy.productIds.includes("p-formula"));
    assert.ok(darcy.productIds.includes("p-patinho"));
    assert.ok(darcy.productIds.includes("p-acucar"));
    assert.ok(darcy.productIds.includes("p-salsicha"));
    assert.ok(!darcy.productIds.includes("p-ovino"));
    assert.ok(!darcy.productIds.includes("p-maisena"));

    // Infantil/Regular/Integral: NÃO tem fórmula nem patinho; TEM ovino, maisena e açúcar
    assert.ok(!regular.productIds.includes("p-formula"));
    assert.ok(!regular.productIds.includes("p-patinho"));
    assert.ok(regular.productIds.includes("p-ovino"));
    assert.ok(regular.productIds.includes("p-maisena"));
    assert.ok(regular.productIds.includes("p-acucar"));

    // Padaria: folha única sem campo Unidade, com quadro de Lanche/Pães habilitado, Farinha Pura e Açúcar
    assert.equal(padaria.layoutMode, "pagina_unica");
    assert.equal(padaria.fixedUnitLabel, null);
    assert.equal(padaria.hideUnitField, true);
    assert.equal(padaria.bakerySchedule?.enabled, true);
    assert.ok(padaria.productIds.includes("p-farinha"));
    assert.ok(padaria.productIds.includes("p-acucar"));
    assert.ok(!padaria.productIds.includes("p-formula"));
    assert.ok(!padaria.productIds.includes("p-gas"));
  });

  it("divide colunas sem deixar cabeçalho de categoria órfão e cria continuação limpa", () => {
    const groups = [
      {
        label: "Estocáveis",
        items: Array.from({ length: 14 }, (_, i) => ({
          id: `e-${i}`,
          label: `Item ${i + 1} (kg)`,
          category: "Estocáveis",
          hasBalance: true,
        })),
      },
    ];
    const { leftRows, rightRows } = balanceGroupsIntoTwoColumns(groups);
    assert.notEqual(leftRows[leftRows.length - 1]?.type, "category");
    assert.equal(rightRows[0]?.type, "category");
    if (rightRows[0]?.type === "category") {
      assert.equal(rightRows[0].continuation, true);
    }
  });

  it("respeita o filtro opcional hideZeroBalance e separa Frente (Fornecedores) e Verso (CD)", () => {
    const templates = buildDefaultTemplatesFromCatalog(SAMPLE_CATALOG);
    const regular = templates.find((t) => t.id === "infantil-regular-integral")!;

    const withZero = buildFolhaPages(regular, SAMPLE_CATALOG, { hideZeroBalance: false });
    const withoutZero = buildFolhaPages(regular, SAMPLE_CATALOG, { hideZeroBalance: true });

    assert.equal(withZero.length, 2);
    assert.equal(withZero[0].side, "front");
    assert.equal(withZero[1].side, "back");
    assert.equal(withoutZero[0].itemCount, withZero[0].itemCount - 1);
    assert.equal(withoutZero[1].itemCount, withZero[1].itemCount - 1);
  });

  it("higieniza nomes de arquivo PDF, programação da padaria e configuração recebida pela API", () => {
    assert.equal(
      buildFolhaPdfFilename("CEIs Darcy Ribeiro e Aquarela"),
      "Folha-Pedido-Alimentacao-Escolar-CEIs-Darcy-Ribeiro-e-Aquarela.pdf",
    );
    const sanitized = sanitizeFolhaStoreConfig(
      {
        templates: [
          {
            id: "bad/../../id",
            name: "Teste\nSeguro",
            hideUnitField: true,
            bakerySchedule: {
              enabled: true,
              lanche: "Cachorro-quente\ncom bolo",
              paoFrances: "1.800 unid.",
              paoCachorroQuente: "1.200 unid.",
            },
            productIds: ["p-arroz", "id-inexistente"],
          },
        ],
      },
      SAMPLE_CATALOG,
    );
    assert.equal(sanitized.templates.length, 1);
    assert.equal(sanitized.templates[0].id, "badid");
    assert.equal(sanitized.templates[0].hideUnitField, true);
    assert.equal(sanitized.templates[0].bakerySchedule?.lanche, "Cachorro-quente com bolo");
    assert.deepEqual(sanitized.templates[0].productIds, ["p-arroz"]);
  });

  it("gera PDF A4 vetorial válido para modelo escolar frente/verso e Padaria com programação preenchida", async () => {
    const templates = buildDefaultTemplatesFromCatalog(SAMPLE_CATALOG);
    const creche = templates.find((t) => t.id === "creche")!;
    const crechePages = buildFolhaPages(creche, SAMPLE_CATALOG);
    const crechePdf = await buildFolhaPedidoPdf(crechePages, "Folha de Pedido — Alimentação Escolar — Creche");

    assert.equal(crechePdf.pageCount, 2);
    assert.ok(crechePdf.sizeBytes > 1500);
    assert.equal(new TextDecoder().decode(crechePdf.bytes.slice(0, 5)), "%PDF-");

    const padaria = {
      ...templates.find((t) => t.id === "padaria")!,
      bakerySchedule: {
        enabled: true,
        lanche: "Cachorro-quente e bolo de cenoura",
        paoFrances: "1.800 unid.",
        paoCachorroQuente: "1.200 unid.",
      },
    };
    const padariaPages = buildFolhaPages(padaria, SAMPLE_CATALOG);
    assert.equal(padariaPages.length, 1);
    assert.equal(padariaPages[0].hideUnitField, true);
    assert.equal(padariaPages[0].bakerySchedule?.paoFrances, "1.800 unid.");

    const padariaPdf = await buildFolhaPedidoPdf(padariaPages, "Pedido da Padaria Municipal");
    assert.equal(padariaPdf.pageCount, 1);
    assert.ok(padariaPdf.sizeBytes > 1500);
    assert.equal(new TextDecoder().decode(padariaPdf.bytes.slice(0, 5)), "%PDF-");
  });
});
