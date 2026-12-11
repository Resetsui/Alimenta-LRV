import { NextResponse } from "next/server";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { leCorpo, corpoRuim } from "@/lib/body";
import {
  getFolhaServerPayload,
  resetBuiltinTemplate,
  saveFolhaStoreConfig,
} from "@/lib/folha-pedido-server";

export const runtime = "nodejs";

// GET /api/folha-pedido
// Retorna os modelos salvos (ou os 4 padrões oficiais), o catálogo ativo ordenado
// exatamente como a Grade de Lançamento (catOrder → adminOrder → nome) e o saldo real.
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isGestor(me)) {
    return NextResponse.json({ error: "Restrito a Administrador e Nutricionista" }, { status: 403 });
  }

  const payload = await getFolhaServerPayload();
  return NextResponse.json(payload);
}

// POST /api/folha-pedido
// Ações:
//  - action: "save"           → salva modelos e marca catálogo revisado
//  - action: "reset-template" → restaura um dos 4 modelos padrão oficiais
//  - action: "mark-reviewed"  → marca todos os produtos ativos atuais como revisados
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isGestor(me)) {
    return NextResponse.json({ error: "Restrito a Administrador e Nutricionista" }, { status: 403 });
  }

  const body = await leCorpo(req);
  if (!body) return corpoRuim();

  const action = typeof body.action === "string" ? body.action : "";

  try {
    if (action === "save") {
      const { catalog } = await getFolhaServerPayload();
      const rawConfig = body.config;
      if (!rawConfig || typeof rawConfig !== "object") {
        return NextResponse.json({ error: "Configuração inválida" }, { status: 422 });
      }
      const next = await saveFolhaStoreConfig(
        {
          ...(rawConfig as Record<string, unknown>),
          reviewedProductIds: catalog.map((p) => p.id),
        },
        catalog,
      );
      await sign({
        userId: me.id,
        userName: me.name,
        action: "FOLHA_PEDIDO_SALVAR",
        entity: "FolhaPedido",
        entityId: "modelos",
        detail: { modelos: next.templates.length },
      });
      return NextResponse.json({ ok: true, config: next, newProductIds: [] });
    }

    if (action === "reset-template") {
      const templateId = typeof body.templateId === "string" ? body.templateId.trim() : "";
      if (!templateId) {
        return NextResponse.json({ error: "templateId obrigatório" }, { status: 422 });
      }
      const next = await resetBuiltinTemplate(templateId);
      await sign({
        userId: me.id,
        userName: me.name,
        action: "FOLHA_PEDIDO_RESTAURAR",
        entity: "FolhaPedido",
        entityId: templateId,
        detail: { templateId },
      });
      return NextResponse.json({ ok: true, config: next, newProductIds: [] });
    }

    if (action === "mark-reviewed") {
      const { config, catalog } = await getFolhaServerPayload();
      const next = await saveFolhaStoreConfig(
        {
          ...config,
          reviewedProductIds: catalog.map((p) => p.id),
        },
        catalog,
      );
      await sign({
        userId: me.id,
        userName: me.name,
        action: "FOLHA_PEDIDO_REVISAR",
        entity: "FolhaPedido",
        entityId: "catalogo",
        detail: { itensRevisados: catalog.length },
      });
      return NextResponse.json({ ok: true, config: next, newProductIds: [] });
    }

    return NextResponse.json({ error: "Ação desconhecida" }, { status: 422 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "Falha ao processar" }, { status: 400 });
  }
}
