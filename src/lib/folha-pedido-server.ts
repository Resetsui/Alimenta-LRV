// LRV Alimenta — Camada servidor das Folhas de Pedido (Alimentação Escolar)
// Persiste os modelos na tabela Setting ("folha-pedido:modelos") sem exigir migração SQL,
// lê o catálogo ativo exatamente na ordem da Grade de Lançamento (catOrder → adminOrder → nome)
// e calcula o saldo disponível em tempo real (licitações ativas + estoque CD).

import { db } from "./db";
import { orderedCategories } from "./cat-order";
import { stockLayers } from "./estoque";
import { loadBrasaoBytes } from "./informativo-server";
import {
  buildDefaultStoreConfig,
  buildDefaultTemplateById,
  buildFolhaPages,
  sanitizeFolhaStoreConfig,
  sortCatalogLikeLaunchGrid,
  type FolhaCatalogProduct,
  type FolhaStoreConfig,
} from "./folha-pedido";
import { buildFolhaPedidoPdf } from "./folha-pedido-pdf";
import type { GeneratedPdfResult } from "./informativo-pdf";

const SETTING_KEY = "folha-pedido:modelos";

// v0.6.17 — itens nascidos na ponte com o Contratos (sync-saldos) NÃO são
// produtos de cozinha: ficam no fim da grade só até a mescla no cadastro.
// Nenhum lançamento, pedido ou guia real os referenciou (1368 lançamentos,
// 0 na categoria) — na folha impressa seriam ruído em caixa alta, então
// ficam de fora do catálogo da folha.
const IMPORT_CATEGORY = "IMPORTADOS DO CONTRATOS";

export interface FolhaServerPayload {
  config: FolhaStoreConfig;
  catalog: FolhaCatalogProduct[];
  catOrder: string[];
  newProductIds: string[];
}

export async function loadFolhaCatalogAndOrder(): Promise<{
  catalog: FolhaCatalogProduct[];
  catOrder: string[];
}> {
  const [catOrder, products, licits] = await Promise.all([
    orderedCategories(),
    db.product.findMany({
      where: { active: true, category: { not: IMPORT_CATEGORY } },
    }),
    db.licitation.findMany({
      where: { active: true, supplier: { active: true } },
      select: { productId: true, balance: true },
    }),
  ]);

  const licitSum = new Map<string, number>();
  for (const l of licits) {
    licitSum.set(l.productId, (licitSum.get(l.productId) ?? 0) + Number(l.balance || 0));
  }

  const stockIds = products.filter((p) => p.isStockable).map((p) => p.id);
  const layers = stockIds.length > 0 ? await stockLayers(stockIds) : new Map();

  const rawCatalog: FolhaCatalogProduct[] = products.map((p) => {
    const bal = p.isStockable
      ? Number(layers.get(p.id)?.available ?? 0)
      : Number(licitSum.get(p.id) ?? 0);
    const rounded = Math.round(bal * 100) / 100;
    return {
      id: p.id,
      name: p.name,
      unit: p.unit,
      category: p.category,
      isStockable: p.isStockable,
      adminOrder: p.adminOrder,
      balance: rounded,
      hasBalance: rounded > 0.0001,
    };
  });

  const catalog = sortCatalogLikeLaunchGrid(rawCatalog, catOrder);
  return { catalog, catOrder };
}

export async function getFolhaServerPayload(): Promise<FolhaServerPayload> {
  const { catalog, catOrder } = await loadFolhaCatalogAndOrder();
  const row = await db.setting.findUnique({ where: { key: SETTING_KEY } });

  let config: FolhaStoreConfig;
  if (!row) {
    config = buildDefaultStoreConfig(catalog);
  } else {
    try {
      const parsed = JSON.parse(row.value) as unknown;
      config = sanitizeFolhaStoreConfig(parsed, catalog);
    } catch {
      config = buildDefaultStoreConfig(catalog);
    }
  }

  const reviewedSet = new Set(config.reviewedProductIds);
  const newProductIds = catalog.filter((p) => !reviewedSet.has(p.id)).map((p) => p.id);

  return { config, catalog, catOrder, newProductIds };
}

export async function saveFolhaStoreConfig(
  rawConfig: unknown,
  catalog: FolhaCatalogProduct[],
): Promise<FolhaStoreConfig> {
  const sanitized = sanitizeFolhaStoreConfig(rawConfig, catalog);
  const stamped: FolhaStoreConfig = {
    ...sanitized,
    updatedAt: new Date().toISOString(),
  };
  const value = JSON.stringify(stamped);
  await db.setting.upsert({
    where: { key: SETTING_KEY },
    update: { value },
    create: { key: SETTING_KEY, value },
  });
  return stamped;
}

export async function resetBuiltinTemplate(templateId: string): Promise<FolhaStoreConfig> {
  const { config, catalog } = await getFolhaServerPayload();
  const fresh = buildDefaultTemplateById(templateId, catalog);
  if (!fresh) {
    throw new Error("Modelo padrão não encontrado para restauração.");
  }
  const nextTemplates = config.templates.map((t) => (t.id === templateId ? fresh : t));
  return saveFolhaStoreConfig(
    {
      ...config,
      reviewedProductIds: catalog.map((p) => p.id),
      templates: nextTemplates,
    },
    catalog,
  );
}

export async function generateTemplatePdfBuffer(options: {
  templateId: string;
  hideZeroBalance: boolean;
}): Promise<{ pdf: GeneratedPdfResult; templateName: string }> {
  const { config, catalog } = await getFolhaServerPayload();
  const logoBytes = await loadBrasaoBytes();

  if (options.templateId === "all") {
    const allPages = config.templates.flatMap((tpl) =>
      buildFolhaPages(tpl, catalog, { hideZeroBalance: options.hideZeroBalance }),
    );
    const total = allPages.length;
    const renumbered = allPages.map((p, idx) => ({
      ...p,
      pageIndex: idx + 1,
      totalPages: total,
    }));
    const pdf = await buildFolhaPedidoPdf(
      renumbered,
      "Folhas de Pedido — Alimentação Escolar (Pacote Completo)",
      logoBytes,
    );
    return { pdf, templateName: "Todos-os-Modelos" };
  }

  const template = config.templates.find((t) => t.id === options.templateId);
  if (!template) {
    throw new Error("Modelo de folha não encontrado.");
  }

  const pages = buildFolhaPages(template, catalog, {
    hideZeroBalance: options.hideZeroBalance,
  });
  const pdf = await buildFolhaPedidoPdf(
    pages,
    `Folha de Pedido — Alimentação Escolar — ${template.name}`,
    logoBytes,
  );
  return { pdf, templateName: template.name };
}
