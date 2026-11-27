import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { fmtBR } from "@/lib/calendar";
import { describe, actionLabel, type AuditDetail, type AuditNames } from "@/lib/audit-text";
import type { Prisma } from "@prisma/client";

// /api/audit — trilha completa (append-only). Visível a QUALQUER usuário
// autenticado (pedido do gestor: transparência para toda a equipe) — só não
// dá para apagar/editar, por construção.
// v0.16 — filtros no SERVIDOR: ?action=&user=&entity=&q=(busca livre)&take=
// A busca é por texto livre (quem, ação, entidade, detalhe, motivo). Os "facets"
// (listas de ações/usuários/entidades que existem na trilha) vêm junto para
// alimentar os filtros da tela.
// v0.56 — cada registro volta com a frase pronta em português (`text` +
// `badge` de lib/audit-text). A trilha continua guardando o JSON cru: é o que
// a busca livre procura e o que a tela mostra em "detalhes técnicos".
// v0.62 (D17) — período e paginação: ?from=&to= (ISO completo com o fuso do
// NAVEGADOR — o período cobre exatamente o que a tela mostra em data/hora; o
// "até" sai da tela como 23:59:59.999 do dia), ?skip= para as páginas e
// `total` na resposta (count com o MESMO where, período e filtros — é o que
// a tela usa para saber quando parar de paginar e o que o CSV espera).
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
  // v0.62 (D17) — período e skip com o mesmo rigor da v0.59: valor presente e
  // inválido → 422 (não 500 e não "silenciosamente ignora o filtro")
  const quando = (v: string): Date | null => {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const fromRaw = url.searchParams.get("from") ?? "";
  const toRaw = url.searchParams.get("to") ?? "";
  if (fromRaw && !quando(fromRaw)) return NextResponse.json({ error: "from não é uma data válida" }, { status: 422 });
  if (toRaw && !quando(toRaw)) return NextResponse.json({ error: "to não é uma data válida" }, { status: 422 });
  const skipRaw = Number(url.searchParams.get("skip") ?? 0);
  const skip = Number.isFinite(skipRaw) && skipRaw >= 0 ? Math.floor(skipRaw) : null;
  if (skip === null) return NextResponse.json({ error: "skip deve ser número ≥ 0" }, { status: 422 });

  const where: Prisma.AuditLogWhereInput = {};
  if (fromRaw || toRaw) {
    const periodo: Prisma.DateTimeFilter = {};
    if (fromRaw) periodo.gte = quando(fromRaw) as Date;
    if (toRaw) periodo.lte = quando(toRaw) as Date;
    where.createdAt = periodo;
  }
  if (action) where.action = action;
  if (user) where.userName = user;
  if (entity) where.entity = entity;
  // v0.17 — busca case-INsensitive: no Postgres, contains sem mode só acha
  // o texto com a MESMA caixa ("fechar" não achava "FECHAR")
  if (q) {
    const has = { contains: q, mode: "insensitive" } as const;
    where.OR = [
      { userName: has },
      { action: has },
      { entity: has },
      { detail: has },
      { reason: has },
    ];
  }

  // v0.62 (D17) — o total conta com o MESMO where (período + filtros); os
  // facets continuam da trilha INTEIRA: encolhê-los pelo período faria as
  // opções sumirem dos seletores e as escolhas atuais virarem inválidas.
  const [logs, actions, users, entities, total] = await Promise.all([
    db.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, take, skip }),
    db.auditLog.groupBy({ by: ["action"] }),
    db.auditLog.groupBy({ by: ["userName"] }),
    db.auditLog.groupBy({ by: ["entity"] }),
    db.auditLog.count({ where }),
  ]);

  // v0.56 — nomes para a frase: a trilha guarda ID (semana, escola, produto,
  // fornecedor, usuário) e a tela precisa mostrar gente. Uma consulta por
  // tipo, só com os ids que aparecem nesta página. Cadastro que já não existe
  // fica fora do mapa e a frase usa o nome que veio no próprio detalhe.
  const details = logs.map((l) => (l.detail ? safe(l.detail) : null));
  const weekKeys = new Set<string>();
  const ids = { semana: new Set<string>(), escola: new Set<string>(), produto: new Set<string>(), fornecedor: new Set<string>(), usuário: new Set<string>(), item: new Set<string>() };
  // id interno (cuid) não tem espaço; nome de escola antigo gravado no detalhe tem
  const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && !v.includes(" ");
  logs.forEach((l, i) => {
    const eid = l.entityId ?? "";
    const det = details[i] && typeof details[i] === "object" ? (details[i] as Record<string, unknown>) : {};
    if ((l.entity === "semana" || l.entity === "lancamento") && eid) {
      weekKeys.add(eid);
      ids.semana.add(eid.split(":")[0]);
    }
    if (l.entity === "escola" && eid) ids.escola.add(eid);
    if (l.entity === "produto" && eid) ids.produto.add(eid);
    if ((l.entity === "fornecedor" || l.entity === "rotas de fornecedor") && eid) ids.fornecedor.add(eid);
    if (l.entity === "item licitado" && eid) ids.item.add(eid);
    if ((l.entity === "usuário" || l.entity === "atribuição") && eid) ids.usuário.add(eid);
    // despacho: o detalhe traz o ID da escola (suplemento traz o nome)
    if (l.entity === "guia" && isId(det.escola)) ids.escola.add(det.escola);
  });
  // (o ramo vazio com tipo explícito: sem ele o TS alarga a tupla para any)
  const [weeks, schools, products, suppliers, us, licits] = await Promise.all([
    ids.semana.size
      ? db.week.findMany({ where: { id: { in: [...ids.semana] } }, select: { id: true, startDate: true } })
      : Promise.resolve([] as { id: string; startDate: Date }[]),
    ids.escola.size
      ? db.school.findMany({ where: { id: { in: [...ids.escola] } }, select: { id: true, name: true } })
      : Promise.resolve([] as { id: string; name: string }[]),
    ids.produto.size
      ? db.product.findMany({ where: { id: { in: [...ids.produto] } }, select: { id: true, name: true } })
      : Promise.resolve([] as { id: string; name: string }[]),
    ids.fornecedor.size
      ? db.supplier.findMany({ where: { id: { in: [...ids.fornecedor] } }, select: { id: true, name: true } })
      : Promise.resolve([] as { id: string; name: string }[]),
    ids.usuário.size
      ? db.user.findMany({ where: { id: { in: [...ids.usuário] } }, select: { id: true, name: true } })
      : Promise.resolve([] as { id: string; name: string }[]),
    ids.item.size
      ? db.licitation.findMany({ where: { id: { in: [...ids.item] } }, select: { id: true, licitName: true, supplier: { select: { name: true } } } })
      : Promise.resolve([] as { id: string; licitName: string | null; supplier: { name: string } }[]),
  ]);
  const names: AuditNames = {};
  const weekLabel = new Map<string, string>(weeks.map((w) => [w.id, fmtBR(w.startDate)]));
  // lançamento tem entityId "semana:escola" — a frase pede a semana por essa chave
  for (const k of weekKeys) {
    const lbl = weekLabel.get(k) ?? weekLabel.get(k.split(":")[0]);
    if (lbl) names[k] = lbl;
  }
  for (const s of schools) names[s.id] = s.name;
  for (const p of products) names[p.id] = p.name;
  for (const s of suppliers) names[s.id] = s.name;
  for (const u of us) names[u.id] = u.name;
  // item licitado: nome do item na licitação + fornecedor ("Açúcar · Prime Norte")
  for (const li of licits) names[li.id] = li.licitName ? `${li.licitName} · ${li.supplier.name}` : li.supplier.name;

  return NextResponse.json({
    logs: logs.map((l, i) => {
      const raw = details[i];
      const detail: AuditDetail = raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : (typeof raw === "string" ? raw : null);
      return {
        id: l.id, at: l.createdAt.toISOString(), user: l.userName, action: l.action,
        entity: l.entity, entityId: l.entityId, detail, reason: l.reason,
        // v0.56 — selo e frase em português (o cru continua em entity/entityId/detail)
        badge: actionLabel(l.action),
        text: describe({ action: l.action, entity: l.entity, entityId: l.entityId, detail, names }),
      };
    }),
    facets: {
      actions: actions.map((r) => r.action).sort(),
      users: users.map((r) => r.userName).sort((a, b) => a.localeCompare(b, "pt-BR")),
      entities: entities.map((r) => r.entity).sort((a, b) => a.localeCompare(b, "pt-BR")),
    },
    // v0.62 (D17) — total do filtro atual: a tela pagina com skip até ele
    total,
  });
}

function safe(s: string): unknown {
  try { return JSON.parse(s); } catch { return s; }
}
