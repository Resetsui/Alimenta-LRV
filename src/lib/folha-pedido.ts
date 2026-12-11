// LRV Alimenta — Motor puro das Folhas de Pedido (Alimentação Escolar)
// Mantém os 4 modelos oficiais (Creche, CEIs Darcy/Aquarela, Infantil/Regular/Integral/Interior
// e Padaria Municipal) sincronizados com o catálogo ativo, a ordem exata da Grade de Lançamento
// e o saldo real (fornecedores + CD), sem exigir alterações no schema do banco.

export type FolhaLayoutMode = "frente_verso" | "pagina_unica";

export interface FolhaCatalogProduct {
  id: string;
  name: string;
  unit: string;
  category: string;
  isStockable: boolean;
  adminOrder: number;
  balance: number;
  hasBalance: boolean;
}

export interface FolhaQualityBlock {
  title: string;
  question: string;
  options: string[];
  detailLabel: string;
  footerLabel: string;
}

export interface FolhaBakerySchedule {
  enabled: boolean;
  lanche: string;
  paoFrances: string;
  paoCachorroQuente: string;
}

export interface FolhaTemplate {
  id: string;
  name: string;
  shortBadge: string;
  description: string;
  layoutMode: FolhaLayoutMode;
  headerTitle: string;
  backHeaderTitle: string;
  fixedUnitLabel: string | null;
  hideUnitField?: boolean;
  bakerySchedule?: FolhaBakerySchedule;
  productIds: string[];
  frontQuality: FolhaQualityBlock;
  backQuality: FolhaQualityBlock;
  builtin?: boolean;
}

export interface FolhaStoreConfig {
  version: 1;
  updatedAt: string | null;
  reviewedProductIds: string[];
  templates: FolhaTemplate[];
}

export type FolhaColumnRow =
  | { type: "category"; label: string; continuation?: boolean }
  | { type: "item"; id: string; label: string; category: string; hasBalance: boolean };

export interface FolhaPagePlan {
  pageIndex: number;
  totalPages: number;
  side: "front" | "back" | "single";
  modelName: string;
  title: string;
  subtitle: string;
  fixedUnitLabel: string | null;
  hideUnitField: boolean;
  bakerySchedule: FolhaBakerySchedule | null;
  leftRows: FolhaColumnRow[];
  rightRows: FolhaColumnRow[];
  quality: FolhaQualityBlock;
  itemCount: number;
  overflowWarning: boolean;
}

export interface FolhaCategoryGroup {
  label: string;
  items: { id: string; label: string; category: string; hasBalance: boolean }[];
}

export const OFFICIAL_PREFEITURA = "PREFEITURA MUNICIPAL DE LUCAS DO RIO VERDE – MT";
export const OFFICIAL_SUBTITLE = "Secretaria Municipal de Educação · Coordenação de Alimentação Escolar";

export const DEFAULT_BAKERY_SCHEDULE: FolhaBakerySchedule = {
  enabled: false,
  lanche: "",
  paoFrances: "",
  paoCachorroQuente: "",
};

export const DEFAULT_FRONT_QUALITY: FolhaQualityBlock = {
  title: "RELATÓRIO DE QUALIDADE E ENTREGA (FORNECEDORES)",
  question: "Houve algum problema nas entregas de perecíveis desta semana?",
  options: ["Atraso", "Faltou produto", "Produto verde", "Má qualidade / maduro"],
  detailLabel: "Fornecedor e produto com ocorrência:",
  footerLabel: "O problema foi resolvido?   ☐ Sim   ☐ Não   |   Assinatura de conferência:",
};

export const DEFAULT_BACK_QUALITY: FolhaQualityBlock = {
  title: "RELATÓRIO DE RECEBIMENTO (CENTRO DE DISTRIBUIÇÃO)",
  question: "Houve algum problema com o envio do Centro de Distribuição?",
  options: ["Falta de item no romaneio", "Embalagem avariada", "Próximo ao vencimento"],
  detailLabel: "Produto(s) com ocorrência:",
  footerLabel: "Observações / Assinatura de conferência:",
};

export const DEFAULT_PADARIA_QUALITY: FolhaQualityBlock = {
  title: "RELATÓRIO DE QUALIDADE E RECEBIMENTO (PADARIA MUNICIPAL)",
  question: "Houve algum problema no recebimento de insumos ou perecíveis desta semana?",
  options: ["Atraso", "Faltou produto", "Embalagem avariada", "Má qualidade"],
  detailLabel: "Fornecedor e produto com ocorrência:",
  footerLabel: "O problema foi resolvido?   ☐ Sim   ☐ Não   |   Assinatura da Padaria:",
};

export function normalizeSheetText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Formata o rótulo do produto para a folha impressa sem duplicar unidade/embalagem.
 * Ex.: "Abóbora Cabotiá" + "kg" → "Abóbora Cabotiá (kg)"
 * Ex.: "Manteiga (500g)" + "un" → "Manteiga (500g)"
 * Ex.: "Fubá  (kg)" + "kg" → "Fubá (kg)"
 */
export function formatProductSheetLabel(name: string, unit: string): string {
  const cleanName = name.replace(/\s+/g, " ").trim();
  const cleanUnit = unit.replace(/\s+/g, " ").trim();
  if (!cleanUnit) return cleanName;

  const hasExplicitUnit =
    /\([^)]*(kg|g|gr|mg|ml|l|litros?|dz|un|unid\.?|pct|pacote|cx|balde|saco|ma[cç]o)\b[^)]*\)/i.test(cleanName) ||
    /\b\d+[,.]?\d*\s*(kg|g|gr|ml|l)\b/i.test(cleanName);

  if (hasExplicitUnit) return cleanName;

  const displayUnit = cleanUnit === "un" ? "unid." : cleanUnit;
  return `${cleanName} (${displayUnit})`;
}

/**
 * Ordena produtos exatamente como a Grade de Lançamento (/api/entries):
 * ordem das categorias (Setting catOrder) → adminOrder → ordem alfabética pt-BR.
 */
export function sortCatalogLikeLaunchGrid(
  products: FolhaCatalogProduct[],
  catOrder: string[],
): FolhaCatalogProduct[] {
  const rankMap = new Map(catOrder.map((c, idx) => [c, idx]));
  const rank = (cat: string) => rankMap.get(cat) ?? 100000;
  return [...products].sort(
    (a, b) =>
      rank(a.category) - rank(b.category) ||
      a.adminOrder - b.adminOrder ||
      a.name.localeCompare(b.name, "pt-BR"),
  );
}

function matchesAny(normName: string, patterns: string[]): boolean {
  return patterns.some((pat) => normName.includes(pat));
}

function isGasOrExcludedFromSchoolFood(p: FolhaCatalogProduct): boolean {
  const cat = normalizeSheetText(p.category);
  const name = normalizeSheetText(p.name);
  return cat === "gas" || cat.includes("exclusivo padaria") || name.includes("carga de p") || name.includes("cargas de p");
}

function isFormulaInfantil(normName: string): boolean {
  return normName.includes("formula infantil");
}

function matchesCrecheDefault(p: FolhaCatalogProduct): boolean {
  if (isGasOrExcludedFromSchoolFood(p)) return false;
  const n = normalizeSheetText(p.name);
  const excluded = [
    "acucar",
    "adocante",
    "biscoito maisena",
    "cafe",
    "chocolate em po",
    "canela em po",
    "cravo da india",
    "curry",
    "carne de ovino",
    "coxa e sobrecoxa",
    "linguica calabresa",
    "salsicha",
    "banha de porco",
    "maxixe",
    "bebida lactea",
    "pao de forma",
    "file de tilapia",
    "biscoito de arroz",
    "cha de camomila",
    "margarina sem lactose",
  ];
  if (n.includes("coxa e sobrecoxa") && n.includes("s osso")) return true;
  if (matchesAny(n, excluded)) return false;
  return true;
}

function matchesDarcyAquarelaDefault(p: FolhaCatalogProduct): boolean {
  if (isGasOrExcludedFromSchoolFood(p)) return false;
  const n = normalizeSheetText(p.name);
  const excluded = [
    "biscoito maisena",
    "biscoito de arroz",
    "cha de camomila",
    "cravo da india",
    "curry",
    "carne de ovino",
    "banha de porco",
    "maxixe",
    "bebida lactea",
    "pao de forma",
    "file de tilapia",
    "margarina sem lactose",
  ];
  if (matchesAny(n, excluded)) return false;
  return true;
}

function matchesInfantilRegularIntegralDefault(p: FolhaCatalogProduct): boolean {
  if (isGasOrExcludedFromSchoolFood(p)) return false;
  const n = normalizeSheetText(p.name);
  if (isFormulaInfantil(n)) return false;
  const excluded = [
    "carne bovina de 1",
    "patinho",
    "banana maca",
    "goiaba",
    "uva vermelha",
    "polpa de manga",
    "brocolis",
    "ervilha verde congelada",
    "vagem",
    "maxixe",
    "banha de porco",
    "cacau em po",
    "cha de erva doce",
    "cha de camomila",
    "farinha de arroz",
    "leite em po integral",
    "uva passa",
    "biscoito de arroz",
    "bebida lactea",
    "pao de forma",
    "file de tilapia",
    "margarina sem lactose",
  ];
  if (n === "polpa de goiaba") return true;
  if (matchesAny(n, excluded)) return false;
  return true;
}

function matchesPadariaDefault(p: FolhaCatalogProduct): boolean {
  const cat = normalizeSheetText(p.category);
  const n = normalizeSheetText(p.name);
  if (cat === "gas") return false;
  if (cat.includes("exclusivo padaria")) {
    return !n.includes("quimica melhorador");
  }
  const padariaWhitelist = [
    "abobrinha verde",
    "alho",
    "batata doce",
    "beterraba",
    "cebola",
    "cenoura",
    "cheiro verde",
    "tomate",
    "abacaxi",
    "banana nanica",
    "carne bovina moida",
    "file de peito de frango",
    "ovos de galinha",
    "leite integral",
    "banha de porco",
    "acucar",
    "amido de milho",
    "aveia em flocos",
    "cacau em po",
    "cha de erva doce",
    "chocolate em po",
    "coco ralado",
    "colorau",
    "acafrao",
    "canela em po",
    "cravo da india",
    "noz moscada",
    "oregano",
    "doce de leite balde",
    "extrato de tomate",
    "flocao de milho",
    "fuba",
    "goiabada",
    "milho verde",
    "margarina balde",
    "oleo de soja",
    "proteina de soja",
    "sal pct",
    "vinagre branco",
  ];
  if (n.includes("polpa de abacaxi") || n.includes("milho verde espiga")) return false;
  return matchesAny(n, padariaWhitelist);
}

export function buildDefaultTemplateById(
  templateId: string,
  catalog: FolhaCatalogProduct[],
): FolhaTemplate | null {
  const all = buildDefaultTemplatesFromCatalog(catalog);
  return all.find((t) => t.id === templateId) ?? null;
}

export function buildDefaultTemplatesFromCatalog(catalog: FolhaCatalogProduct[]): FolhaTemplate[] {
  return [
    {
      id: "creche",
      name: "Creche",
      shortBadge: "CRECHE",
      description: "Unidades de creche — com fórmulas infantis e cortes suaves; sem açúcar, café ou embutidos.",
      layoutMode: "frente_verso",
      headerTitle: "Folha de Pedido — Alimentação Escolar",
      backHeaderTitle: "Centro de Distribuição — Alimentação Escolar (Estocáveis)",
      fixedUnitLabel: null,
      hideUnitField: false,
      bakerySchedule: { ...DEFAULT_BAKERY_SCHEDULE },
      productIds: catalog.filter(matchesCrecheDefault).map((p) => p.id),
      frontQuality: { ...DEFAULT_FRONT_QUALITY },
      backQuality: { ...DEFAULT_BACK_QUALITY },
      builtin: true,
    },
    {
      id: "darcy-aquarela",
      name: "CEIs Darcy Ribeiro e Aquarela",
      shortBadge: "DARCY / AQUARELA",
      description: "Perfil híbrido para CEIs que atendem berçário/creche e turmas maiores na mesma cozinha.",
      layoutMode: "frente_verso",
      headerTitle: "Folha de Pedido — Alimentação Escolar",
      backHeaderTitle: "Centro de Distribuição — Alimentação Escolar (Estocáveis)",
      fixedUnitLabel: null,
      hideUnitField: false,
      bakerySchedule: { ...DEFAULT_BAKERY_SCHEDULE },
      productIds: catalog.filter(matchesDarcyAquarelaDefault).map((p) => p.id),
      frontQuality: { ...DEFAULT_FRONT_QUALITY },
      backQuality: { ...DEFAULT_BACK_QUALITY },
      builtin: true,
    },
    {
      id: "infantil-regular-integral",
      name: "Infantil, Regular, Integral e Interior",
      shortBadge: "INF. · REG. · INT.",
      description: "Pré-escolas, Ensino Fundamental Regular, Integral, APAE e unidades do Interior.",
      layoutMode: "frente_verso",
      headerTitle: "Folha de Pedido — Alimentação Escolar",
      backHeaderTitle: "Centro de Distribuição — Alimentação Escolar (Estocáveis)",
      fixedUnitLabel: null,
      hideUnitField: false,
      bakerySchedule: { ...DEFAULT_BAKERY_SCHEDULE },
      productIds: catalog.filter(matchesInfantilRegularIntegralDefault).map((p) => p.id),
      frontQuality: { ...DEFAULT_FRONT_QUALITY },
      backQuality: { ...DEFAULT_BACK_QUALITY },
      builtin: true,
    },
    {
      id: "padaria",
      name: "Padaria Municipal",
      shortBadge: "PADARIA MUNICIPAL",
      description: "Folha de página única com quadro de programação de lanche/pães, perecíveis, panificação e estocáveis.",
      layoutMode: "pagina_unica",
      headerTitle: "Pedido da Padaria Municipal — Alimentação Escolar",
      backHeaderTitle: "Centro de Distribuição — Alimentação Escolar (Estocáveis)",
      fixedUnitLabel: null,
      hideUnitField: true,
      bakerySchedule: {
        enabled: true,
        lanche: "",
        paoFrances: "",
        paoCachorroQuente: "",
      },
      productIds: catalog.filter(matchesPadariaDefault).map((p) => p.id),
      frontQuality: { ...DEFAULT_PADARIA_QUALITY },
      backQuality: { ...DEFAULT_BACK_QUALITY },
      builtin: true,
    },
  ];
}

export function buildDefaultStoreConfig(catalog: FolhaCatalogProduct[]): FolhaStoreConfig {
  return {
    version: 1,
    updatedAt: null,
    reviewedProductIds: catalog.map((p) => p.id),
    templates: buildDefaultTemplatesFromCatalog(catalog),
  };
}

export function balanceGroupsIntoTwoColumns(groups: FolhaCategoryGroup[]): {
  leftRows: FolhaColumnRow[];
  rightRows: FolhaColumnRow[];
} {
  const flat: FolhaColumnRow[] = [];
  for (const g of groups) {
    if (g.items.length === 0) continue;
    flat.push({ type: "category", label: g.label });
    for (const item of g.items) {
      flat.push({
        type: "item",
        id: item.id,
        label: item.label,
        category: item.category,
        hasBalance: item.hasBalance,
      });
    }
  }

  if (flat.length === 0) return { leftRows: [], rightRows: [] };
  if (flat.length <= 6) return { leftRows: flat, rightRows: [] };

  let splitAt = Math.ceil(flat.length / 2);

  if (flat[splitAt - 1]?.type === "category") {
    splitAt -= 1;
  }

  if (
    splitAt >= 2 &&
    flat[splitAt]?.type === "item" &&
    flat[splitAt - 1]?.type === "item" &&
    flat[splitAt - 2]?.type === "category"
  ) {
    splitAt -= 2;
  }

  const leftRows = flat.slice(0, splitAt);
  const rightRaw = flat.slice(splitAt);
  const rightRows: FolhaColumnRow[] = [];

  if (rightRaw.length > 0 && rightRaw[0].type === "item") {
    let openCat = rightRaw[0].category;
    for (let i = leftRows.length - 1; i >= 0; i--) {
      const r = leftRows[i];
      if (r.type === "category") {
        openCat = r.label;
        break;
      }
    }
    rightRows.push({ type: "category", label: openCat, continuation: true });
  }
  rightRows.push(...rightRaw);

  return { leftRows, rightRows };
}

function groupProductsByCategory(
  products: FolhaCatalogProduct[],
  overrideLabel?: (p: FolhaCatalogProduct) => string,
): FolhaCategoryGroup[] {
  const map = new Map<string, FolhaCategoryGroup>();
  for (const p of products) {
    const label = overrideLabel ? overrideLabel(p) : p.category;
    let grp = map.get(label);
    if (!grp) {
      grp = { label, items: [] };
      map.set(label, grp);
    }
    grp.items.push({
      id: p.id,
      label: formatProductSheetLabel(p.name, p.unit),
      category: label,
      hasBalance: p.hasBalance,
    });
  }
  return Array.from(map.values());
}

export function buildFolhaPages(
  template: FolhaTemplate,
  sortedCatalog: FolhaCatalogProduct[],
  options?: { hideZeroBalance?: boolean },
): FolhaPagePlan[] {
  const hideZero = Boolean(options?.hideZeroBalance);
  const selectedSet = new Set(template.productIds);

  const selected = sortedCatalog.filter((p) => {
    if (!selectedSet.has(p.id)) return false;
    if (hideZero && !p.hasBalance) return false;
    return true;
  });

  const bakerySchedule = template.bakerySchedule?.enabled ? template.bakerySchedule : null;
  const hideUnitField = Boolean(template.hideUnitField);

  if (template.layoutMode === "pagina_unica") {
    const leftPerishables: FolhaCatalogProduct[] = [];
    const leftBakery: FolhaCatalogProduct[] = [];
    const rightProds: FolhaCatalogProduct[] = [];
    for (const p of selected) {
      const normCat = normalizeSheetText(p.category);
      if (!p.isStockable) {
        leftPerishables.push(p);
      } else if (normCat.includes("exclusivo padaria") || normCat.includes("panificacao")) {
        leftBakery.push(p);
      } else {
        rightProds.push(p);
      }
    }
    const leftProds = [...leftPerishables, ...leftBakery];

    const leftGroups = groupProductsByCategory(leftProds, (p) => {
      const normCat = normalizeSheetText(p.category);
      if (normCat.includes("exclusivo padaria")) return "Insumos de Panificação";
      return p.category;
    });
    const rightGroups = groupProductsByCategory(rightProds, (p) => {
      const normCat = normalizeSheetText(p.category);
      if (normCat === "estocaveis") return "Mercearia e Estocáveis";
      return p.category;
    });

    let leftRows: FolhaColumnRow[] = [];
    let rightRows: FolhaColumnRow[] = [];

    if (leftGroups.length > 0 && rightGroups.length > 0) {
      for (const g of leftGroups) {
        leftRows.push({ type: "category", label: g.label });
        for (const it of g.items) leftRows.push({ type: "item", ...it });
      }
      for (const g of rightGroups) {
        rightRows.push({ type: "category", label: g.label });
        for (const it of g.items) rightRows.push({ type: "item", ...it });
      }
    } else {
      const balanced = balanceGroupsIntoTwoColumns([...leftGroups, ...rightGroups]);
      leftRows = balanced.leftRows;
      rightRows = balanced.rightRows;
    }

    const maxColRows = Math.max(leftRows.length, rightRows.length);
    return [
      {
        pageIndex: 1,
        totalPages: 1,
        side: "single",
        modelName: template.name,
        title: template.headerTitle || "Pedido da Padaria Municipal — Alimentação Escolar",
        subtitle: OFFICIAL_SUBTITLE,
        fixedUnitLabel: template.fixedUnitLabel,
        hideUnitField,
        bakerySchedule,
        leftRows,
        rightRows,
        quality: template.frontQuality,
        itemCount: selected.length,
        overflowWarning: maxColRows > 38,
      },
    ];
  }

  const frontProducts = selected.filter((p) => !p.isStockable);
  const backProducts = selected.filter((p) => p.isStockable);

  const frontGroups = groupProductsByCategory(frontProducts);
  const backGroups = groupProductsByCategory(backProducts);

  const frontCols = balanceGroupsIntoTwoColumns(frontGroups);
  const backCols = balanceGroupsIntoTwoColumns(backGroups);

  const frontMax = Math.max(frontCols.leftRows.length, frontCols.rightRows.length);
  const backMax = Math.max(backCols.leftRows.length, backCols.rightRows.length);

  return [
    {
      pageIndex: 1,
      totalPages: 2,
      side: "front",
      modelName: template.name,
      title: template.headerTitle || "Folha de Pedido — Alimentação Escolar",
      subtitle: OFFICIAL_SUBTITLE,
      fixedUnitLabel: template.fixedUnitLabel,
      hideUnitField,
      bakerySchedule,
      leftRows: frontCols.leftRows,
      rightRows: frontCols.rightRows,
      quality: template.frontQuality,
      itemCount: frontProducts.length,
      overflowWarning: frontMax > 40,
    },
    {
      pageIndex: 2,
      totalPages: 2,
      side: "back",
      modelName: template.name,
      title: template.backHeaderTitle || "Centro de Distribuição — Alimentação Escolar (Estocáveis)",
      subtitle: OFFICIAL_SUBTITLE,
      fixedUnitLabel: template.fixedUnitLabel,
      hideUnitField,
      bakerySchedule: null,
      leftRows: backCols.leftRows,
      rightRows: backCols.rightRows,
      quality: template.backQuality,
      itemCount: backProducts.length,
      overflowWarning: backMax > 40,
    },
  ];
}

export function buildFolhaPdfFilename(templateName: string): string {
  const slug = templateName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `Folha-Pedido-Alimentacao-Escolar-${slug || "Modelo"}.pdf`;
}

function sanitizeText(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== "string") return fallback;
  const cleaned = val.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeOptionalText(val: unknown, maxLen: number): string {
  if (typeof val !== "string") return "";
  return val.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
}

function sanitizeQuality(raw: unknown, fallback: FolhaQualityBlock): FolhaQualityBlock {
  if (!raw || typeof raw !== "object") return { ...fallback };
  const obj = raw as Record<string, unknown>;
  const rawOptions = Array.isArray(obj.options)
    ? obj.options
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.replace(/[\r\n\t]+/g, " ").trim().slice(0, 48))
        .filter(Boolean)
        .slice(0, 6)
    : fallback.options;
  return {
    title: sanitizeText(obj.title, fallback.title, 90),
    question: sanitizeText(obj.question, fallback.question, 140),
    options: rawOptions.length > 0 ? rawOptions : [...fallback.options],
    detailLabel: sanitizeText(obj.detailLabel, fallback.detailLabel, 90),
    footerLabel: sanitizeText(obj.footerLabel, fallback.footerLabel, 140),
  };
}

function sanitizeBakerySchedule(raw: unknown, defaultEnabled: boolean): FolhaBakerySchedule {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_BAKERY_SCHEDULE, enabled: defaultEnabled };
  }
  const obj = raw as Record<string, unknown>;
  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : defaultEnabled,
    lanche: sanitizeOptionalText(obj.lanche, 140),
    paoFrances: sanitizeOptionalText(obj.paoFrances, 40),
    paoCachorroQuente: sanitizeOptionalText(obj.paoCachorroQuente, 40),
  };
}

export function sanitizeFolhaStoreConfig(
  raw: unknown,
  catalog: FolhaCatalogProduct[],
): FolhaStoreConfig {
  const fallback = buildDefaultStoreConfig(catalog);
  if (!raw || typeof raw !== "object") return fallback;
  const obj = raw as Record<string, unknown>;
  const validProductIds = new Set(catalog.map((p) => p.id));

  const reviewedProductIds = Array.isArray(obj.reviewedProductIds)
    ? Array.from(
        new Set(
          obj.reviewedProductIds.filter((id): id is string => typeof id === "string" && validProductIds.has(id)),
        ),
      )
    : fallback.reviewedProductIds;

  const rawTemplates = Array.isArray(obj.templates) ? obj.templates : [];
  const seenIds = new Set<string>();
  const templates: FolhaTemplate[] = [];

  for (const item of rawTemplates.slice(0, 12)) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    const rawId = typeof t.id === "string" ? t.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) : "";
    if (!rawId || seenIds.has(rawId)) continue;
    seenIds.add(rawId);

    const layoutMode: FolhaLayoutMode = t.layoutMode === "pagina_unica" ? "pagina_unica" : "frente_verso";
    const isPadaria = rawId === "padaria" || layoutMode === "pagina_unica";
    const defaultFrontQ = isPadaria ? DEFAULT_PADARIA_QUALITY : DEFAULT_FRONT_QUALITY;

    const productIds = Array.isArray(t.productIds)
      ? Array.from(new Set(t.productIds.filter((id): id is string => typeof id === "string" && validProductIds.has(id))))
      : [];

    templates.push({
      id: rawId,
      name: sanitizeText(t.name, "Modelo sem nome", 70),
      shortBadge: sanitizeText(t.shortBadge, "MODELO", 28).toUpperCase(),
      description: sanitizeText(t.description, "", 180),
      layoutMode,
      headerTitle: sanitizeText(
        t.headerTitle,
        isPadaria
          ? "Pedido da Padaria Municipal — Alimentação Escolar"
          : "Folha de Pedido — Alimentação Escolar",
        90,
      ),
      backHeaderTitle: sanitizeText(
        t.backHeaderTitle,
        "Centro de Distribuição — Alimentação Escolar (Estocáveis)",
        90,
      ),
      fixedUnitLabel:
        typeof t.fixedUnitLabel === "string" && t.fixedUnitLabel.trim()
          ? t.fixedUnitLabel.trim().slice(0, 60)
          : null,
      hideUnitField: typeof t.hideUnitField === "boolean" ? t.hideUnitField : rawId === "padaria",
      bakerySchedule: sanitizeBakerySchedule(t.bakerySchedule, rawId === "padaria"),
      productIds,
      frontQuality: sanitizeQuality(t.frontQuality, defaultFrontQ),
      backQuality: sanitizeQuality(t.backQuality, DEFAULT_BACK_QUALITY),
      builtin: Boolean(t.builtin),
    });
  }

  return {
    version: 1,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : null,
    reviewedProductIds,
    templates: templates.length > 0 ? templates : fallback.templates,
  };
}
