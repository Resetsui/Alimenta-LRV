/**
 * LRV Alimenta — Reset de testes (v0.6.8) — USO ÚNICO
 *
 * Pedido do gestor (2026-12-02): o sistema ainda não é usado de verdade e os
 * testes foram se acumulando (lançamentos das escolas, distribuição, pedidos,
 * guias, estoque demo, produtos inativos que "não somem"). Este script devolve
 * o sistema a uma folha limpa. O que é REAL fica: usuários, escolas,
 * fornecedores, calendário, produtos ativos, itens de fornecedor, recebimentos.
 *
 *   APAGA   lançamentos (WeekEntry), encaixes (Fit), pedidos de fornecedor e
 *           itens, guias de despacho e itens, contagens físicas
 *   APAGA   TODOS os movimentos de estoque — os INVENTARIO do seed são demo
 *           ("substituir pela contagem real") e as RESERVAS das semanas de
 *           teste deixariam estoque comprometido sem semana nenhuma. O estoque
 *           CD começa em ZERO: o próximo passo é a contagem física inicial
 *           (Estoque CD › Contagem física). --manter-estoque guarda a parte
 *           física e só apaga reserva/liberação.
 *   REABRE  todas as semanas (ABERTA, sem fechamento e sem envio)
 *   EXCLUI  produtos INATIVOS (o "fica lá inativo ocupando espaço"). Com
 *           gêmeo ativo do mesmo nome: o gêmeo herda código/marca/CD e os
 *           recebimentos. Sem gêmeo: os nomes crus entram em contratoIgnorados
 *           — a sincronização não o recria (era o "excluo e ele volta").
 *   MESCLA  ativos de mesmo nome normalizado (fica o que tem item de
 *           fornecedor) e produto manual sem vínculo cujo nome é o nome cru
 *           de um produto vinculado. Só nome EXATO: "Azeite de dendê (200ml)"
 *           × "AZEITE DE DENDÊ EXTRAVIRGEM" é decisão do gestor (aba Vínculos
 *           › Duplicatas prováveis › "manter este").
 *   REATIVA item de fornecedor desligado de produto CD (regra da v0.6.7 que o
 *           gestor corrigiu: CD TEM vínculo, só não recebe saldo do contrato)
 *
 * NÃO MEXE em: auditoria, configurações (só acrescenta em contratoIgnorados e
 * grava resetTestesEm) e recebimentos (memória da ponte do recebimento — sem
 * ela a próxima sincronização relançaria como ENTRADA tudo que já entrou).
 *
 *   bun prisma/reset-testes.ts                   simulação — mostra o plano e não mexe em nada
 *   bun prisma/reset-testes.ts --confirm         executa (grava backup em backups/ antes)
 *   --manter-estoque     não apaga o estoque físico (só RESERVA / RESERVA_RELEASE) nem as contagens
 *   --apagar-manuais     apaga também os produtos ATIVOS sem vínculo e sem gêmeo
 *                        (código, marca e marca CD deles se perdem — o contratos
 *                        só traz de volta o que existe lá, como perecível)
 *   --forcar             permite rodar de novo (a trava resetTestesEm é de uso único)
 *
 * O backup vai para backups/ (fora do git): se a pasta ainda não estiver no
 * .gitignore, o script acrescenta a linha antes de gravar — o arquivo tem as
 * senhas criptografadas dos usuários e não pode subir para o repositório.
 *
 * Rode com o servidor parado (nenhuma sincronização no meio). Depois de usar o
 * arquivo pode ficar: a trava resetTestesEm (Setting) barra um segundo reset —
 * não é ferramenta de rotina.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Prisma } from "@prisma/client";
import { db } from "../src/lib/db";
import { norm } from "../src/lib/slug";
import { mesclarProdutos } from "../src/lib/mescla";
import { IGNORADOS_KEY, parseIgnorados, type Ignorado } from "../src/lib/contract-ignorados";

type Tx = Prisma.TransactionClient;
type Produto = { id: string; name: string; unit: string; category: string; isStockable: boolean; licitCode: string | null; approvedBrand: string | null; active: boolean };

const args = new Set(process.argv.slice(2));
const CONFIRM = args.has("--confirm");
const FORCAR = args.has("--forcar");
const MANTER_ESTOQUE = args.has("--manter-estoque");
const APAGAR_MANUAIS = args.has("--apagar-manuais");
const RESET_KEY = "resetTestesEm";
const IMPORT_CATEGORY = "IMPORTADOS DO CONTRATOS"; // categoria de chegada da sync
const RESERVA_TIPOS = ["RESERVA", "RESERVA_RELEASE"];

interface MesclaPlano { manter: string; remover: string; manterNome: string; removerNome: string; motivo: string; herdarCategoria: string | null }
interface ExclusaoPlano { id: string; nome: string; licitacoes: number; recebimentos: number; movimentos: number }
interface Plano {
  semanasReabrir: number; lancamentos: number; encaixes: number; pedidos: number; itensPedidos: number;
  guias: number; itensGuias: number; contagens: number; itensContagens: number;
  movimentos: Record<string, number>;
  mesclas: MesclaPlano[];
  excluir: ExclusaoPlano[];
  manuaisMantidos: string[];
  reativarLicitacoes: number;
  recebimentosReapontados: number; recebimentosSemProduto: number;
  ignoradosNovos: Ignorado[];
}

// ── PLANO (só leitura — o dry-run para aqui) ────────────────────────────────
async function planejar(tx: Tx): Promise<Plano> {
  const [semanasReabrir, lancamentos, encaixes, pedidos, itensPedidos, guias, itensGuias, contagens, itensContagens, movGroup, produtos, licits, recGroup, movPorProd] = await Promise.all([
    tx.week.count({ where: { status: { not: "ABERTA" } } }),
    tx.weekEntry.count(),
    tx.fit.count(),
    tx.supplierOrder.count(),
    tx.supplierOrderItem.count(),
    tx.dispatchGuide.count(),
    tx.dispatchGuideItem.count(),
    tx.stockCount.count(),
    tx.stockCountItem.count(),
    tx.stockMovement.groupBy({ by: ["type"], where: MANTER_ESTOQUE ? { type: { in: RESERVA_TIPOS } } : {}, _count: { _all: true } }),
    tx.product.findMany({ select: { id: true, name: true, unit: true, category: true, isStockable: true, licitCode: true, approvedBrand: true, active: true } }),
    tx.licitation.findMany({ select: { id: true, productId: true, supplierId: true, licitName: true, active: true } }),
    tx.recebimento.groupBy({ by: ["productId"], where: { productId: { not: null } }, _count: { _all: true } }),
    tx.stockMovement.groupBy({ by: ["productId"], where: { type: { notIn: RESERVA_TIPOS } }, _count: { _all: true } }),
  ]);
  const movimentos: Record<string, number> = {};
  for (const g of movGroup) movimentos[g.type] = g._count._all;
  const recCount = new Map<string, number>();
  for (const g of recGroup) if (g.productId !== null) recCount.set(g.productId, g._count._all);
  const movCount = new Map<string, number>();
  for (const g of movPorProd) movCount.set(g.productId, g._count._all);

  const porId = new Map(produtos.map((p) => [p.id, p] as const));
  const sai = new Set<string>(); // produtos que vão embora (mesclados ou excluídos)
  const destino = new Map<string, string>(); // mesclado → quem fica
  // dono final dos itens de fornecedor de um produto (o próprio, ou quem ficou com a mescla)
  const dono = (pid: string): string | null => (sai.has(pid) ? destino.get(pid) ?? null : pid);
  const itensDe = (pid: string) => licits.filter((l) => dono(l.productId) === pid);
  const temLic = (pid: string) => itensDe(pid).length > 0;
  // CD depois das mesclas (herda a marca de quem entrou)
  const cdFinal = (pid: string) =>
    porId.get(pid)?.isStockable === true || produtos.some((p) => p.isStockable && destino.get(p.id) === pid);

  const mesclas: MesclaPlano[] = [];
  // itens de fornecedor que cada MANTER já tem (para saber qual nome cru de uma
  // fusão pelo mesmo fornecedor fica sem casa → contratoIgnorados)
  const itensDoManter = new Map<string, { supplierId: string; licitName: string | null }[]>();
  const nomesDescartados: string[] = [];
  const novaMescla = (ficar: Produto, sairDe: Produto, motivo: string) => {
    mesclas.push({
      manter: ficar.id, remover: sairDe.id, manterNome: ficar.name, removerNome: sairDe.name, motivo,
      // produto que veio do contratos nasce em "IMPORTADOS DO CONTRATOS"; se o
      // gêmeo manual tinha categoria própria (Estocáveis…), ela vale para o que fica
      herdarCategoria: ficar.category === IMPORT_CATEGORY && sairDe.category !== IMPORT_CATEGORY && sairDe.isStockable
        ? sairDe.category : null,
    });
    // quem fica já tem os próprios itens; os de quem sai entram um a um
    const meus = itensDoManter.get(ficar.id) ?? itensDe(ficar.id).map((l) => ({ supplierId: l.supplierId, licitName: l.licitName }));
    for (const l of itensDe(sairDe.id)) {
      const gemeo = meus.find((m) => m.supplierId === l.supplierId);
      if (gemeo && gemeo.licitName && l.licitName && norm(gemeo.licitName) !== norm(l.licitName)) nomesDescartados.push(l.licitName);
      else meus.push({ supplierId: l.supplierId, licitName: gemeo?.licitName ?? l.licitName });
    }
    itensDoManter.set(ficar.id, meus);
    sai.add(sairDe.id);
    destino.set(sairDe.id, ficar.id);
  };

  // produto VINCULADO vivo que casa com um nome — mesma régua e mesmo desempate
  // do sync: pelo nome do produto (menor nome, menor id), depois pelo nome cru
  // do item de fornecedor (menor id de produto)
  const vinculadoDe = (nome: string): string | null => {
    const k = norm(nome);
    if (!k) return null;
    const porNome = produtos
      .filter((p) => p.active && !sai.has(p.id) && temLic(p.id) && norm(p.name) === k)
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.id.localeCompare(b.id));
    if (porNome.length > 0) return porNome[0].id;
    const candidatos = new Set<string>();
    for (const l of licits) {
      if (!l.licitName || norm(l.licitName) !== k) continue;
      const d = dono(l.productId);
      if (d && porId.get(d)?.active && temLic(d)) candidatos.add(d);
    }
    const ordenado = [...candidatos].sort();
    return ordenado.length > 0 ? ordenado[0] : null;
  };

  // ── 1) ativos com o MESMO nome normalizado → fica o que tem item de fornecedor (CD na frente)
  const grupos = new Map<string, Produto[]>();
  for (const p of produtos) {
    if (!p.active) continue;
    const k = norm(p.name);
    if (!k) continue;
    const g = grupos.get(k) ?? [];
    g.push(p);
    grupos.set(k, g);
  }
  for (const g of grupos.values()) {
    if (g.length < 2) continue;
    const ord = [...g].sort((a, b) =>
      Number(temLic(b.id)) - Number(temLic(a.id)) || Number(b.isStockable) - Number(a.isStockable) || a.id.localeCompare(b.id));
    for (const r of ord.slice(1)) novaMescla(ord[0], r, "mesmo nome");
  }

  // ── 2) ativo SEM item de fornecedor (manual): casa com o nome cru de um vinculado → mescla nele
  const manuaisMantidos: string[] = [];
  const semGemeo: Produto[] = [];
  for (const p of [...produtos].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
    if (!p.active || sai.has(p.id) || temLic(p.id)) continue;
    const g = vinculadoDe(p.name);
    if (g && g !== p.id) novaMescla(porId.get(g)!, p, "manual com gêmeo vinculado");
    else if (APAGAR_MANUAIS) semGemeo.push(p);
    else manuaisMantidos.push(p.name);
  }

  // ── 3) INATIVOS → saem; com gêmeo ativo, o gêmeo fica com o que eles tinham
  for (const p of produtos.filter((x) => !x.active).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
    const g = vinculadoDe(p.name);
    if (g) novaMescla(porId.get(g)!, p, "inativo com gêmeo ativo");
    else semGemeo.push(p);
  }
  for (const p of semGemeo) sai.add(p.id);

  const excluir: ExclusaoPlano[] = semGemeo.map((p) => ({
    id: p.id, nome: p.name,
    licitacoes: licits.filter((l) => l.productId === p.id).length,
    recebimentos: recCount.get(p.id) ?? 0,
    movimentos: movCount.get(p.id) ?? 0,
  }));
  const reapontados = mesclas.reduce((s, m) => s + (recCount.get(m.remover) ?? 0), 0);
  const semProduto = excluir.reduce((s, e) => s + e.recebimentos, 0);

  // ── 4) item de fornecedor desligado de produto CD volta a ativo (regra v0.6.8)
  const reativarLicitacoes = licits.filter((l) => {
    if (l.active) return false;
    const d = dono(l.productId);
    return !!d && porId.get(d)?.active === true && cdFinal(d);
  }).length;

  // ── 5) ignorados: todo nome cru que fica sem casa (produto que saiu e não é
  // nome de ativo vivo nem nome cru de item de ativo vivo) — a sync não o recria
  const vivos = produtos.filter((p) => p.active && !sai.has(p.id));
  const nomesVivos = new Set(vivos.map((p) => norm(p.name)));
  const crusVivos = new Set<string>();
  for (const p of vivos) for (const m of itensDoManter.get(p.id) ?? itensDe(p.id)) if (m.licitName) crusVivos.add(norm(m.licitName));
  const ignoradosNovos: Ignorado[] = [];
  const vistos = new Set<string>();
  const candidatosIgnorar: string[] = [...nomesDescartados];
  for (const m of mesclas) candidatosIgnorar.push(m.removerNome, ...licits.filter((l) => l.productId === m.remover && l.licitName).map((l) => l.licitName as string));
  for (const e of excluir) candidatosIgnorar.push(e.nome, ...licits.filter((l) => l.productId === e.id && l.licitName).map((l) => l.licitName as string));
  for (const nome of candidatosIgnorar) {
    const n = norm(nome);
    if (!n || vistos.has(n) || nomesVivos.has(n) || crusVivos.has(n)) continue;
    vistos.add(n);
    ignoradosNovos.push({ n, nome });
  }

  return {
    semanasReabrir, lancamentos, encaixes, pedidos, itensPedidos, guias, itensGuias, contagens, itensContagens,
    movimentos, mesclas, excluir, manuaisMantidos, reativarLicitacoes,
    recebimentosReapontados: reapontados, recebimentosSemProduto: semProduto, ignoradosNovos,
  };
}

// ── EXECUÇÃO (dentro da transação) ─────────────────────────────────────────
async function executar(tx: Tx, plano: Plano): Promise<void> {
  // 1) operacional dos testes: lançamento, distribuição, pedidos, guias
  await tx.weekEntry.deleteMany({});
  await tx.fit.deleteMany({});
  await tx.supplierOrderItem.deleteMany({});
  await tx.supplierOrder.deleteMany({});
  await tx.dispatchGuideItem.deleteMany({});
  await tx.dispatchGuide.deleteMany({});
  // 2) estoque: tudo (demo) ou só o comprometido das semanas reabertas
  if (MANTER_ESTOQUE) {
    await tx.stockMovement.deleteMany({ where: { type: { in: RESERVA_TIPOS } } });
  } else {
    await tx.stockMovement.deleteMany({});
    await tx.stockCountItem.deleteMany({});
    await tx.stockCount.deleteMany({});
  }
  // 3) semanas reabertas
  await tx.week.updateMany({
    where: { status: { not: "ABERTA" } },
    data: { status: "ABERTA", closedAt: null, closedBy: null, sentAt: null },
  });
  // 4) mesclas (uma implementação só com a aba Vínculos): o que fica recebe
  //    item de fornecedor, estoque e recebimentos de quem sai
  for (const m of plano.mesclas) {
    const r = await mesclarProdutos(m.manter, m.remover, tx);
    if (!r.excluido) {
      // só acontece com --manter-estoque (contagem guardada): a linha de
      // contagem de quem sai passa para quem fica e o produto vai embora
      try {
        await tx.stockCountItem.updateMany({ where: { productId: m.remover }, data: { productId: m.manter } });
      } catch {
        await tx.stockCountItem.deleteMany({ where: { productId: m.remover } });
      }
      await tx.product.delete({ where: { id: m.remover } });
    }
    if (m.herdarCategoria) await tx.product.update({ where: { id: m.manter }, data: { category: m.herdarCategoria } });
  }
  // 5) excluídos sem gêmeo: recebimentos ficam sem produto (a memória do
  //    enteredQty continua valendo para a ponte não relançar entrada)
  const ids = plano.excluir.map((e) => e.id);
  if (ids.length > 0) {
    await tx.recebimento.updateMany({ where: { productId: { in: ids } }, data: { productId: null } });
    if (MANTER_ESTOQUE) {
      // a contagem é guardada neste modo: a linha de contagem de quem sai
      // precisa sumir junto (FK obrigatória para produto), senão o delete falha
      await tx.stockMovement.deleteMany({ where: { productId: { in: ids } } });
      await tx.stockCountItem.deleteMany({ where: { productId: { in: ids } } });
    }
    await tx.licitation.deleteMany({ where: { productId: { in: ids } } });
    await tx.product.deleteMany({ where: { id: { in: ids } } });
  }
  // 6) item de fornecedor de CD desligado na v0.6.7 volta a ativo
  await tx.licitation.updateMany({
    where: { active: false, product: { active: true, isStockable: true } },
    data: { active: true },
  });
  // 7) ignorados do contratos (acrescenta; nunca repete pelo norm)
  if (plano.ignoradosNovos.length > 0) {
    const row = await tx.setting.findUnique({ where: { key: IGNORADOS_KEY } });
    const atuais = parseIgnorados(row?.value);
    const vistos = new Set(atuais.map((i) => i.n));
    const lista = [...atuais];
    for (const i of plano.ignoradosNovos) {
      if (vistos.has(i.n)) continue;
      vistos.add(i.n);
      lista.push(i);
    }
    await tx.setting.upsert({ where: { key: IGNORADOS_KEY }, update: { value: JSON.stringify(lista) }, create: { key: IGNORADOS_KEY, value: JSON.stringify(lista) } });
  }
  // 8) trava de uso único + auditoria
  const registro = {
    at: new Date().toISOString(), manterEstoque: MANTER_ESTOQUE, apagarManuais: APAGAR_MANUAIS,
    semanasReabertas: plano.semanasReabrir, movimentosApagados: Object.values(plano.movimentos).reduce((a, b) => a + b, 0),
    produtosExcluidos: plano.excluir.length + plano.mesclas.length, licitacoesReativadas: plano.reativarLicitacoes,
    ignorados: plano.ignoradosNovos.length,
  };
  await tx.setting.upsert({ where: { key: RESET_KEY }, update: { value: JSON.stringify(registro) }, create: { key: RESET_KEY, value: JSON.stringify(registro) } });
  await tx.auditLog.create({
    data: {
      userName: "Reset de testes (bun prisma/reset-testes.ts)", action: "RESET_TESTES", entity: "sistema",
      detail: JSON.stringify(registro),
    },
  });
}

// ── BACKUP antes de executar — mesmo formato do GET /api/backup ─────────────
async function escreverBackup(): Promise<string> {
  const [
    users, years, weeks, schools, products, suppliers, licitations, assignments,
    weekEntries, fits, supplierOrders, supplierOrderItems, dispatchGuides,
    dispatchGuideItems, stockMovements, auditLogs, settings, recebimentos,
    stockCounts, stockCountItems,
  ] = await Promise.all([
    db.user.findMany({ orderBy: { createdAt: "asc" } }),
    db.year.findMany({ orderBy: { value: "asc" } }),
    db.week.findMany({ orderBy: { startDate: "asc" } }),
    db.school.findMany({ orderBy: { name: "asc" } }),
    db.product.findMany({ orderBy: [{ adminOrder: "asc" }, { name: "asc" }] }),
    db.supplier.findMany({ orderBy: { name: "asc" } }),
    db.licitation.findMany({ orderBy: { createdAt: "asc" } }),
    db.assignment.findMany(),
    db.weekEntry.findMany({ orderBy: { createdAt: "asc" } }),
    db.fit.findMany({ orderBy: { createdAt: "asc" } }),
    db.supplierOrder.findMany({ orderBy: { generatedAt: "asc" } }),
    db.supplierOrderItem.findMany(),
    db.dispatchGuide.findMany({ orderBy: { generatedAt: "asc" } }),
    db.dispatchGuideItem.findMany(),
    db.stockMovement.findMany({ orderBy: { createdAt: "asc" } }),
    db.auditLog.findMany({ orderBy: { createdAt: "asc" } }),
    db.setting.findMany(),
    db.recebimento.findMany({ orderBy: { createdAt: "asc" } }),
    db.stockCount.findMany({ orderBy: { number: "asc" } }),
    db.stockCountItem.findMany({ orderBy: [{ countId: "asc" }, { productId: "asc" }] }),
  ]);
  // Decimal vira string no JSON.stringify — o backup é para RECONSTRUÇÃO: número
  const numMoney = <T extends { price: unknown; price2?: unknown; balanceMoney?: unknown }>(r: T) => ({
    ...r,
    price: r.price == null ? null : Number(r.price),
    ...(r.price2 !== undefined ? { price2: r.price2 == null ? null : Number(r.price2) } : {}),
    ...(r.balanceMoney !== undefined ? { balanceMoney: r.balanceMoney == null ? null : Number(r.balanceMoney) } : {}),
  });
  const counts = {
    usuarios: users.length, anos: years.length, semanas: weeks.length, escolas: schools.length,
    produtos: products.length, fornecedores: suppliers.length, itensLicitados: licitations.length,
    atribuicoes: assignments.length, lancamentos: weekEntries.length, encaixes: fits.length,
    pedidos: supplierOrders.length, itensPedidos: supplierOrderItems.length, guias: dispatchGuides.length,
    itensGuias: dispatchGuideItems.length, movimentos: stockMovements.length, auditoria: auditLogs.length,
    recebimentos: recebimentos.length, contagens: stockCounts.length, itensContagens: stockCountItems.length,
  };
  const payload = {
    _aviso: "Backup completo do LRV Alimenta — gravado automaticamente ANTES do reset de testes (v0.6.8). Guarde em local seguro: contém senhas criptografadas e dados da rede. Para restaurar, envie ao suporte; não edite este arquivo.",
    app: "lrv-alimenta", versao: "v0.68", geradoEm: new Date().toISOString(), geradoPor: "reset-testes (antes do reset)",
    counts,
    dados: {
      users, years, weeks, schools,
      products: products.map(numMoney), suppliers,
      licitations: licitations.map(numMoney), assignments,
      weekEntries, fits, supplierOrders, supplierOrderItems, dispatchGuides,
      dispatchGuideItems, stockMovements, auditLogs, settings, recebimentos,
      stockCounts, stockCountItems,
    },
  };
  mkdirSync("backups", { recursive: true });
  const arquivo = `backups/antes-reset-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(arquivo, JSON.stringify(payload, null, 1));
  return arquivo;
}

// ── RELATÓRIO ──────────────────────────────────────────────────────────────
function imprimir(p: Plano, executado: boolean) {
  const n = (v: number) => v.toLocaleString("pt-BR");
  const lista = (titulo: string, itens: string[]) => {
    console.log(`\n${titulo} (${itens.length}):`);
    for (const i of itens) console.log(`  • ${i}`);
    if (itens.length === 0) console.log("  (nada)");
  };
  console.log(`\n${executado ? "RESET EXECUTADO" : "SIMULAÇÃO — nada foi alterado"} (v0.6.8${MANTER_ESTOQUE ? " · --manter-estoque" : ""}${APAGAR_MANUAIS ? " · --apagar-manuais" : ""})\n`);
  console.log(`Semanas reabertas: ${n(p.semanasReabrir)}`);
  console.log(`Lançamentos apagados: ${n(p.lancamentos)} · encaixes: ${n(p.encaixes)} · pedidos: ${n(p.pedidos)} (${n(p.itensPedidos)} itens) · guias: ${n(p.guias)} (${n(p.itensGuias)} itens)`);
  const movTotal = Object.values(p.movimentos).reduce((a, b) => a + b, 0);
  console.log(`${MANTER_ESTOQUE ? "Reservas apagadas" : "Movimentos de estoque apagados"}: ${n(movTotal)} ${JSON.stringify(p.movimentos)} · contagens: ${n(p.contagens)} (${n(p.itensContagens)} itens)`);
  if (!MANTER_ESTOQUE) console.log("  → o estoque CD começa em ZERO: faça a contagem física inicial em Estoque CD › Contagem física.");
  lista("Mesclas (quem fica ← quem sai)", p.mesclas.map((m) => `${m.manterNome}  ←  ${m.removerNome}   [${m.motivo}]${m.herdarCategoria ? ` · categoria → ${m.herdarCategoria}` : ""}`));
  lista("Excluídos sem gêmeo (nomes crus vão para ignorados)", p.excluir.map((e) => `${e.nome}   [${e.licitacoes} item(ns) de fornecedor · ${e.recebimentos} recebimento(s) · ${e.movimentos} movimento(s) físico(s)]`));
  lista("Manuais ativos sem gêmeo — mantidos (resolva em Cadastros › Vínculos)", p.manuaisMantidos);
  console.log(`\nItens de fornecedor reativados (CD): ${n(p.reativarLicitacoes)}`);
  console.log(`Recebimentos: ${n(p.recebimentosReapontados)} re-apontados para quem ficou · ${n(p.recebimentosSemProduto)} ficam sem produto (memória da ponte intacta)`);
  lista("Ignorados do contratos (novos)", p.ignoradosNovos.map((i) => i.nome));
  if (!executado) {
    console.log("\nPara executar:  bun prisma/reset-testes.ts --confirm");
    if (p.manuaisMantidos.length > 0) console.log("  (acrescente --apagar-manuais para apagar também os manuais sem gêmeo; --manter-estoque para não zerar o estoque)");
  }
}

// ── MAIN ───────────────────────────────────────────────────────────────────
async function main() {
  if (CONFIRM) {
    // o backup tem senhas criptografadas: a pasta precisa estar fora do git.
    // Falta a linha? O script mesmo acrescenta (nunca sobrescreve o arquivo)
    // e avisa — em vez de obrigar a editar o .gitignore na mão.
    const PADRAO = /^backups\/?\s*$/m;
    let gitignore = "";
    try { gitignore = readFileSync(".gitignore", "utf8"); } catch { /* sem .gitignore: cria um com a linha */ }
    if (!PADRAO.test(gitignore)) {
      const base = gitignore.endsWith("\n") || gitignore === "" ? gitignore : `${gitignore}\n`;
      writeFileSync(".gitignore", `${base}\n# v0.6.8 — backup gravado pelo reset de testes (tem senhas criptografadas)\nbackups/\n`);
      console.log("Acrescentei a linha `backups/` ao .gitignore (o backup tem senhas criptografadas e fica fora do git).");
    }
  }
  const ja = await db.setting.findUnique({ where: { key: RESET_KEY } });
  if (ja) {
    let quando = "";
    try { quando = JSON.parse(ja.value)?.at ?? ""; } catch { /* valor legado */ }
    const msg = `Este banco JÁ foi resetado em ${quando} (Setting ${RESET_KEY}) — o reset de testes é de uso único.`;
    if (CONFIRM && !FORCAR) {
      console.error(`ERRO: ${msg}\nSe tem certeza de que precisa de outro reset, rode com --forcar.`);
      process.exit(1);
    }
    console.warn(`AVISO: ${msg}`);
  }
  if (!CONFIRM) {
    imprimir(await planejar(db), false);
    await db.$disconnect();
    return;
  }
  const arquivo = await escreverBackup();
  console.log(`Backup de segurança gravado em ${arquivo}`);
  const plano = await db.$transaction(async (tx) => {
    const p = await planejar(tx);
    await executar(tx, p);
    return p;
  }, { timeout: 180000, maxWait: 30000 });
  imprimir(plano, true);
  console.log("\nPróximos passos: (1) conte o estoque físico do CD (Estoque CD › Contagem física) · (2) sincronize os saldos (Cadastros › Vínculos) · (3) resolva os pares de Duplicatas prováveis (manter este / está correto).");
  console.log("O script pode ficar onde está: a trava resetTestesEm impede um segundo reset.");
  await db.$disconnect();
}

main().catch(async (e) => {
  console.error("\nFALHOU — nada foi alterado (transação desfeita):", e);
  await db.$disconnect();
  process.exit(1);
});
