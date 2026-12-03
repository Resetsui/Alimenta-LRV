import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { norm } from "@/lib/slug";
import { stockLayers } from "@/lib/estoque";
import { lerIgnorados, desIgnorarDoContrato, ignorarDoContrato } from "@/lib/contract-ignorados";
import { mesclarProdutos } from "@/lib/mescla";

// /api/vinculos — v0.66: AUDITORIA AO VIVO dos vínculos produto × contrato.
//
// A pergunta do gestor depois das primeiras semanas de operação: "como eu sei
// que a Abobrinha é o item do contrato se eu já renomeei e troquei a
// categoria?" — e "o gás do meu estoque e o gás do contrato estão os dois
// ativos, qual dos dois vale?". Esta rota responde em uma tela:
//
//   · links       — todo vínculo ativo com o nome cru que CASA no contratos
//                   (o DE_PARA), o fornecedor, o saldo e SE o saldo veio da
//                   última sincronização ou está congelado. v0.6.8: para CD o
//                   vínculo é NORMAL (é por ele que a entrega sinalizada LÁ
//                   casa aqui) e o saldo mostrado é o FÍSICO (`fisico`) — o
//                   saldo do contrato não é gravado em CD (sync v0.6.8).
//   · semVinculo  — produtos ativos SEM licitação ativa. Perecível aqui é
//                   risco: se for pedido, a bandeja sai com o nome do produto
//                   e pode não casar lá (SEM_EMPENHO bloqueia a confirmação).
//                   CD sem vínculo é comum (compra/estoque próprio) — a ponte
//                   do recebimento ainda casa pelo nome.
//   · duplicatas  — pares de produtos ATIVOS que parecem o mesmo item: mesmo
//                   nome normalizado, um nome contém o outro (≥8 letras), mesmo
//                   NOME BASE sem embalagem (v0.6.8: "Azeite de dendê (200ml)"
//                   × "AZEITE DE DENDÊ EXTRAVIRGEM") ou compartilham um
//                   identificador ÚNICO com número. É a lista onde o gestor
//                   decide: MESCLAR (v0.6.8 — fica um produto só com o vínculo),
//                   inativar ou confirmar que estão certos.
//   · ignorados   — v0.6.8: itens do contratos que o gestor tirou do catálogo
//                   (Setting contratoIgnorados) — a sync não os recria; dá
//                   para reverter aqui.
//
// A noção de "mesmo nome" é a MESMA função norm() da lib/slug — a que o
// sync-saldos usa para casar. Sem isso a tela apontaria duplicata que o sync
// considera distinta (ou vice-versa).
//
// O estado "foraSync" lê o relatório da última sincronização (Setting
// saldoSync.semSaldoNoContratos — o mesmo levantamento que a sync já faz).
//
// ROTAS:
//   GET  — { lastSync, stats, links, semVinculo, duplicatas, duplicatasOk,
//           ignorados } (Adm ou Nutricionista). duplicatas = pares pendentes de
//           olho; duplicatasOk = pares confirmados ("está correto, não é
//           duplicata" — o caso Coxa e sobrecoxa vs S/ osso) até o gestor
//           reabrir. Guarda: Setting "dupOk", chaves "idMenor|idMaior".
//   POST — { acao, a, b }:
//            confirmarPar | reabrirPar — opinião do gestor (auditoria); nada muda
//            mesclar      — a = MANTER, b = REMOVER (lib/mescla)
//            desIgnorar   — a = nome normalizado; o item do contratos volta na sync
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403, headers: NO_STORE });

  const agora = new Date();
  const [produtos, licits, semanas, syncRow, dupOkRow, ignorados] = await Promise.all([
    db.product.findMany({ where: { active: true }, select: { id: true, name: true, unit: true, category: true, isStockable: true } }),
    db.licitation.findMany({
      where: { active: true, product: { active: true } },
      include: {
        supplier: { select: { id: true, name: true, isAF: true } },
        product: { select: { id: true, name: true, unit: true, category: true, isStockable: true } },
      },
    }),
    // "em uso" = apareceu em pedido de fornecedor nas últimas 8 semanas já
    // vividas (o calendário traz semanas futuras pré-criadas — filtrar)
    db.week.findMany({ where: { startDate: { lte: agora } }, orderBy: { startDate: "desc" }, take: 8, select: { id: true } }),
    db.setting.findUnique({ where: { key: "saldoSync" } }),
    // v0.6.7 — pares que o gestor confirmou como "está correto"
    db.setting.findUnique({ where: { key: "dupOk" } }),
    // v0.6.8 — itens do contratos excluídos de propósito
    lerIgnorados(),
  ]);
  const weekIds = semanas.map((w) => w.id);
  const emUsoIds = new Set(
    weekIds.length === 0
      ? []
      : (await db.supplierOrderItem.findMany({
          where: { order: { weekId: { in: weekIds } } },
          select: { productId: true },
          distinct: ["productId"],
        })).map((i) => i.productId),
  );
  // v0.6.8 — estoque físico dos CD (mesmo motor do painel de estoque): é este
  // o saldo que vale para CD, nunca o do contrato
  const camadas = await stockLayers(produtos.filter((p) => p.isStockable).map((p) => p.id));

  // relatório da última sincronização → mapa "produto|fornecedor" que NÃO veio
  // do contratos na última corrida (saldo congelado)
  let lastSync: Record<string, unknown> | null = null;
  if (syncRow) {
    try { lastSync = JSON.parse(syncRow.value); } catch { /* valor corrompido — segue sem selo */ }
  }
  const foraDoContratos = new Set<string>();
  for (const e of ((lastSync?.semSaldoNoContratos as string[] | undefined) ?? [])) {
    const [prod, forn] = String(e).split(" — ");
    if (prod && forn) foraDoContratos.add(`${norm(prod)}|${norm(forn)}`);
  }

  const n2 = (v: unknown) => (typeof v === "number" ? v : Number(v)) || 0;
  const links = licits
    .map((l) => ({
      licitId: l.id,
      productId: l.productId,
      productName: l.product.name,
      unit: l.product.unit,
      category: l.product.category,
      isStockable: l.product.isStockable,
      supplierId: l.supplierId,
      supplierName: l.supplier.name,
      isAF: l.supplier.isAF,
      licitName: l.licitName, // null = casa pelo nome do produto (renomear quebra)
      balance: n2(l.balance),
      balanceMoney: l.balanceMoney == null ? null : Number(l.balanceMoney),
      balanceTotal: l.balanceTotal, // teto licitado
      price: Number(l.price),
      emUso: emUsoIds.has(l.productId),
      foraSync: foraDoContratos.has(`${norm(l.product.name)}|${norm(l.supplier.name)}`),
      // v0.6.8 — CD: estoque físico (o saldo que vale); perecível: null
      fisico: l.product.isStockable ? (camadas.get(l.product.id)?.physical ?? 0) : null,
    }))
    .sort((a, b) =>
      a.productName.localeCompare(b.productName, "pt-BR") || a.supplierName.localeCompare(b.supplierName, "pt-BR"));

  const linkedIds = new Set(links.map((l) => l.productId));
  const semVinculo = produtos
    .filter((p) => !linkedIds.has(p.id))
    .map((p) => ({
      productId: p.id,
      productName: p.name,
      unit: p.unit,
      category: p.category,
      isStockable: p.isStockable,
      emUso: emUsoIds.has(p.id),
      fisico: p.isStockable ? (camadas.get(p.id)?.physical ?? 0) : null,
    }))
    // risco primeiro: perecível em uso > perecível > CD (normal)
    .sort((a, b) =>
      Number(a.isStockable) - Number(b.isStockable) ||
      Number(b.emUso) - Number(a.emUso) ||
      a.productName.localeCompare(b.productName, "pt-BR"));

  // ── duplicatas prováveis entre produtos ativos ────────────────────────────
  // token "identificador" = pedaço do nome com número que NÃO é tamanho de
  // embalagem ("p45", "13", "50%" — código real do item; "500g", "1,7kg" são
  // coincidência de pacote e NÃO contam). Só interessa o token ÚNICO:
  // compartilhado por EXATAMENTE 2 produtos ativos.
  const ehTamanho = (t: string) => /^\d+[,.]?\d*(g|kg|ml|l|gr|grs|un|dz|cx|pct)$/.test(t);
  // o contratos escreve "10 KG" com espaço — colo "10kg" para o tamanho valer
  const colarTamanhos = (n: string) => n.replace(/(\d)\s+(g|kg|ml|l|gr|grs|un|dz|cx|pct)\b/g, "$1$2");
  const tokenForte = (t: string) =>
    t.length >= 2 && /\d/.test(t) && (t.endsWith("%") || (/[a-z]/.test(t) && !ehTamanho(t)));
  // v0.6.8 — NOME BASE: o nome sem embalagem/tamanho ("200ml", "(500g)",
  // "frasco"…) e sem ligadores ("de", "e"). Dois produtos com o mesmo nome
  // base — um com sobra de qualidade/marca — são o mesmo item: é o caso do
  // gestor, "Azeite de dendê (200ml)" × "AZEITE DE DENDÊ EXTRAVIRGEM", que
  // nenhuma das réguas acima enxergava. Tamanhos DIFERENTES nos dois lados
  // (balde de 5kg × balde de 10kg) continuam sendo itens distintos.
  const EMBALAGEM = new Set(["frasco", "pacote", "pct", "caixa", "cx", "un", "unid", "unidade", "kg", "g", "ml", "l", "gr", "grs", "dz", "duzia", "balde", "saco", "saquinho", "barra", "litro", "litros", "folha", "folhas", "fatia", "fatias", "porcao", "emb", "embalagem"]);
  const LIGADOR = new Set(["de", "da", "do", "das", "dos", "e", "em", "ao", "a", "o", "os", "as"]);
  const tokensBase = (name: string) => colarTamanhos(norm(name)).split(" ").filter((t) => t && !ehTamanho(t) && !EMBALAGEM.has(t));
  const tamanhos = (name: string) => colarTamanhos(norm(name)).split(" ").filter(ehTamanho).sort().join(" ");
  const mesmoNomeBase = (a: string, b: string) => {
    const ta = tokensBase(a), tb = tokensBase(b);
    const [curto, longo] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
    if (curto.filter((t) => !LIGADOR.has(t)).length < 2) return false; // "sal de" não prova nada
    if (!curto.every((t) => longo.includes(t))) return false;
    // o tamanho só separa os dois quando os dois lados o declaram E divergem
    // ("DOCE DE LEITE 10 KG" × "balde (5kg)"); sem tamanho num lado é o mesmo
    // item ("AZEITE DE DENDÊ EXTRAVIRGEM" × "(200ml)")
    const [sa, sb] = [tamanhos(a), tamanhos(b)];
    return sa === "" || sb === "" || sa === sb;
  };
  const tokens = new Map<string, number>();
  for (const p of produtos) {
    for (const t of norm(p.name).split(" ")) {
      if (tokenForte(t)) tokens.set(t, (tokens.get(t) ?? 0) + 1);
    }
  }
  const digitTokens = (name: string) => norm(name).split(" ").filter(tokenForte);
  const mini = (p: (typeof produtos)[number]) => ({
    id: p.id, name: p.name, unit: p.unit, category: p.category, isStockable: p.isStockable,
    contrato: links.find((l) => l.productId === p.id)?.supplierName ?? null,
  });
  const duplicatas: { a: ReturnType<typeof mini>; b: ReturnType<typeof mini>; motivo: string }[] = [];
  for (let i = 0; i < produtos.length; i++) {
    for (let j = i + 1; j < produtos.length; j++) {
      const a = produtos[i], b = produtos[j];
      const na = norm(a.name), nb = norm(b.name);
      if (!na || !nb) continue;
      let motivo: string | null = null;
      if (na === nb) motivo = "mesmo nome normalizado";
      else if (na.length >= 8 && nb.length >= 8 && (na.includes(nb) || nb.includes(na)))
        motivo = "um nome contém o outro";
      else if (mesmoNomeBase(a.name, b.name)) motivo = "mesmo nome base — embalagem ou marca diferente";
      else {
        const ta = new Set(digitTokens(a.name));
        const shared = digitTokens(b.name).find((t) => ta.has(t) && tokens.get(t) === 2);
        if (shared) motivo = `compartilham o identificador único "${shared}"`;
      }
      if (motivo) duplicatas.push({ a: mini(a), b: mini(b), motivo });
    }
  }
  duplicatas.sort((x, y) =>
    Number(!x.a.contrato) - Number(!y.a.contrato) ||
    Number(!x.b.contrato) - Number(!y.b.contrato) ||
    x.a.name.localeCompare(y.a.name, "pt-BR"));

  const deParaVazio = links.filter((l) => !l.licitName).length;
  // v0.6.8 — saldo 0 é pendência só de PERECÍVEL (CD tem saldo de contrato
  // zero por regra — o dele é o físico)
  const saldo0 = links.filter((l) => !l.isStockable && l.balance <= 0.001).length;
  const foraSync = links.filter((l) => l.foraSync).length;
  const semVinculoPerecEmUso = semVinculo.filter((s) => !s.isStockable && s.emUso).length;
  const cdVinculados = links.filter((l) => l.isStockable).length;

  // v0.6.8 — ignorado que JÁ casa com um produto ativo (o gestor reativou,
  // renomeou ou cadastrou com esse nome depois de tirar o item) não bloqueia
  // nada: a sync o tira da lista sozinha na próxima corrida; aqui a linha diz
  // com quem ele casa para o gestor não "reverter" à toa
  const casaComPorNorm = new Map<string, string>();
  for (const p of produtos) {
    const k = norm(p.name);
    if (k && !casaComPorNorm.has(k)) casaComPorNorm.set(k, p.name);
  }
  for (const l of licits) {
    if (!l.licitName) continue;
    const k = norm(l.licitName);
    if (k && !casaComPorNorm.has(k)) casaComPorNorm.set(k, l.product.name);
  }
  const ignoradosLista = ignorados.map((i) => ({ ...i, casaCom: casaComPorNorm.get(i.n) ?? null }));

  // v0.6.7 — separa os pares confirmados dos pendentes (valor corrompido da
  // Setting = lista vazia; a próxima confirmação regrava certinho)
  const chavePar = (x: string, y: string) => [x, y].sort().join("|");
  let dupOk: string[] = [];
  if (dupOkRow) {
    try {
      const v: unknown = JSON.parse(dupOkRow.value);
      if (Array.isArray(v)) dupOk = v.filter((x): x is string => typeof x === "string");
    } catch { /* regrava na próxima confirmação */ }
  }
  const confirmados = new Set(dupOk);
  const duplicatasPend = duplicatas.filter((d) => !confirmados.has(chavePar(d.a.id, d.b.id)));
  const duplicatasOk = duplicatas.filter((d) => confirmados.has(chavePar(d.a.id, d.b.id)));

  return NextResponse.json({
    lastSync: lastSync && lastSync.at
      ? { at: lastSync.at, via: lastSync.via, atualizados: lastSync.atualizados, itensCriados: lastSync.itensCriados }
      : null,
    stats: {
      produtos: produtos.length,
      casados: links.length,
      deParaVazio, saldo0, foraSync, cdVinculados,
      semVinculo: semVinculo.length,
      semVinculoPerecEmUso,
      duplicatas: duplicatasPend.length,
      duplicatasOk: duplicatasOk.length,
      ignorados: ignorados.length,
    },
    links, semVinculo,
    duplicatas: duplicatasPend,
    duplicatasOk,
    ignorados: ignoradosLista,
  }, { headers: NO_STORE });
}

// POST /api/vinculos — ver ROTAS no topo do arquivo.
export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403, headers: NO_STORE });
  const b = (await req.json().catch(() => null)) as { acao?: unknown; a?: unknown; b?: unknown } | null;
  const acoes = ["confirmarPar", "reabrirPar", "desIgnorar", "mesclar"];
  if (!b || typeof b.acao !== "string" || !acoes.includes(b.acao)) {
    return NextResponse.json({ error: "ação inválida" }, { status: 422, headers: NO_STORE });
  }

  // v0.6.8 — tira um nome da lista de ignorados: o item do contratos volta a
  // casar (e a nascer como produto, se não existir) na próxima sincronização
  if (b.acao === "desIgnorar") {
    if (typeof b.a !== "string" || !b.a) return NextResponse.json({ error: "nome inválido" }, { status: 422, headers: NO_STORE });
    const lista = await desIgnorarDoContrato(b.a);
    await sign({
      userId: me.id, userName: me.name, action: "DESIGNORAR_CONTRATO", entity: "produto", entityId: b.a,
      detail: { nomeNormalizado: b.a },
    });
    return NextResponse.json({ ok: true, ignorados: lista }, { headers: NO_STORE });
  }

  if (typeof b.a !== "string" || typeof b.b !== "string" || !b.a || !b.b || b.a === b.b) {
    return NextResponse.json({ error: "par inválido" }, { status: 422, headers: NO_STORE });
  }
  // os dois lados têm que ser produtos de verdade (podem estar inativos — o
  // par pode ter mudado de estado entre carregar a tela e clicar)
  const n = await db.product.count({ where: { id: { in: [b.a, b.b] } } });
  if (n !== 2) return NextResponse.json({ error: "Produto do par não encontrado" }, { status: 404, headers: NO_STORE });

  // v0.6.8 — mesclar: a = MANTER, b = REMOVER (lib/mescla). Nome cru que
  // perdeu a casa no fuse (mesmo fornecedor, nomes crus diferentes) vai para
  // os ignorados — senão a sync o recriaria como produto na próxima corrida
  if (b.acao === "mesclar") {
    const r = await mesclarProdutos(b.a, b.b);
    // nome cru que perdeu a casa no fuse, e — quando o REMOVER só foi INATIVADO
    // (tinha histórico) — o nome dele: sem a lista, a sync o recriaria
    if (r.nomesDescartados.length > 0 || !r.excluido) {
      await ignorarDoContrato([...r.nomesDescartados, ...(r.excluido ? [] : [r.remover])]);
    }
    await sign({
      userId: me.id, userName: me.name, action: "MESCLAR_PRODUTO", entity: "produto", entityId: b.a,
      detail: { manterId: b.a, removerId: b.b, ...r },
    });
    return NextResponse.json({ ok: true, ...r }, { headers: NO_STORE });
  }

  const key = [b.a, b.b].sort().join("|");
  const row = await db.setting.findUnique({ where: { key: "dupOk" } });
  let arr: string[] = [];
  if (row) {
    try {
      const v: unknown = JSON.parse(row.value);
      if (Array.isArray(v)) arr = v.filter((x): x is string => typeof x === "string");
    } catch { /* regrava */ }
  }
  const next = b.acao === "confirmarPar" ? [...new Set([...arr, key])] : arr.filter((x) => x !== key);
  await db.setting.upsert({
    where: { key: "dupOk" },
    update: { value: JSON.stringify(next) },
    create: { key: "dupOk", value: JSON.stringify(next) },
  });
  await sign({
    userId: me.id, userName: me.name,
    action: b.acao === "confirmarPar" ? "CONFIRMAR_DUPLICATA" : "REABRIR_DUPLICATA",
    entity: "produto", entityId: key, detail: { par: key, acao: b.acao },
  });
  return NextResponse.json({ ok: true, dupOk: next }, { headers: NO_STORE });
}
