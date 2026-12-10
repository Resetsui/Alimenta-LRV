// LRV Alimenta — Dados realistas para a Prévia Interativa do Informativo Semanal
// Baseados nas escolas, produtos e fornecedores reais de Lucas do Rio Verde - MT.

import type { InformativoDocument } from "./informativo";

export interface PreviewScenario {
  id: string;
  label: string;
  caption: string;
  doc: InformativoDocument;
}

export const PREVIEW_SCENARIOS: PreviewScenario[] = [
  {
    id: "creche-padrao",
    label: "Creche GIRASSOL",
    caption: "1 folha · 13 itens · 3 fornecedores + CD",
    doc: {
      schoolId: "sc-girassol",
      schoolName: "Creche GIRASSOL",
      schoolPhase: "CRECHE",
      weekLabel: "Semana 26/10",
      monthLabel: "Outubro/2026",
      deliveryDateLabel: "26/10/2026 (segunda-feira)",
      generatedAtLabel: "Terça-feira, 20/10/2026 às 14:02",
      emailTo: "creche.girassol@educacao.lrv.mt.gov.br",
      emailCc: "cozinha.girassol@educacao.lrv.mt.gov.br, maria.cozinha@gmail.com",
      items: [
        { productName: "Banana nanica in natura", quantity: 18, unit: "kg", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Alface crespa fresca", quantity: 8, unit: "maço", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Abóbora cabotiá", quantity: 6.5, unit: "kg", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Maçã gala nacional", quantity: 14, unit: "kg", approvedBrand: "Seleção especial", supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Tomate italiano", quantity: 10, unit: "kg", approvedBrand: null, supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Cenoura sem rama", quantity: 7, unit: "kg", approvedBrand: null, supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Peito de frango sem osso congelado", quantity: 16, unit: "kg", approvedBrand: "Sadia / Seara / BRF", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Carne bovina moída de 2ª (patinho)", quantity: 12, unit: "kg", approvedBrand: "Friboi / Minerva", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Iogurte natural integral (850g)", quantity: 10, unit: "un", approvedBrand: "Itambé / Piracanjuba", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Arroz agulhinha tipo 1 (5kg)", quantity: 6, unit: "pct", approvedBrand: "Tio João / Camil", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Feijão carioca tipo 1 (1kg)", quantity: 12, unit: "pct", approvedBrand: "Kicaldo / Camil", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Óleo de soja refinado (900ml)", quantity: 8, unit: "un", approvedBrand: "Liza / Soya", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Macarrão espaguete com ovos (500g)", quantity: 10, unit: "pct", approvedBrand: "Renata / Adria", supplierName: "ESTOQUE CENTRAL", isStockable: true },
      ],
    },
  },
  {
    id: "integral-grande",
    label: "Fund. Integral CORA CORALINA",
    caption: "2 folhas · 32 itens · testa quebra de página",
    doc: {
      schoolId: "sc-cora",
      schoolName: "Fund. Integral CORA CORALINA",
      schoolPhase: "INTEGRAL",
      weekLabel: "Semana 26/10",
      monthLabel: "Outubro/2026",
      deliveryDateLabel: "26/10/2026 (segunda-feira)",
      generatedAtLabel: "Terça-feira, 20/10/2026 às 14:02",
      emailTo: "emef.coracoralina@educacao.lrv.mt.gov.br",
      emailCc: "cozinha.cora@educacao.lrv.mt.gov.br, silvana.cozinha@gmail.com",
      items: [
        { productName: "Abóbora cabotiá", quantity: 18, unit: "kg", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Alface americana", quantity: 22, unit: "maço", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Banana nanica in natura", quantity: 55, unit: "kg", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Cheiro-verde (salsa e cebolinha)", quantity: 16, unit: "maço", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Couve manteiga fresca", quantity: 14, unit: "maço", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Mandioca descascada congelada", quantity: 24, unit: "kg", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Melancia redonda graúda", quantity: 60, unit: "kg", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Batata inglesa lavada", quantity: 35, unit: "kg", approvedBrand: null, supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Beterraba fresca", quantity: 14, unit: "kg", approvedBrand: null, supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Cebola cabeça nacional", quantity: 18, unit: "kg", approvedBrand: null, supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Cenoura sem rama", quantity: 22, unit: "kg", approvedBrand: null, supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Laranja pera", quantity: 45, unit: "kg", approvedBrand: null, supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Maçã gala nacional", quantity: 42, unit: "kg", approvedBrand: "Seleção especial", supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Mamão formosa", quantity: 28, unit: "kg", approvedBrand: null, supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Tomate italiano", quantity: 26, unit: "kg", approvedBrand: null, supplierName: "FRUTAS TAKAHASHI LTDA" },
        { productName: "Biscoito caseiro de polvilho", quantity: 20, unit: "kg", approvedBrand: "Produção local", supplierName: "M.A.E ALIMENTOS" },
        { productName: "Pão francês 50g", quantity: 48, unit: "kg", approvedBrand: "Fresco do dia", supplierName: "M.A.E ALIMENTOS" },
        { productName: "Pão de forma integral sem lactose", quantity: 6, unit: "pct", approvedBrand: "Pullman / Wickbold", supplierName: "M.A.E ALIMENTOS" },
        { productName: "Carne bovina em cubos (acém)", quantity: 42, unit: "kg", approvedBrand: "Friboi / Minerva", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Carne bovina moída de 2ª (patinho)", quantity: 38, unit: "kg", approvedBrand: "Friboi / Minerva", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Filé de tilápia congelado sem espinha", quantity: 30, unit: "kg", approvedBrand: "Copacol / C.Vale", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Iogurte natural integral (850g)", quantity: 32, unit: "un", approvedBrand: "Itambé / Piracanjuba", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Peito de frango sem osso congelado", quantity: 46, unit: "kg", approvedBrand: "Sadia / Seara / BRF", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Queijo muçarela fatiado", quantity: 14.5, unit: "kg", approvedBrand: "Tirol / Italac", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Açúcar cristal branco (2kg)", quantity: 10, unit: "pct", approvedBrand: "União / Alto Alegre", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Arroz agulhinha tipo 1 (5kg)", quantity: 22, unit: "pct", approvedBrand: "Tio João / Camil", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Aveia em flocos finos (200g)", quantity: 16, unit: "pct", approvedBrand: "Quaker / Nestlé", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Extrato de tomate concentrado (850g)", quantity: 12, unit: "un", approvedBrand: "Elefante / Fugini", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Feijão carioca tipo 1 (1kg)", quantity: 34, unit: "pct", approvedBrand: "Kicaldo / Camil", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Leite em pó integral (400g)", quantity: 24, unit: "pct", approvedBrand: "Ninho / Itambé", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Macarrão parafuso com ovos (500g)", quantity: 28, unit: "pct", approvedBrand: "Renata / Adria", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Óleo de soja refinado (900ml)", quantity: 18, unit: "un", approvedBrand: "Liza / Soya", supplierName: "ESTOQUE CENTRAL", isStockable: true },
      ],
    },
  },
  {
    id: "interior-sem-email",
    label: "Interior SÃO CRISTÓVÃO",
    caption: "Sem e-mail principal · testa alerta",
    doc: {
      schoolId: "sc-saocristovao",
      schoolName: "Interior SÃO CRISTÓVÃO",
      schoolPhase: "INTERIOR",
      weekLabel: "Semana 26/10",
      monthLabel: "Outubro/2026",
      deliveryDateLabel: "26/10/2026 (segunda-feira)",
      generatedAtLabel: "Terça-feira, 20/10/2026 às 14:02",
      emailTo: "",
      emailCc: "cozinha.saocristovao@gmail.com",
      items: [
        { productName: "Banana nanica in natura", quantity: 10, unit: "kg", approvedBrand: "Agricultura Familiar", supplierName: "COOPERLAF" },
        { productName: "Peito de frango sem osso congelado", quantity: 8, unit: "kg", approvedBrand: "Sadia / Seara", supplierName: "PRIMAVERA ALIMENTOS" },
        { productName: "Arroz agulhinha tipo 1 (5kg)", quantity: 4, unit: "pct", approvedBrand: "Tio João / Camil", supplierName: "ESTOQUE CENTRAL", isStockable: true },
        { productName: "Feijão carioca tipo 1 (1kg)", quantity: 6, unit: "pct", approvedBrand: "Kicaldo / Camil", supplierName: "ESTOQUE CENTRAL", isStockable: true },
      ],
    },
  },
];

export type DispatchStatus = "pronta" | "sem_email" | "enviada";

export interface DispatchRow {
  schoolId: string;
  schoolName: string;
  phase: string;
  emailTo: string;
  emailCc: string;
  itemsCount: number;
  suppliersCount: number;
  hasCd: boolean;
  status: DispatchStatus;
  sentAt: string | null;
}

export const INITIAL_DISPATCH_ROWS: DispatchRow[] = [
  { schoolId: "apae", schoolName: "APAE", phase: "REGULAR", emailTo: "apae.lrv@educacao.lrv.mt.gov.br", emailCc: "cozinha.apae@gmail.com", itemsCount: 11, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "anjo-guarda", schoolName: "Creche ANJO DA GUARDA", phase: "CRECHE", emailTo: "creche.anjodaguarda@educacao.lrv.mt.gov.br", emailCc: "cozinha.anjodaguarda@gmail.com", itemsCount: 15, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "sc-girassol", schoolName: "Creche GIRASSOL", phase: "CRECHE", emailTo: "creche.girassol@educacao.lrv.mt.gov.br", emailCc: "cozinha.girassol@educacao.lrv.mt.gov.br, maria.cozinha@gmail.com", itemsCount: 13, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "irma-dulce", schoolName: "Creche IRMÃ DULCE", phase: "CRECHE", emailTo: "creche.irmadulce@educacao.lrv.mt.gov.br", emailCc: "cozinha.irmadulce@gmail.com", itemsCount: 14, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "irmas-carmelitas", schoolName: "Creche IRMÃS CARMELITAS", phase: "CRECHE", emailTo: "creche.carmelitas@educacao.lrv.mt.gov.br", emailCc: "", itemsCount: 12, suppliersCount: 2, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "menino-jesus", schoolName: "Creche MENINO JESUS", phase: "CRECHE", emailTo: "creche.meninojesus@educacao.lrv.mt.gov.br", emailCc: "cozinha.meninojesus@gmail.com", itemsCount: 16, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "aquarela", schoolName: "Cei AQUARELA", phase: "INFANTIL", emailTo: "cei.aquarela@educacao.lrv.mt.gov.br", emailCc: "cozinha.aquarela@gmail.com", itemsCount: 17, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "darcy", schoolName: "Cei DARCY RIBEIRO", phase: "INFANTIL", emailTo: "cei.darcy@educacao.lrv.mt.gov.br", emailCc: "cozinha.darcy@gmail.com", itemsCount: 15, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "anjo-gabriel", schoolName: "Pré Escola ANJO GABRIEL", phase: "INFANTIL", emailTo: "pre.anjogabriel@educacao.lrv.mt.gov.br", emailCc: "cozinha.anjogabriel@gmail.com", itemsCount: 14, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "balao-magico", schoolName: "Pré Escola BALÃO MÁGICO", phase: "INFANTIL", emailTo: "pre.balaomagico@educacao.lrv.mt.gov.br", emailCc: "cozinha.balao@gmail.com", itemsCount: 13, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "paulo-freire", schoolName: "Pré Escola PAULO FREIRE", phase: "INFANTIL", emailTo: "", emailCc: "cozinha.paulofreire@gmail.com", itemsCount: 12, suppliersCount: 2, hasCd: true, status: "sem_email", sentAt: null },
  { schoolId: "pequeno-principe", schoolName: "Pré Escola PEQUENO PRÍNCIPE", phase: "INFANTIL", emailTo: "pre.pequenoprincipe@educacao.lrv.mt.gov.br", emailCc: "cozinha.pequenoprincipe@gmail.com", itemsCount: 16, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "eca", schoolName: "Fund. Regular EÇA DE QUEIRÓS", phase: "REGULAR", emailTo: "emef.ecadequeiros@educacao.lrv.mt.gov.br", emailCc: "cozinha.eca@gmail.com", itemsCount: 22, suppliersCount: 4, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "ceconello", schoolName: "Fund. Regular LUIZ CARLOS CECONELLO", phase: "REGULAR", emailTo: "emef.ceconello@educacao.lrv.mt.gov.br", emailCc: "cozinha.ceconello@gmail.com", itemsCount: 20, suppliersCount: 4, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "marcelino", schoolName: "Fund. Regular MARCELINO ESPINDOLA DUTRA", phase: "REGULAR", emailTo: "emef.marcelino@educacao.lrv.mt.gov.br", emailCc: "cozinha.marcelino@gmail.com", itemsCount: 19, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "menino-deus", schoolName: "Fund. Regular MENINO DEUS", phase: "REGULAR", emailTo: "emef.meninodeus@educacao.lrv.mt.gov.br", emailCc: "cozinha.meninodeus@gmail.com", itemsCount: 21, suppliersCount: 4, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "olavo-bilac", schoolName: "Fund. Regular OLAVO BILAC", phase: "REGULAR", emailTo: "emef.olavobilac@educacao.lrv.mt.gov.br", emailCc: "cozinha.olavo@gmail.com", itemsCount: 24, suppliersCount: 4, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "vinicius", schoolName: "Fund. Regular VINÍCIUS DE MORAES", phase: "REGULAR", emailTo: "emef.vinicius@educacao.lrv.mt.gov.br", emailCc: "cozinha.vinicius@gmail.com", itemsCount: 18, suppliersCount: 3, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "caminho", schoolName: "Fund. Integral CAMINHO PARA O FUTURO", phase: "INTEGRAL", emailTo: "emef.caminhofuturo@educacao.lrv.mt.gov.br", emailCc: "cozinha.caminho@gmail.com", itemsCount: 28, suppliersCount: 4, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "cecilia", schoolName: "Fund. Integral CECÍLIA MEIRELES", phase: "INTEGRAL", emailTo: "emef.cecilia@educacao.lrv.mt.gov.br", emailCc: "cozinha.cecilia@gmail.com", itemsCount: 27, suppliersCount: 4, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "sc-cora", schoolName: "Fund. Integral CORA CORALINA", phase: "INTEGRAL", emailTo: "emef.coracoralina@educacao.lrv.mt.gov.br", emailCc: "cozinha.cora@educacao.lrv.mt.gov.br, silvana.cozinha@gmail.com", itemsCount: 32, suppliersCount: 4, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "erico", schoolName: "Fund. Integral ÉRICO VERÍSSIMO", phase: "INTEGRAL", emailTo: "emef.erico@educacao.lrv.mt.gov.br", emailCc: "cozinha.erico@gmail.com", itemsCount: 29, suppliersCount: 4, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "joice", schoolName: "Fund. Integral JOICE MUNHAK", phase: "INTEGRAL", emailTo: "emef.joice@educacao.lrv.mt.gov.br", emailCc: "cozinha.joice@gmail.com", itemsCount: 26, suppliersCount: 4, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "fredolino", schoolName: "Interior FREDOLINO VIEIRA BARROS", phase: "INTERIOR", emailTo: "interior.fredolino@educacao.lrv.mt.gov.br", emailCc: "cozinha.fredolino@gmail.com", itemsCount: 10, suppliersCount: 2, hasCd: true, status: "pronta", sentAt: null },
  { schoolId: "sc-saocristovao", schoolName: "Interior SÃO CRISTÓVÃO", phase: "INTERIOR", emailTo: "", emailCc: "cozinha.saocristovao@gmail.com", itemsCount: 4, suppliersCount: 2, hasCd: true, status: "sem_email", sentAt: null },
];
