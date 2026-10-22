import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { stockLayers } from "@/lib/estoque";
import { sign } from "@/lib/audit";
import { orderedCategories, catRankFn } from "@/lib/cat-order";

// /api/entries — o lançamento (digitação contínua) e a grade de conferência
// GET ?weekId[&schoolId][&matrix=1]
//   matrix devolve cells (1ª digitação) + cells2 (2ª digitação cega) + checkMeta
// POST — um item da 1ª digitação (auto-save): quantity 0 = apagar; editar zera a
//        conferência daquele item (quantity2 = null — precisa conferir de novo)
// POST { action: "check" }   — entrega da 2ª digitação cega de UMA escola (tudo de uma vez)
// POST { action: "resolve" } — resolução das divergências (valor final por item)
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const schoolId = url.searchParams.get("schoolId");
  const matrix = url.searchParams.get("matrix") === "1";
  if (!weekId) return NextResponse.json({ error: "weekId obrigatório" }, { status: 400 });

  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const products = await db.product.findMany({ where: { active: true } });
  // ordem da grade = ordem do Cadastros: categoria (ajustável pelo Adm —
  // Setting catOrder) → adminOrder → nome. O que o Adm organiza é o que a
  // merendeira digita e o que sai no papel.
  const rank = catRankFn(await orderedCategories());
  products.sort((a, b) => rank(a.category) - rank(b.category) || a.adminOrder - b.adminOrder || a.name.localeCompare(b.name, "pt-BR"));

  // v0.16 — item licitado de fornecedor INATIVO não entra (mesma regra da
  // distribuição e do fechamento) e o nome do fornecedor vem junto no include
  // (antes era 1 consulta por item — a grade abria mais devagar a cada semana)
  const licits = await db.licitation.findMany({
    where: { active: true, supplier: { active: true } },
    include: { supplier: true },
  });
  const licitByProduct = new Map<string, { balance: number; price: number; licitName: string | null; supplier: string }[]>();
  for (const l of licits) {
    const arr = licitByProduct.get(l.productId) ?? [];
    arr.push({ balance: l.balance, price: l.price, licitName: l.licitName, supplier: l.supplier.name });
    licitByProduct.set(l.productId, arr);
  }
  const licitTotal = (pid: string) => (licitByProduct.get(pid) ?? []).reduce((s, l) => s + l.balance, 0);
  const licitPrice = (pid: string) => {
    const ls = licitByProduct.get(pid) ?? [];
    return ls.length ? ls[0].price : 0;
  };

  const stockIds = products.filter((p) => p.isStockable).map((p) => p.id);
  const layers = await stockLayers(stockIds);

  const productInfo = products.map((p) => {
    const licitsP = licitByProduct.get(p.id) ?? [];
    const priceRef = licitsP.length ? licitsP[0].price : p.price;
    return {
      id: p.id, name: p.name, unit: p.unit, category: p.category, origin: p.origin,
      isStockable: p.isStockable, approvedBrand: p.approvedBrand,
      licitName: licitsP.length ? licitsP[0].licitName : null,
      suppliers: licitsP.map((l) => l.supplier),
      price: priceRef,
      balance: p.isStockable
        ? (layers.get(p.id)?.available ?? 0)
        : licitTotal(p.id),
    };
  });

  const weekEntries = await db.weekEntry.findMany({ where: { weekId } });

  if (matrix) {
    // grade: todas as escolas lado a lado — 1ª e 2ª digitação + estado da conferência
    const schools = await db.school.findMany({ where: { active: true }, orderBy: { name: "asc" } });
    const cells: Record<string, Record<string, number>> = {};
    const cells2: Record<string, Record<string, number>> = {};
    const checkMeta: Record<string, { checkedAt: string | null; checkedBy: string | null }> = {};
    for (const s of schools) checkMeta[s.id] = { checkedAt: null, checkedBy: null };
    for (const e of weekEntries) {
      (cells[e.schoolId] ??= {})[e.productId] = e.quantity;
      if (e.quantity2 !== null && e.quantity2 !== undefined) {
        (cells2[e.schoolId] ??= {})[e.productId] = e.quantity2;
      }
      const m = checkMeta[e.schoolId];
      if (e.checkedAt && (!m.checkedAt || e.checkedAt > new Date(m.checkedAt))) {
        checkMeta[e.schoolId] = { checkedAt: e.checkedAt.toISOString(), checkedBy: e.checkedBy };
      }
    }
    return NextResponse.json({
      week: { id: week.id, label: `Semana ${week.startDate.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" })}`, status: week.status },
      products: productInfo, schools, cells, cells2, checkMeta,
    }, { headers: NO_STORE });
  }

  if (schoolId) {
    const mine = weekEntries.filter((e) => e.schoolId === schoolId);
    const entries: Record<string, { quantity: number; createdBy: string }> = {};
    for (const e of mine) {
      const u = await db.user.findUnique({ where: { id: e.createdBy } });
      entries[e.productId] = { quantity: e.quantity, createdBy: u?.name ?? "?" };
    }
    const school = await db.school.findUnique({ where: { id: schoolId } });
    return NextResponse.json({
      week: { id: week.id, label: `Semana ${week.startDate.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" })}`, status: week.status },
      school, products: productInfo, entries,
    }, { headers: NO_STORE });
  }

  return NextResponse.json({ products: productInfo, total: weekEntries.length }, { headers: NO_STORE });
}

// POST — 1ª digitação (upsert de UM item) | check (2ª digitação cega) | resolve
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const body = await req.json() as {
    action?: string; weekId?: string; schoolId?: string; productId?: string;
    quantity?: number; values?: Record<string, number>; fixes?: { productId: string; final: number }[];
  };

  // ── 2ª digitação cega: entrega de UMA escola inteira ────────────────────────
  if (body.action === "check" && body.weekId && body.schoolId && body.values) {
    const week = await db.week.findUnique({ where: { id: body.weekId } });
    if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    if (week.status !== "ABERTA") {
      return NextResponse.json({ error: "Semana fechada — a conferência cega só acontece com a semana aberta" }, { status: 409 });
    }
    const school = await db.school.findUnique({ where: { id: body.schoolId } });
    if (!school) return NextResponse.json({ error: "Escola inexistente" }, { status: 404 });

    const rows = await db.weekEntry.findMany({ where: { weekId: body.weekId, schoolId: body.schoolId } });
    const byProduct = new Map(rows.map((r) => [r.productId, r]));
    const now = new Date();
    const typed = Object.entries(body.values).filter(([, v]) => Number.isFinite(v) && v > 0) as [string, number][];

    // meta de TODOS os produtos envolvidos (digitados + linhas existentes)
    const allIds = [...new Set([...typed.map(([pid]) => pid), ...rows.map((r) => r.productId)])];
    const known = allIds.length
      ? await db.product.findMany({ where: { id: { in: allIds } }, select: { id: true, name: true, unit: true } })
      : [];
    const meta = new Map(known.map((p) => [p.id, p]));
    const prodName = (pid: string) => meta.get(pid)?.name ?? "—";
    const prodUnit = (pid: string) => meta.get(pid)?.unit ?? "";

    if (typed.length > 0) {
      // todo id envolvido precisa existir (digitados E linhas já gravadas)
      const knownIds = new Set(known.map((p) => p.id));
      if (allIds.some((id) => !knownIds.has(id))) {
        return NextResponse.json({ error: "Produto inexistente na conferência" }, { status: 422 });
      }

      // itens digitados que NÃO existem na 1ª digitação → cria com quantity 0 (divergência "só na 2ª")
      for (const [pid, v] of typed) {
        if (!byProduct.has(pid)) {
          const created = await db.weekEntry.create({
            data: {
              weekId: body.weekId, schoolId: body.schoolId, productId: pid,
              quantity: 0, quantity2: v, checkedBy: me.name, checkedAt: now, createdBy: me.name,
            },
          });
          byProduct.set(pid, created);
        }
      }
      // resultado por item
      const conferidos: { productId: string; name: string }[] = [];
      const divergentes: { productId: string; name: string; unit: string; q1: number; q2: number }[] = [];
      for (const [pid, v] of typed) {
        const row = byProduct.get(pid)!;
        if (Math.abs(row.quantity - v) < 0.001) {
          conferidos.push({ productId: pid, name: prodName(pid) });
          await db.weekEntry.update({ where: { id: row.id }, data: { quantity2: v, checkedBy: me.name, checkedAt: now } });
        } else {
          divergentes.push({ productId: pid, name: prodName(pid), unit: prodUnit(pid), q1: row.quantity, q2: v });
          await db.weekEntry.update({ where: { id: row.id }, data: { quantity2: v, checkedBy: me.name, checkedAt: now } });
        }
      }
      // itens da 1ª digitação que ficaram de fora da 2ª → volta a "não conferido"
      const typedIds = new Set(typed.map(([pid]) => pid));
      const faltaram: { productId: string; name: string; unit: string; q1: number }[] = [];
      for (const row of rows) {
        if (!typedIds.has(row.productId) && row.quantity > 0) {
          faltaram.push({ productId: row.productId, name: prodName(row.productId), unit: prodUnit(row.productId), q1: row.quantity });
          await db.weekEntry.update({ where: { id: row.id }, data: { quantity2: null, checkedBy: null, checkedAt: null } });
        } else if (!typedIds.has(row.productId) && row.quantity === 0) {
          // resíduo de conferência antiga sem valor → limpa
          await db.weekEntry.delete({ where: { id: row.id } }).catch(() => void 0);
        }
      }

      await sign({
        userId: me.id, userName: me.name, action: "CONFERIR", entity: "lancamento",
        entityId: `${body.weekId}:${body.schoolId}`,
        detail: { escola: school.name, conferidos: conferidos.length, divergentes: divergentes.length, faltaram: faltaram.length },
      });
      return NextResponse.json({ ok: true, conferidos: conferidos.length, divergentes, faltaram });
    }

    // nada digitado (v0.6.1): zera a conferência da escola, mas NUNCA devolve
    // "tudo certo" — todo item da 1ª digitação volta como "não digitado na 2ª",
    // senão a tela mostra "Tudo confere" para uma conferência que não houve
    const faltaramVazios: { productId: string; name: string; unit: string; q1: number }[] = [];
    for (const row of rows) {
      if (row.quantity > 0) {
        faltaramVazios.push({
          productId: row.productId, name: prodName(row.productId), unit: prodUnit(row.productId), q1: row.quantity,
        });
        await db.weekEntry.update({ where: { id: row.id }, data: { quantity2: null, checkedBy: null, checkedAt: null } });
      } else {
        // resíduo de conferência antiga sem valor → limpa
        await db.weekEntry.delete({ where: { id: row.id } }).catch(() => void 0);
      }
    }
    await sign({
      userId: me.id, userName: me.name, action: "CONFERIR", entity: "lancamento",
      entityId: `${body.weekId}:${body.schoolId}`,
      detail: { escola: school.name, conferidos: 0, divergentes: 0, faltaram: faltaramVazios.length, vazio: true },
    });
    return NextResponse.json({ ok: true, conferidos: 0, divergentes: [], faltaram: faltaramVazios });
  }

  // ── resolução das divergências: valor final por item ────────────────────────
  if (body.action === "resolve" && body.weekId && body.schoolId && body.fixes) {
    const week = await db.week.findUnique({ where: { id: body.weekId } });
    if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
    if (week.status !== "ABERTA") {
      return NextResponse.json({ error: "Semana fechada — reabra para corrigir (ou use lançamento extra)" }, { status: 409 });
    }
    const school = await db.school.findUnique({ where: { id: body.schoolId } });
    if (!school) return NextResponse.json({ error: "Escola inexistente" }, { status: 404 });

    const now = new Date();
    let applied = 0;
    let removed = 0;
    for (const f of body.fixes) {
      const final = Number(f.final);
      if (!Number.isFinite(final) || final < 0) continue;
      const row = await db.weekEntry.findUnique({
        where: { weekId_schoolId_productId: { weekId: body.weekId, schoolId: body.schoolId, productId: f.productId } },
      });
      if (!row) continue;
      if (final === 0) {
        await db.weekEntry.delete({ where: { id: row.id } });
        removed++;
      } else {
        await db.weekEntry.update({
          where: { id: row.id },
          data: { quantity: final, quantity2: final, updatedBy: me.name, checkedBy: me.name, checkedAt: now },
        });
        applied++;
      }
    }
    await sign({
      userId: me.id, userName: me.name, action: "RESOLVER_CONFERENCIA", entity: "lancamento",
      entityId: `${body.weekId}:${body.schoolId}`,
      detail: { escola: school.name, aplicados: applied, removidos: removed },
    });
    return NextResponse.json({ ok: true, applied, removed });
  }

  // ── 1ª digitação: upsert de UM item (auto-save ao sair do campo) ───────────
  if (!body?.weekId || !body?.schoolId || !body?.productId) {
    return NextResponse.json({ error: "weekId, schoolId e productId obrigatórios" }, { status: 400 });
  }
  const week = await db.week.findUnique({ where: { id: body.weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });
  if (week.status !== "ABERTA") {
    return NextResponse.json({ error: "Semana fechada — reabra para editar (ou use lançamento extra)" }, { status: 409 });
  }
  const q = Number(body.quantity);
  if (!Number.isFinite(q) || q < 0) return NextResponse.json({ error: "Quantidade inválida" }, { status: 422 });

  if (q === 0) {
    await db.weekEntry.deleteMany({ where: { weekId: body.weekId, schoolId: body.schoolId, productId: body.productId } });
    return NextResponse.json({ ok: true, deleted: true });
  }

  const existing = await db.weekEntry.findUnique({
    where: { weekId_schoolId_productId: { weekId: body.weekId, schoolId: body.schoolId, productId: body.productId } },
  });
  if (existing) {
    // editar a 1ª digitação invalida a conferência daquele item
    await db.weekEntry.update({
      where: { id: existing.id },
      data: {
        quantity: q, updatedBy: me.name,
        ...(existing.quantity !== q ? { quantity2: null, checkedBy: null, checkedAt: null } : {}),
      },
    });
  } else {
    await db.weekEntry.create({
      data: { weekId: body.weekId, schoolId: body.schoolId, productId: body.productId, quantity: q, createdBy: me.name },
    });
  }
  return NextResponse.json({ ok: true, quantity: q });
}
