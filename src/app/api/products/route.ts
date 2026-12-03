import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isGestor } from "@/lib/auth";
import { sign } from "@/lib/audit";
import { orderedCategories, catRankFn, CAT_ORDER_KEY } from "@/lib/cat-order";
import { leCorpo, idTexto, corpoRuim } from "@/lib/body";
import { norm } from "@/lib/slug";
// v0.6.8 — exclusão de produto vindo do contratos vira "ignorado" (não volta na sync)
import { ignorarDoContrato } from "@/lib/contract-ignorados";

// /api/products — catálogo (produto × item de licitação separados — junção, não posição)
// A ordem que importa tem DOIS níveis, e o Cadastros mostra exatamente o que
// sai na grade de lançamento e nos impressos:
//   1. das CATEGORIAS — guardada em Setting (catOrder), ajustada pelas
//      setinhas do TÍTULO da categoria no Cadastros (v0.14);
//   2. dos PRODUTOS DENTRO da categoria — adminOrder, ajustada pelas setinhas
//      da linha (v0.13). As setinhas trocam o produto com o vizinho DA MESMA
//      categoria — assim o clique sempre reflete na tela.
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const [products, licits, catOrder, entriesBy, movsBy, licitsBy, fitsBy] = await Promise.all([
    db.product.findMany({ orderBy: [{ adminOrder: "asc" }, { name: "asc" }] }),
    // v0.16 — item de fornecedor INATIVO não aparece como fornecedor do
    // produto (ele não vai gerar pedido na distribuição)
    db.licitation.findMany({ where: { active: true, supplier: { active: true } }, include: { supplier: true } }),
    orderedCategories(),
    db.weekEntry.groupBy({ by: ["productId"], _count: { _all: true } }),
    db.stockMovement.groupBy({ by: ["productId"], _count: { _all: true } }),
    db.licitation.groupBy({ by: ["productId"], _count: { _all: true } }),
    db.fit.groupBy({ by: ["productId"], _count: { _all: true } }),
  ]);
  const rank = catRankFn(catOrder);
  products.sort((a, b) => rank(a.category) - rank(b.category) || a.adminOrder - b.adminOrder || a.name.localeCompare(b.name, "pt-BR"));
  // v0.63 — mapa de suspeitas de duplicata ENTRE ATIVOS (o mesmo par que as
  // guardas do POST/PATCH recusam): mesmo nome normalizado (a régua da
  // sincronização, lib/slug) em categoria nenhuma-importa, e mesmo licitCode
  // (2 ativos com o código do CD dividiriam a mesma planilha de prateleira).
  // O cadastro marca a linha para o gestor resolver pelo fluxo da v0.23:
  // desativar o antigo → renomear o importado para o nome bonito.
  const ativosDup = products.filter((p) => p.active);
  type Suspeita = { name: string; category: string; como: string };
  const dupes: Record<string, Suspeita[]> = {};
  const juntar = (chave: (p: (typeof ativosDup)[number]) => string, como: (b: (typeof ativosDup)[number]) => string) => {
    const grupos = new Map<string, typeof ativosDup>();
    for (const p of ativosDup) {
      const k = chave(p);
      if (!k) continue;
      const arr = grupos.get(k) ?? [];
      arr.push(p);
      grupos.set(k, arr);
    }
    for (const arr of grupos.values()) {
      if (arr.length < 2) continue;
      for (const a of arr) {
        const lista = arr.filter((b) => b.id !== a.id).map((b) => ({ name: b.name, category: b.category, como: como(b) }));
        const atual = dupes[a.id] ?? [];
        // sem repetir o par já apontado pela outra régua (nome e código iguais)
        const novos = lista.filter((s) => !atual.some((t) => t.name === s.name && t.category === s.category));
        if (novos.length) dupes[a.id] = [...atual, ...novos];
      }
    }
  };
  juntar((p) => `nome:${norm(p.name)}`, () => "mesmo nome");
  // código de CD: o espelho às vezes guarda sufixo float do Excel
  // ("121554.0" == "121554") e o seed tem código 0/0.0 de carga antiga —
  // limpo o sufixo e trato código sem dígito útil como SEM código
  const codigo = (c: string) => {
    const k = norm(c.trim().replace(/[.,]0+$/, ""));
    return k && /[1-9]/.test(k) ? k : "";
  };
  juntar((p) => (p.licitCode && codigo(p.licitCode) ? `código:${codigo(p.licitCode)}` : ""), (b) => `código ${b.licitCode}`);
  const licitsByProduct = new Map<string, typeof licits>();
  for (const l of licits) {
    const arr = licitsByProduct.get(l.productId) ?? [];
    arr.push(l);
    licitsByProduct.set(l.productId, arr);
  }
  // usage = histórico p/ o diálogo de exclusão decidir: apagar ou desativar
  const cnt = (rows: { productId: string; _count: { _all: number } }[]) =>
    new Map(rows.map((r) => [r.productId, r._count._all]));
  const ue = cnt(entriesBy), um = cnt(movsBy), ul = cnt(licitsBy), uf = cnt(fitsBy);
  return NextResponse.json({
    catOrder,
    // v0.63 — suspeitas de duplicata entre ativos (o cadastro marca as linhas)
    dupes,
    products: products.map((p) => ({
      ...p,
      // v0.44 — dinheiro (Decimal 12,2 no banco) vira number no JSON
      price: Number(p.price),
      price2: p.price2 == null ? null : Number(p.price2),
      usage: { entries: ue.get(p.id) ?? 0, movements: um.get(p.id) ?? 0, licits: ul.get(p.id) ?? 0, fits: uf.get(p.id) ?? 0 },
      licitations: (licitsByProduct.get(p.id) ?? []).map((l) => ({
        id: l.id, supplier: l.supplier.name, supplierId: l.supplierId, isAF: l.supplier.isAF,
        licitName: l.licitName, price: Number(l.price),
        price2: l.price2 == null ? null : Number(l.price2),
        balance: l.balance, capacity: l.capacity,
      })),
    })),
  });
}

export async function POST(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  // D12 (v0.59): corpo que não é objeto responde 400 em vez de 500
  const b = await leCorpo(req);
  if (!b) return corpoRuim();
  const name = String(b?.name ?? "").trim();
  const unit = String(b?.unit ?? "").trim();
  const category = String(b?.category ?? "").trim();
  if (!name || !unit || !category) return NextResponse.json({ error: "name, unit, category obrigatórios" }, { status: 422 });
  // v0.17 — nome repetido não passa (era erro de cadastro silencioso: 2
  // linhas iguais na grade de lançamento, uma sem história).
  // v0.23 — a regra vale só entre ATIVOS: produto inativo está fora da
  // grade (nunca gera 2 linhas), então o nome dele NÃO bloqueia. É o que
  // libera o fluxo "desativar o antigo → renomear o importado do contratos
  // para o nome bonito" (o caso do Iogurte da primeira organização).
  // v0.63 — em categoria NENHUMA (antes a guarda olhava só a mesma categoria
  // e o catálogo cresceu com gêmeos em categorias diferentes: o mesmo item
  // no cadastro manual e na IMPORTADOS DO CONTRATOS = 2 linhas na grade, 2
  // no impresso). A comparação usa a MESMA normalização da sincronização
  // (lib/slug) — a noção de "mesmo produto" fica única no sistema.
  const ativos = await db.product.findMany({ where: { active: true }, select: { id: true, name: true, category: true } });
  const nomeNovo = norm(name);
  const dup = ativos.find((p) => norm(p.name) === nomeNovo);
  if (dup) {
    const onde = dup.category === category ? `nesta categoria (${category})` : `em "${dup.category}"`;
    return NextResponse.json({ error: `Já existe "${dup.name}" ativo ${onde} — nome repetido geraria 2 linhas na grade` }, { status: 409 });
  }
  // nasce no FIM da própria categoria (a ordem dentro dela é a que vale)
  const last = await db.product.findFirst({
    where: { category }, orderBy: { adminOrder: "desc" }, select: { adminOrder: true },
  });
  const p = await db.product.create({
    data: {
      name, unit, category,
      origin: b?.origin === "AF" ? "AF" : "MERCADO",
      isStockable: Boolean(b?.isStockable ?? false),
      adminOrder: (last?.adminOrder ?? -1) + 1,
      approvedBrand: typeof b?.approvedBrand === "string" && b.approvedBrand.trim() ? b.approvedBrand.trim() : null,
      licitCode: typeof b?.licitCode === "string" && b.licitCode.trim() ? b.licitCode.trim() : null,
      price: Number(b?.price ?? 0) || 0,
      price2: b?.price2 === null || b?.price2 === undefined || b?.price2 === "" ? null : Number(b.price2) || null,
    },
  });
  await sign({ userId: me.id, userName: me.name, action: "CREATE", entity: "produto", entityId: p.id, detail: { nome: name, categoria: category } });
  return NextResponse.json({ ok: true, id: p.id });
}

export async function PATCH(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  // D12 (v0.59): corpo que não é objeto responde 400 em vez de 500
  const b = await leCorpo(req);
  if (!b) return corpoRuim();

  // reordenar CATEGORIAS (setinha ↑/↓ do título da categoria no Cadastros):
  // troca a categoria com a vizinha na lista salva. A lista é normalizada
  // antes (todas as categorias existentes, na ordem efetiva), então o swap
  // sempre muda a ordem de verdade — e a mudança reflete na grade, no estoque
  // e nos relatórios, que todos leem a mesma Setting.
  if ((b.moveCategory === "up" || b.moveCategory === "down") && typeof b.category === "string") {
    const cats = await orderedCategories();
    const idx = cats.indexOf(b.category);
    if (idx < 0) return NextResponse.json({ error: "Categoria não encontrada" }, { status: 404 });
    const swapIdx = b.moveCategory === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= cats.length) return NextResponse.json({ error: "Fora do alcance" }, { status: 422 });
    [cats[idx], cats[swapIdx]] = [cats[swapIdx], cats[idx]];
    await db.$transaction([
      db.setting.upsert({
        where: { key: "catOrder" },
        update: { value: JSON.stringify(cats) },
        create: { key: "catOrder", value: JSON.stringify(cats) },
      }),
    ]);
    await sign({ userId: me.id, userName: me.name, action: "REORDENAR", entity: "categoria", entityId: b.category, detail: { categoria: b.category, direção: b.moveCategory, ordem: cats } });
    return NextResponse.json({ ok: true, catOrder: cats });
  }

  // renomear CATEGORIA em lote (v0.16): todas as linhas da categoria antiga
  // passam para a nova de uma vez (antes era editar produto por produto).
  // A ordem salva (Setting catOrder) acompanha; se o novo nome já existe,
  // as categorias se JUNTAM (o gestor escolhe o nome que vale).
  const rc = b.renameCategory as { from?: unknown; to?: unknown } | undefined;
  if (rc && typeof rc.from === "string" && typeof rc.to === "string") {
    const from = rc.from.trim();
    const to = rc.to.trim();
    if (!from || !to) return NextResponse.json({ error: "Informe a categoria atual e o novo nome" }, { status: 422 });
    if (from === to) return NextResponse.json({ error: "O novo nome é igual ao atual" }, { status: 422 });
    const count = await db.product.count({ where: { category: from } });
    if (count === 0) return NextResponse.json({ error: "Categoria não encontrada" }, { status: 404 });
    const cats = await orderedCategories();
    const moved = await db.$transaction(async (tx) => {
      const r = await tx.product.updateMany({ where: { category: from }, data: { category: to } });
      if (cats.includes(from)) {
        const next = cats.includes(to) ? cats.filter((c) => c !== from) : cats.map((c) => (c === from ? to : c));
        await tx.setting.upsert({
          where: { key: CAT_ORDER_KEY },
          update: { value: JSON.stringify(next) },
          create: { key: CAT_ORDER_KEY, value: JSON.stringify(next) },
        });
      }
      return r.count;
    });
    await sign({
      userId: me.id, userName: me.name, action: "RENOMEAR_CATEGORIA", entity: "categoria", entityId: from,
      detail: { de: from, para: to, produtos: moved },
    });
    return NextResponse.json({ ok: true, count: moved });
  }

  // D12 (v0.59): id que não é string não chega ao Prisma — 422 em vez de 500
  const id = idTexto(b.id);
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const rest: Record<string, unknown> = { ...b };
  delete rest.id;

  // v0.16 — whitelist de campos: só o que é campo de verdade do produto passa.
  // (A tela antiga mandava o objeto inteiro — com usage e licitations — e a
  // edição de produto dava erro 500 desde a v0.14.)
  const ALLOWED = ["name", "unit", "category", "origin", "isStockable", "adminOrder", "approvedBrand", "licitCode", "price", "price2", "active"] as const;
  const clean: Record<string, unknown> = {};
  for (const k of ALLOWED) if (rest[k] !== undefined) clean[k] = rest[k];

  // reordenar (setinha ↑/↓ da linha): troca com o vizinho DA MESMA categoria.
  // Normaliza a sequência da categoria antes (0..n-1) — cura empates de
  // adminOrder (produtos antigos criados com 0) e garante que o swap sempre
  // muda a ordem de verdade.
  // v0.17 — este bloco vem ANTES do "nada para atualizar": a setinha manda
  // { id, move } e nada além do id (o check no lugar antigo devolvia 422 —
  // as setinhas de produto estavam quebradas desde a v0.16 sem ninguém notar)
  if (b.move === "up" || b.move === "down") {
    const prod = await db.product.findUnique({ where: { id } });
    if (!prod) return NextResponse.json({ error: "Produto não encontrado" }, { status: 404 });
    const sibs = await db.product.findMany({
      where: { category: prod.category, active: true },
      orderBy: [{ adminOrder: "asc" }, { name: "asc" }],
    });
    const idx = sibs.findIndex((x) => x.id === id);
    const swapIdx = b.move === "up" ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sibs.length) return NextResponse.json({ error: "Fora do alcance" }, { status: 422 });
    const seq = sibs.map((x) => x.id);
    [seq[idx], seq[swapIdx]] = [seq[swapIdx], seq[idx]];
    await db.$transaction(seq.map((pid, i) => db.product.update({ where: { id: pid }, data: { adminOrder: i } })));
    await sign({ userId: me.id, userName: me.name, action: "REORDENAR", entity: "produto", entityId: id, detail: { produto: prod.name, direção: b.move } });
    return NextResponse.json({ ok: true });
  }

  if (Object.keys(clean).length === 0) return NextResponse.json({ error: "Nada para atualizar" }, { status: 422 });
  if (typeof clean.name === "string") clean.name = clean.name.trim();
  if (typeof clean.category === "string") clean.category = clean.category.trim();
  if (clean.name === "") return NextResponse.json({ error: "Nome obrigatório" }, { status: 422 });
  if (clean.category === "") return NextResponse.json({ error: "Categoria obrigatória" }, { status: 422 });

  const current = await db.product.findUnique({ where: { id }, select: { name: true, category: true, active: true } });
  if (!current) return NextResponse.json({ error: "Produto não encontrado" }, { status: 404 });

  // v0.17 — duplicidade ao EDITAR: mesmo nome também é recusado — trocar de
  // categoria com nome repetido caía no mesmo erro silencioso do POST.
  // v0.23 — a regra passou a olhar o RESULTADO da edição, e só entre ATIVOS:
  //   · se o produto vai continuar ATIVO (ou vai ser reativado), nenhum outro
  //     ATIVO pode ter o mesmo nome na mesma categoria — senão a grade teria
  //     2 linhas iguais;
  //   · se o produto vai ficar INATIVO, o nome fica LIVRE: inativo não gera
  //     linha na grade, e o nome pode ser reaproveitado por outro produto
  //     (ex.: o importado do contratos renomeado para o nome bonito do antigo
  //     que a planilha tinha).
  // Reativar um produto cujo nome já foi ocupido por outro ATIVO devolve 409
  // com instruções — em vez de duplicar a linha silenciosamente.
  // v0.63 — em categoria NENHUMA, com a MESMA normalização da sincronização
  // (lib/slug): renomear/mover o importado para um nome que já existe ativo
  // em outra categoria não passa mais (era o caminho dos gêmeos entre
  // categorias).
  if (clean.name !== undefined || clean.category !== undefined || clean.active !== undefined) {
    const name = (clean.name as string) || current.name;
    const category = (clean.category as string) || current.category;
    const active = clean.active === undefined ? current.active : Boolean(clean.active);
    if (active) {
      const outros = await db.product.findMany({
        where: { id: { not: id }, active: true }, select: { id: true, name: true, category: true },
      });
      const nomeNovo = norm(name);
      const dup = outros.find((p) => norm(p.name) === nomeNovo);
      if (dup) {
        const reativando = clean.active === true && !current.active;
        const onde = dup.category === category ? `nesta categoria (${category})` : `em "${dup.category}"`;
        return NextResponse.json(
          {
            error: reativando
              ? `Não dá para reativar: já existe "${dup.name}" ativo ${onde}. Dois ativos com o mesmo nome gerariam 2 linhas na grade — desative um dos dois antes.`
              : `Já existe "${dup.name}" ativo ${onde} — nome repetido geraria 2 linhas na grade. (Nome de produto INATIVO não bloqueia — desative o outro se quiser usar este nome.)`,
          },
          { status: 409 },
        );
      }
    }
  }

  // troca de categoria → produto vai para o fim da categoria nova
  if (typeof clean.category === "string" && clean.category && current.category !== clean.category) {
    const last = await db.product.findFirst({
      where: { category: clean.category }, orderBy: { adminOrder: "desc" }, select: { adminOrder: true },
    });
    clean.adminOrder = (last?.adminOrder ?? -1) + 1;
  }

  if (clean.price2 === "") clean.price2 = null;
  // v0.54 — preço validado numericamente: string "12,50" (ou lixo qualquer)
  // passava inteira pela whitelist e explodia no Prisma com 500 indecifrável
  // — o POST já convertia com Number() || 0, o PATCH confiava. Aceita
  // vírgula (o mesmo parseQty da tela), recusa negativo; price2 pode ser
  // nulo (só há preço no 1º semestre).
  const toPrice = (v: unknown): number | null => {
    if (v === null || v === undefined) return null;
    const n = typeof v === "number" ? v : parseFloat(String(v).trim().replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  if (clean.price !== undefined && clean.price !== null) clean.price = toPrice(clean.price) ?? -1; // -1 falha a guarda abaixo
  if (clean.price !== undefined && (typeof clean.price !== "number" || !(clean.price >= 0))) {
    return NextResponse.json({ error: "Preço inválido — use números (ex.: 12,50)" }, { status: 422 });
  }
  // v0.55 — price2 com o MESMO tratamento do price: o truque "?? -1" ficou
  // só no price e string inválida aqui virava null SILENCIOSAMENTE (o preço
  // do 2º semestre zerava sem 422). null continua nulo (limpeza legítima —
  // só há preço no 1º semestre).
  if (clean.price2 !== undefined && clean.price2 !== null) {
    const p2 = toPrice(clean.price2);
    if (p2 === null) {
      return NextResponse.json({ error: "Preço do 2º semestre inválido — use números (ex.: 12,50)" }, { status: 422 });
    }
    clean.price2 = p2;
  }
  const p = await db.product.update({ where: { id }, data: clean as never });
  // v0.6.8 — INATIVAR produto que vinha do contratos: os nomes crus que casavam
  // com ele (o DE_PARA e o nome que ele tinha ANTES desta edição) vão para a
  // lista de ignorados — a sync não o recria com o nome cru na próxima corrida.
  // A tela inativa (não exclui) todo produto com item de fornecedor: era por
  // aqui que o importado "voltava" (os 5 "CARGA DE GAS ENGARRAFADO P45"). Se o
  // nome voltar a casar com um produto ativo, a sync ignora a entrada.
  let ignoradoDoContrato = false;
  if (clean.active === false) {
    const lics = await db.licitation.findMany({ where: { productId: id }, select: { licitName: true } });
    if (lics.length > 0) {
      await ignorarDoContrato([...lics.map((l) => l.licitName), current.name]);
      ignoradoDoContrato = true;
    }
  }
  await sign({ userId: me.id, userName: me.name, action: "UPDATE", entity: "produto", entityId: id, detail: { ...clean, ignoradoDoContrato } });
  return NextResponse.json({ ok: true, active: p.active, ignorado: ignoradoDoContrato });
}

// exclusão de produto com verificação de histórico (v0.14):
//   · SEM histórico operacional (nenhum lançamento, movimento, encaixe,
//     contagem, pedido ou guia — item de fornecedor NÃO conta desde a v0.6.7)
//     → exclui de verdade; erro de cadastro sai limpo;
//   · COM histórico → recusa (409) e devolve as contagens: o que tem
//     movimento não se apaga, se DESATIVA (o histórico é a memória do sistema).
// v0.6.8 — produto que vinha do contratos, ao sair, deixa os nomes crus na
//   lista de ignorados: a sincronização não o recria com o nome cru.
export async function DELETE(req: Request) {
  const me = await requireSession();
  if (!me || !isGestor(me)) return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  const b = await leCorpo(req);
  if (!b) return corpoRuim();
  // D12 (v0.59): id que não é string não chega ao Prisma (422, não 500)
  const id = idTexto(b.id);
  if (!id) return NextResponse.json({ error: "id obrigatório" }, { status: 422 });
  const p = await db.product.findUnique({ where: { id } });
  if (!p) return NextResponse.json({ error: "Produto não encontrado" }, { status: 404 });
  // D4 (v0.58): item de contagem física também é histórico — sem esta checagem,
  // excluir produto que já foi contado estourava 500 (a FK do banco barrava)
  const [entries, movements, licits, fits, countItems, orderItems, guias] = await Promise.all([
    db.weekEntry.count({ where: { productId: p.id } }),
    db.stockMovement.count({ where: { productId: p.id } }),
    db.licitation.count({ where: { productId: p.id } }),
    db.fit.count({ where: { productId: p.id } }),
    db.stockCountItem.count({ where: { productId: p.id } }),
    // v0.6.7 — pedido de fornecedor também é histórico (FK direta no produto):
    // sem esta contagem, excluir produto que já entrou em pedido CD estourava 500
    db.supplierOrderItem.count({ where: { productId: p.id } }),
    // v0.6.9 — item de guia de despacho também é histórico (FK direta no produto)
    db.dispatchGuideItem.count({ where: { productId: p.id } }),
  ]);
  // v0.6.7 — a licitação SAIU do "histórico": item de fornecedor é dead data —
  // nasce junto com o produto e morre junto. O que trava a exclusão de verdade
  // é uso OPERACIONAL (entrada, movimentação, guia, contagem, pedido). Antes,
  // o duplicado antigo que só tinha licitação não apagava de jeito nenhum —
  // ficava inativo ocupando espaço para sempre.
  const historico = entries + movements + fits + countItems + orderItems + guias;
  if (historico > 0) {
    return NextResponse.json(
      { error: "Produto com histórico — desative em vez de excluir", usage: { entries, movements, licits, fits, contagens: countItems, pedidosFornecedor: orderItems, guias, total: historico + licits } },
      { status: 409 },
    );
  }
  // v0.6.8 — produto que VINHA DO CONTRATOS (tinha item de fornecedor) e foi
  // excluído de propósito: os nomes crus que casavam com ele (o DE_PARA e o
  // próprio nome) vão para a lista de ignorados — a sincronização não o
  // recria. Era o "excluo o importado e ele volta" do gestor.
  let ignorado = false;
  if (licits > 0) {
    const nomes = await db.licitation.findMany({ where: { productId: p.id }, select: { licitName: true } });
    // licitações do produto vão junto (nada mais referencia licitação no schema)
    await db.licitation.deleteMany({ where: { productId: p.id } });
    await ignorarDoContrato([...nomes.map((l) => l.licitName), p.name]);
    ignorado = true;
  }
  // v0.6.8 — espelho de recebimentos que apontava para ele fica sem produto
  // (a memória do enteredQty continua: a sync não relança entrada antiga)
  const recebSemProduto = await db.recebimento.updateMany({ where: { productId: p.id }, data: { productId: null } });
  await db.product.delete({ where: { id: p.id } });
  await sign({ userId: me.id, userName: me.name, action: "DELETE", entity: "produto", entityId: p.id, detail: { nome: p.name, categoria: p.category, licitacoesRemovidas: licits, ignoradoDoContrato: ignorado, recebimentosSemProduto: recebSemProduto.count } });
  return NextResponse.json({ ok: true, licitacoesRemovidas: licits, ignorado });
}
