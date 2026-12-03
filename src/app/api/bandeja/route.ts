import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { WEEK_LABEL, fmtBR } from "@/lib/calendar";
import { licitPrice, plainPrice } from "@/lib/pricing";

// /api/bandeja — v0.28: envia os pedidos PERECÍVEIS da semana (distribuição
// fechada, ENVIADA) para a "bandeja" do sistema de contratos, que propõe os
// empenhos e espera a confirmação do auxiliar. Antes disso o auxiliar digitava
// tudo no Betha primeiro (que escolhe empenho mal) e importava o SF por IA no
// contratos — o fluxo agora nasce no controle e o Betha vira o último passo.
//
// POR QUE ESCRITA DIRETA NO public AQUI (única exceção do invariante
// "contratos é lido, nunca escrito"): a tabela public.bandeja_pedidos é uma
// PONTE projetada para isso — o papel controle_app só tem INSERT/UPDATE/SELECT
// NELA (SQL do scripts/bandeja-pedidos.sql). Nenhuma tabela de negócio do
// contratos é tocada; o débito de saldo continua acontecendo SOMENTE lá, na
// confirmação humana, pela transação própria do POST /orders deles.
//
// O que vai: para cada fornecedor da MAIOR versão dos pedidos da semana
// (mesma regra do impresso), os itens de produto NÃO estocável (perecível =
// entrega direta às escolas — pedidos extras do CD são estocáveis e ficam
// fora por natureza). O contratos casa fornecedor→contrato e produto→item
// licitado pelo MESMO casamento do sync-saldos (norm + licitName).
//
// O que NÃO vai: preço é estimativa — lá quem manda é o preço do empenho
// (fonte da verdade); divergência aparece na bandeja como alerta.
//
// Idempotência: chave weekId:supplierId:versão. Re-envio sobrescreve só
// PENDENTE; se essa versão já foi CONFIRMADA lá, é ignorada; se saiu REV
// nova, as versões antigas pendentes viram SUPERADO e a bandeja avisa que
// existe pedido confirmado anterior.
//
// v0.56 — RECUSADO LÁ não é mais beco sem saída. Antes, um fornecedor cuja
// versão vigente tinha sido recusada no contratos nunca mais saía daqui
// ("versão N já recusada lá — nada alterado"), e a única saída era
// redistribuir só para gerar uma versão nova. Agora o envio comum continua
// SEM tocar no recusado, mas o devolve em `recusados` (com o motivo); a tela
// avisa e, com confirmação, reenvia com reenviarRecusados: true — a linha
// volta a PENDENTE com os itens/total desta versão e o motivo da recusa é
// limpo. CONFIRMADO segue intocável (lá já virou empenho).
//
// ROTAS:
//   GET  ?weekId= — chip de status do impressos (contagens por situação + a
//                   situação de cada fornecedor, com o motivo da recusa)
//   POST {weekId, reenviarRecusados?} — envia (Adm ou Nutricionista; semana ENVIADA)
const NO_STORE = { "Cache-Control": "no-store" };

interface BandejaItem {
  licitName: string; // nome cru que casa no contratos (licitName ou nome do produto)
  productName: string;
  unit: string;
  quantity: number;
  estimatedPrice: number;
}

// v0.44 — a leitura tolera SÓ "a tabela ainda não existe no Supabase" (o
// SQL da ponte pode não ter rodado ainda — o chip do impressos mostra nada).
// Qualquer OUTRO erro (banco fora do ar, permissão, SQL) agora PROPAGA: um
// catch-cego devolvia [] e o chip dizia "nada enviado" com o banco caído.
const isMissingTable = (e: unknown): boolean => {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.includes("does not exist") || msg.includes("não existe");
};
async function bandejaRows(weekId: string): Promise<{ semana: string; version: number; status: string; total: number; reason: string | null }[]> {
  try {
    return await db.$queryRaw<{ semana: string; version: number; status: string; total: number; reason: string | null }[]>`
      SELECT supplier_name AS semana, version, status, estimated_total AS total, reject_reason AS reason
      FROM public.bandeja_pedidos
      WHERE week_id = ${weekId}
    `;
  } catch (e) {
    if (isMissingTable(e)) return [];
    throw e;
  }
}

export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401, headers: NO_STORE });
  const weekId = new URL(req.url).searchParams.get("weekId") ?? "";
  if (!weekId) return NextResponse.json({ counts: { pendentes: 0, confirmados: 0, rejeitados: 0 }, suppliers: [] }, { headers: NO_STORE });

  const rows = await bandejaRows(weekId);
  // por fornecedor vale a linha da MAIOR versão (uma REV nova fala por ele)
  // v0.56 — a linha traz o motivo da recusa: o impressos avisa ANTES de
  // reenviar um pedido que o contratos recusou
  const latest = new Map<string, { fornecedor: string; status: string; version: number; reason: string | null }>();
  for (const r of rows) {
    const cur = latest.get(r.semana);
    if (!cur || r.version > cur.version) {
      latest.set(r.semana, { fornecedor: r.semana, status: r.status, version: r.version, reason: r.reason || null });
    }
  }
  let pendentes = 0, confirmados = 0, rejeitados = 0;
  for (const s of latest.values()) {
    if (s.status === "PENDENTE") pendentes++;
    else if (s.status === "CONFIRMADO") confirmados++;
    else if (s.status === "REJEITADO") rejeitados++;
  }
  return NextResponse.json({ counts: { pendentes, confirmados, rejeitados }, suppliers: [...latest.values()] }, { headers: NO_STORE });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403, headers: NO_STORE });

  // v0.56 — reenviarRecusados: true reabre na bandeja os fornecedores cuja
  // versão vigente foi RECUSADA lá. Sem a marca, recusado não é tocado e
  // volta na resposta em `recusados` para a tela avisar.
  let body: { weekId?: string; reenviarRecusados?: boolean };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Corpo inválido" }, { status: 400, headers: NO_STORE }); }
  // v0.6.9 — corpo null e weekId não-texto respondem 400 (era 500)
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Corpo inválido" }, { status: 400, headers: NO_STORE });
  const weekId = typeof body.weekId === "string" ? body.weekId : "";
  const reenviar = body.reenviarRecusados === true;
  if (!weekId) return NextResponse.json({ error: "weekId é obrigatório" }, { status: 400, headers: NO_STORE });

  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) return NextResponse.json({ error: "Semana inexistente" }, { status: 404, headers: NO_STORE });
  // o envio nasce do ESTADO CONGELADO da distribuição — reaberta, nada de enviar
  // (reabrir + redistribuir = REV = re-enviar depois, a chave cuida de substituir)
  if (week.status !== "ENVIADA") {
    return NextResponse.json(
      { error: "Só envio pedidos de semana ENVIADA — distribua a semana primeiro." },
      { status: 422, headers: NO_STORE },
    );
  }

  // mesma base do impresso: pedidos semanais, MAIOR versão por fornecedor
  const orders = await db.supplierOrder.findMany({
    where: { weekId, isExtra: false },
    include: { supplier: true },
    orderBy: { version: "asc" },
  });
  if (orders.length === 0) {
    return NextResponse.json({ error: "Esta semana não tem pedidos gerados — distribua a semana primeiro." }, { status: 422, headers: NO_STORE });
  }
  const currentBySupplier = new Map<string, typeof orders[number]>();
  for (const o of orders) {
    const cur = currentBySupplier.get(o.supplierId);
    if (!cur || o.version > cur.version) currentBySupplier.set(o.supplierId, o);
  }
  const currentOrders = [...currentBySupplier.values()];

  const items = await db.supplierOrderItem.findMany({
    where: { orderId: { in: currentOrders.map((o) => o.id) } },
  });
  const itemsByOrder = new Map<string, typeof items>();
  for (const i of items) {
    const arr = itemsByOrder.get(i.orderId) ?? [];
    arr.push(i);
    itemsByOrder.set(i.orderId, arr);
  }
  const [products, licits] = await Promise.all([
    db.product.findMany({ where: { id: { in: [...new Set(items.map((i) => i.productId))] } } }),
    db.licitation.findMany({
      where: { productId: { in: [...new Set(items.map((i) => i.productId))] }, active: true },
      // v0.44 — price2 junto: a estimativa usa o preço DO SEMESTRE da
      // semana (receita única do pricing.ts, igual ao pedido impresso)
      select: { supplierId: true, productId: true, licitName: true, price: true, price2: true },
    }),
  ]);
  const prodById = new Map(products.map((p) => [p.id, p]));
  const licitBy = new Map(licits.map((l) => [`${l.supplierId}|${l.productId}`, l]));

  const label = WEEK_LABEL(new Date(week.startDate));
  const delivery = week.deliveryDate ? new Date(week.deliveryDate) : null;
  const r2 = (n: number) => Math.round(n * 100) / 100;

  let estocaveisIgnorados = 0;
  const enviados: { fornecedor: string; itens: number; total: number; situacao: string }[] = [];
  const pendentes: { chave: string; supplierId: string; supplierName: string; version: number; payload: BandejaItem[]; total: number }[] = [];
  // v0.56 — recusa lá: `recusados` são os que NÃO foram reenviados (a tela
  // avisa e pede confirmação); `reenviados`, os que voltaram a PENDENTE
  const recusados: { fornecedor: string; motivo: string | null; version: number; itens: number; total: number }[] = [];
  const reenviados: string[] = [];

  for (const o of currentOrders) {
    const byProduct = new Map<string, number>();
    for (const i of itemsByOrder.get(o.id) ?? []) {
      byProduct.set(i.productId, (byProduct.get(i.productId) ?? 0) + i.quantity);
    }
    const payload: BandejaItem[] = [];
    let total = 0;
    for (const [pid, qty] of [...byProduct.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const p = prodById.get(pid);
      // só perecíveis: estocável é compra direta/CD e não sai para a bandeja
      if (!p || p.isStockable || !p.active) { estocaveisIgnorados += 1; continue; }
      const licit = licitBy.get(`${o.supplierId}|${pid}`);
      // preço DO PRÓPRIO fornecedor no semestre da semana (v0.44 — antes
      // sempre o do 1º sem; Decimal vira number na borda)
      const price = licit ? licitPrice(plainPrice(licit), week.semester) : 0;
      payload.push({
        licitName: licit?.licitName ?? p.name,
        productName: p.name,
        unit: p.unit || "un",
        quantity: r2(qty),
        estimatedPrice: r2(price),
      });
      total += price * qty;
    }
    if (payload.length === 0) {
      enviados.push({ fornecedor: o.supplier.name, itens: 0, total: 0, situacao: "nada a enviar — só produtos estocáveis (não perecíveis)" });
      continue;
    }
    pendentes.push({
      chave: `${weekId}:${o.supplierId}:${o.version}`,
      supplierId: o.supplierId, supplierName: o.supplier.name,
      version: o.version, payload, total: r2(total),
    });
  }

  // v0.49 — a corrida de envio é UMA transação: antes cada fornecedor gravava
  // por conta própria (SELECT + INSERT/UPDATE + varredura SUPERADO + varredura
  // de fantasmas) — queda no meio deixava a bandeja pela metade (uns
  // enviados, outros não, fantasma pendente). Os INSERTs têm ON CONFLICT e o
  // envio é idempotente: re-enviar refaz o estado — agora de forma atômica.
  // v0.54 — a transação inteira é cercada: se a tabela da ponte ainda não
  // existe no contratos (SQL da ponte não rodado), o envio devolve aviso
  // amigável em vez de 500 cru — o mesmo isMissingTable que o SELECT do
  // chip já tratava, agora cobrindo INSERT/UPDATE também.
  try {
  await db.$transaction(async (tx) => {
    for (const p of pendentes) {
      // essa versão já virou pedido lá? então esta corrida é re-envio velho — não mexe
      const existing = await tx.$queryRaw<{ status: string; reason: string | null }[]>`
        SELECT status, reject_reason AS reason FROM public.bandeja_pedidos WHERE chave_externa = ${p.chave}
      `.catch((e: unknown) => (isMissingTable(e) ? [] as { status: string; reason: string | null }[] : Promise.reject(e)));
      const cur = existing[0];
      if (cur?.status === "CONFIRMADO") {
        // lá já virou empenho com a confirmação do auxiliar: não se reabre
        enviados.push({ fornecedor: p.supplierName, itens: p.payload.length, total: p.total, situacao: `versão ${p.version} já confirmada lá — nada alterado` });
        continue;
      }
      // v0.56 — recusado lá SEM a marca de reenvio: fica como está e volta em
      // `recusados` para a tela avisar (com o motivo) e pedir confirmação
      if (cur?.status === "REJEITADO" && !reenviar) {
        recusados.push({ fornecedor: p.supplierName, motivo: cur.reason || null, version: p.version, itens: p.payload.length, total: p.total });
        enviados.push({ fornecedor: p.supplierName, itens: p.payload.length, total: p.total, situacao: `versão ${p.version} recusada lá — não reenviada (aguarda confirmação)` });
        continue;
      }
      if (cur && (cur.status === "PENDENTE" || cur.status === "REJEITADO")) {
        // v0.56 — REJEITADO só chega aqui com a marca: a linha volta a
        // PENDENTE com os itens/total desta versão e o motivo da recusa é
        // limpo (reject_reason é nullable no DDL da ponte — conferido em
        // scripts/bandeja-pedidos.sql e na migration do contratos). O WHERE
        // repete o status LIDO: se o contratos mudou a linha no meio do
        // caminho, nada é reescrito.
        const reabrindo = cur.status === "REJEITADO";
        await tx.$executeRaw`
          UPDATE public.bandeja_pedidos
          SET supplier_name = ${p.supplierName}, week_label = ${label}, semana_referencia = ${label},
              delivery_date = ${delivery ? delivery.toISOString().slice(0, 10) : null}::date,
              items = ${JSON.stringify(p.payload)}::jsonb, estimated_total = ${p.total},
              status = 'PENDENTE',
              ${reabrindo ? Prisma.sql`reject_reason = NULL,` : Prisma.empty}
              updated_at = now()
          WHERE chave_externa = ${p.chave} AND status = ${cur.status}
        `;
        if (reabrindo) reenviados.push(p.supplierName);
      } else {
        await tx.$executeRaw`
          INSERT INTO public.bandeja_pedidos
            (chave_externa, week_id, supplier_id, supplier_name, week_label, semana_referencia,
             delivery_date, version, items, estimated_total, status)
          VALUES (${p.chave}, ${weekId}, ${p.supplierId}, ${p.supplierName}, ${label}, ${label},
                  ${delivery ? delivery.toISOString().slice(0, 10) : null}::date,
                  ${p.version}, ${JSON.stringify(p.payload)}::jsonb, ${p.total}, 'PENDENTE')
          ON CONFLICT (chave_externa) DO UPDATE SET
            supplier_name = EXCLUDED.supplier_name, week_label = EXCLUDED.week_label,
            semana_referencia = EXCLUDED.semana_referencia, delivery_date = EXCLUDED.delivery_date,
            items = EXCLUDED.items, estimated_total = EXCLUDED.estimated_total,
            status = 'PENDENTE', reject_reason = NULL, updated_at = now()
          WHERE public.bandeja_pedidos.status IN (${Prisma.join(reenviar ? ["PENDENTE", "SUPERADO", "REJEITADO"] : ["PENDENTE", "SUPERADO"])})
        `;
      }
      // versões antigas pendentes do mesmo fornecedor/semana saem de cena (a
      // bandeja mostra a atual; confirmadas ficam como histórico)
      await tx.$executeRaw`
        UPDATE public.bandeja_pedidos SET status = 'SUPERADO', updated_at = now()
        WHERE week_id = ${weekId} AND supplier_id = ${p.supplierId}
          AND status = 'PENDENTE' AND chave_externa <> ${p.chave}
      `;
      enviados.push({
        fornecedor: p.supplierName, itens: p.payload.length, total: p.total,
        situacao: cur?.status === "REJEITADO"
          ? `versão ${p.version} reenviada — estava recusada lá e voltou a pendente`
          : `versão ${p.version} na bandeja${cur?.status === "SUPERADO" ? " (reativada)" : ""}`,
      });
    }

    // v0.42 — fornecedor que SAIU da redistribuição não pode ficar com pedido
    // fantasma PENDENTE na bandeja: a v0.29 apaga o pedido dele aqui, mas a
    // linha antiga continuava lá esperando confirmação (e o auxiliar podia
    // confirmar um pedido que não existe mais). PENDENTE de fornecedor fora do
    // plano atual vira SUPERADO — confirmadas ficam como histórico.
    const keep = pendentes.map((p) => p.supplierId);
    if (keep.length > 0) {
      await tx.$executeRaw`
        UPDATE public.bandeja_pedidos SET status = 'SUPERADO', updated_at = now()
        WHERE week_id = ${weekId} AND status = 'PENDENTE'
          AND supplier_id NOT IN (${Prisma.join(keep)})
      `;
    } else {
      await tx.$executeRaw`
        UPDATE public.bandeja_pedidos SET status = 'SUPERADO', updated_at = now()
        WHERE week_id = ${weekId} AND status = 'PENDENTE'
      `;
    }
  }, { timeout: 30000, maxWait: 15000 });
  } catch (e) {
    if (isMissingTable(e)) {
      return NextResponse.json(
        { error: "A tabela da bandeja ainda não existe no sistema do contratos — rode o SQL da ponte e tente enviar de novo." },
        { status: 409, headers: NO_STORE },
      );
    }
    throw e;
  }

  await sign({
    userId: me.id, userName: me.name, action: "SEND_BANDEJA", entity: "bandeja",
    detail: {
      semana: label, entrega: delivery ? fmtBR(delivery) : null,
      fornecedores: pendentes.length, itens: pendentes.reduce((s, p) => s + p.payload.length, 0),
      estocaveisIgnorados,
      // v0.56 — só entram quando houve recusa nesta semana
      ...(reenviados.length > 0 ? { reenviados } : {}),
      ...(recusados.length > 0 ? { recusadosNaoEnviados: recusados.map((r) => r.fornecedor) } : {}),
    },
  });

  return NextResponse.json({
    ok: true, semana: label, entrega: delivery ? fmtBR(delivery) : null,
    enviados, estocaveisIgnorados,
    // v0.56 — recusados (não reenviados) e reenviados: a tela monta o aviso
    recusados, reenviados,
  }, { headers: NO_STORE });
}
