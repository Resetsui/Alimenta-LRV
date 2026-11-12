import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import type { Prisma } from "@prisma/client";

// /api/audit — trilha completa (append-only). Visível a QUALQUER usuário
// autenticado (pedido do gestor: transparência para toda a equipe) — só não
// dá para apagar/editar, por construção.
// v0.16 — filtros no SERVIDOR: ?action=&user=&entity=&q=(busca livre)&take=
// A busca é por texto livre (quem, entidade, detalhe, motivo). Os "facets"
// (listas de ações/usuários/entidades que existem na trilha) vêm junto para
// alimentar os filtros da tela.
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const url = new URL(req.url);
  // v0.50 — take inválido ("abc") virava NaN e o findMany derrubava a rota
  // com 500; agora cai no default com validação
  const takeRaw = Number(url.searchParams.get("take") ?? 300);
  const take = Math.min(Number.isFinite(takeRaw) && takeRaw > 0 ? Math.floor(takeRaw) : 300, 500);
  const action = url.searchParams.get("action") ?? "";
  const user = url.searchParams.get("user") ?? "";
  const entity = url.searchParams.get("entity") ?? "";
  const q = (url.searchParams.get("q") ?? "").trim();

  const where: Prisma.AuditLogWhereInput = {};
  if (action) where.action = action;
  if (user) where.userName = user;
  if (entity) where.entity = entity;
  // v0.17 — busca case-INsensitive: no Postgres, contains sem mode só acha
  // o texto com a MESMA caixa ("fechar" não achava "FECHAR")
  if (q) {
    const has = { contains: q, mode: "insensitive" } as const;
    where.OR = [
      { userName: has },
      { entity: has },
      { detail: has },
      { reason: has },
    ];
  }

  const [logs, actions, users, entities] = await Promise.all([
    db.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, take }),
    db.auditLog.groupBy({ by: ["action"] }),
    db.auditLog.groupBy({ by: ["userName"] }),
    db.auditLog.groupBy({ by: ["entity"] }),
  ]);
  return NextResponse.json({
    logs: logs.map((l) => ({
      id: l.id, at: l.createdAt.toISOString(), user: l.userName, action: l.action,
      entity: l.entity, entityId: l.entityId, detail: l.detail ? safe(l.detail) : null, reason: l.reason,
    })),
    facets: {
      actions: actions.map((r) => r.action).sort(),
      users: users.map((r) => r.userName).sort((a, b) => a.localeCompare(b, "pt-BR")),
      entities: entities.map((r) => r.entity).sort((a, b) => a.localeCompare(b, "pt-BR")),
    },
  });
}

function safe(s: string): unknown {
  try { return JSON.parse(s); } catch { return s; }
}
