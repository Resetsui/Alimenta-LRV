/**
 * LRV Alimenta — Seed v0.1
 * Popula o banco com os DADOS REAIS extraídos das planilhas:
 *  - 154 produtos (BaseDados: categoria, origem AF/Mercado, preços, unidade)
 *  - 26 escolas + Padaraia (ALUNOS: matrículas e refeições/dia)
 *  - 9 fornecedores reais + mapeamento produto×fornecedor (FORNECEDOR 2026)
 *  - DE_PARA (nomes licitados)
 *  - 77 estocáveis do CD (códigos)
 *  - Calendário 2026 (out-dez) e 2027 completo
 *  - Estoque inicial demo + 3 semanas de histórico demo (para relatórios/rodízio/estoque terem vida)
 *
 * Executar: bun run seed   (limpa e recria — v0.16: EXIGE CONFIRMAÇÃO
 * quando o banco tem dados; digitar APAGAR para prosseguir. Banco vazio
 * segue direto. Sem terminal interativo: SEED_FORCE=1 bun run seed)
 */
import { db } from "../src/lib/db";
import { hash } from "bcryptjs";
import { createInterface } from "node:readline";
import baseDados from "./seed-data/seed_data.json";
import fornecedoresJson from "./seed-data/seed_fornecedores.json";
import estocaveisJson from "./seed-data/seed_estocaveis.json";

// ─── Tipos ───────────────────────────────────────────────────────────────────
type ProdRow = Record<string, string | null>;
const PROD = "CADASTRO PRODUTOS";

interface RawSchool {
  nome: string;
  "ALUNOS PARCIAL (1 Ref)"?: string | null;
  "ALUNOS INTEGRAL (2 Ref)"?: string | null;
  "TOTAL ALUNOS"?: string | null;
  "REFEIÇÕES/DIA"?: string | null;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
// Hash determinístico (mesmo seed => mesmos valores demo, sempre)
function h(s: string): number {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
  return Math.abs(x);
}
const pick = <T,>(arr: T[], key: string): T => arr[h(key) % arr.length];
const between = (key: string, min: number, max: number, step = 1): number =>
  min + (h(key) % Math.ceil((max - min) / step + 1)) * step;
const num = (v: string | number | null | undefined): number => {
  const n = typeof v === "string" ? parseFloat(v.replace(",", ".")) : (v ?? 0);
  return Number.isFinite(n) ? (n as number) : 0;
};
const d = (y: number, m: number, day: number, hh = 0): Date => new Date(y, m - 1, day, hh, 0, 0);
const addDays = (dt: Date, n: number): Date => new Date(dt.getTime() + n * 86400000);
const fmtBR = (dt: Date): string =>
  // v0.44 — datas puras vivem à meia-noite UTC: ler pela data UTC
  `${String(dt.getUTCDate()).padStart(2, "0")}/${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;

// ─── 0. Limpar ───────────────────────────────────────────────────────────────
async function wipe() {
  await db.auditLog.deleteMany();
  // v0.50 — o seed não limpava estas duas: restaurar por cima deixava
  // Recebimentos órfãos (re-sincronizar duplicava ENTRADA) e Settings velhos
  await db.recebimento.deleteMany();
  await db.setting.deleteMany();
  await db.supplierOrderItem.deleteMany();
  await db.supplierOrder.deleteMany();
  await db.dispatchGuideItem.deleteMany();
  await db.dispatchGuide.deleteMany();
  await db.fit.deleteMany();
  await db.weekEntry.deleteMany();
  await db.stockMovement.deleteMany();
  await db.licitation.deleteMany();
  await db.assignment.deleteMany();
  await db.week.deleteMany();
  await db.year.deleteMany();
  await db.school.deleteMany();
  await db.product.deleteMany();
  await db.supplier.deleteMany();
  await db.user.deleteMany();
}

// ─── v0.16 — trava de confirmação ───────────────────────────────────────
// O seed APAGA o banco inteiro. Um `bun run seed` disparado sem querer (ou
// duas vezes seguidas) destruía semanas de trabalho sem perguntar nada.
// Agora: banco vazio → segue direto (primeira instalação); banco com dados →
// mostra o que existe e exige digitar APAGAR (maiúsculo) para prosseguir.
// Sem terminal interativo (CI/script): só roda com SEED_FORCE=1.
function ask(msg: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => {
    rl.question(msg, (a) => { rl.close(); res(a.trim()); });
  });
}

async function confirmarWipe(): Promise<boolean> {
  // v0.54 — recebimentos contados no retrato do wipe: o deleteMany já os
  // apagava, mas a contagem exibida (e o total que decide se pergunta)
  // ignorava o espelho do contratos — banco "aparentemente vazio" com
  // recebimentos órfãos pendentes de re-sync não era detectado.
  const [entries, movs, orders, guides, fits, logs, recs] = await Promise.all([
    db.weekEntry.count(), db.stockMovement.count(), db.supplierOrder.count(),
    db.dispatchGuide.count(), db.fit.count(), db.auditLog.count(), db.recebimento.count(),
  ]);
  const total = entries + movs + orders + guides + fits + recs;
  console.log(
    `O banco tem agora: ${entries} lançamentos · ${movs} movimentos de estoque · ` +
    `${orders} pedidos · ${guides} guias · ${fits} encaixes · ${recs} recebimentos · ${logs} registros de auditoria.`
  );
  if (total === 0) {
    console.log("Banco sem dados de trabalho — seed segue direto.");
    return true;
  }
  if (process.env.SEED_FORCE === "1") {
    console.log("SEED_FORCE=1 — confirmação automática (rotina de teste).");
    return true;
  }
  if (!process.stdin.isTTY) {
    console.log("\n✗ Sem terminal interativo e o banco NÃO está vazio — NADA FOI APAGADO.");
    console.log("  Para rodar mesmo assim: SEED_FORCE=1 bun run seed");
    return false;
  }
  const resp = await ask(
    "\n⚠  O seed vai APAGAR TUDO isso e recriar os dados de demonstração.\n" +
    "  Esta ação não tem volta (só com um backup).\n" +
    "  Digite APAGAR (em maiúsculo) para continuar: "
  );
  if (resp !== "APAGAR") {
    console.log("✗ Não confirmado — NADA FOI APAGADO. Encerrando.");
    return false;
  }
  return true;
}

async function main() {
  // v0.16 — nada é apagado sem confirmação explícita (ver confirmarWipe)
  if (!(await confirmarWipe())) {
    await db.$disconnect();
    process.exit(0);
  }
  console.log("· limpando…");
  await wipe();

  // ─── 1. Usuários ───────────────────────────────────────────────────────────
  console.log("· usuários…");
  const pass = {
    admin: await hash("Admin@2026", 10),
    nutri: await hash("Nutri@2026", 10),
    cd: await hash("Cd@2026", 10),
  };
  const [admin, n1, n2, n3, n4, cdUser] = await Promise.all([
    db.user.create({ data: { name: "Wender Silva", email: "admin@lrv.mt.gov.br", password: pass.admin, role: "ADMIN" } }),
    db.user.create({ data: { name: "Ana Hoffman", email: "nutri1@lrv.mt.gov.br", password: pass.nutri, role: "NUTRI" } }),
    db.user.create({ data: { name: "Beatriz Kranz", email: "nutri2@lrv.mt.gov.br", password: pass.nutri, role: "NUTRI" } }),
    db.user.create({ data: { name: "Camila Oselame", email: "nutri3@lrv.mt.gov.br", password: pass.nutri, role: "NUTRI" } }),
    db.user.create({ data: { name: "Danielle Stelzer", email: "nutri4@lrv.mt.gov.br", password: pass.nutri, role: "NUTRI" } }),
    db.user.create({ data: { name: "Estocista CD", email: "cd@lrv.mt.gov.br", password: pass.cd, role: "ESTOQUE" } }),
  ]);
  const nutris = [n1, n2, n3, n4];

  // ─── 2. Anos ───────────────────────────────────────────────────────────────
  const y2026 = await db.year.create({ data: { value: 2026, active: true } });
  const y2027 = await db.year.create({ data: { value: 2027, active: false } });

  // ─── 3. Escolas (26 reais + Padaria) ───────────────────────────────────────
  console.log("· escolas…");
  const rawSchools = (baseDados.raw_escolas as unknown as RawSchool[]).filter((e) => e.nome);
  const schoolRows: { name: string; phase: string; studentsPartial: number; studentsIntegral: number; totalStudents: number; mealsPerDay: number; route: string }[] =
    rawSchools.map((e, i) => {
      const name = e.nome.trim();
      // v0.4 — fases reais da rede: Creche · Infantil · Regular · Integral · Interior (+ Produção)
      const phase = /^padaria/i.test(name)
        ? "PRODUCAO"
        : /^creche/i.test(name)
          ? "CRECHE"
          : /^(cei|pré|pre|apae)/i.test(name)
            ? "INFANTIL"
            : /integral/i.test(name)
              ? "INTEGRAL"
              : /interior/i.test(name)
                ? "INTERIOR"
                : "REGULAR";
      return {
        name,
        phase,
        studentsPartial: num(e["ALUNOS PARCIAL (1 Ref)"]),
        studentsIntegral: num(e["ALUNOS INTEGRAL (2 Ref)"]),
        totalStudents: num(e["TOTAL ALUNOS"]),
        mealsPerDay: num(e["REFEIÇÕES/DIA"]),
        route: phase === "PRODUCAO" ? (null as unknown as string) : i % 2 === 0 ? "A" : "B",
      };
    });
  type School = Awaited<ReturnType<typeof db.school.create>>;
  const schools: School[] = [];
  for (const s of schoolRows) {
    schools.push(await db.school.create({ data: { ...s, route: s.route ?? null, isProduction: s.phase === "PRODUCAO" } }));
  }
  const padaria = schools.find((s) => s.isProduction)!;

  // Atribuição organizacional (fatias alfabéticas entre as 4 nutris)
  const per = Math.ceil(schools.length / 4);
  for (let i = 0; i < schools.length; i++) {
    await db.assignment.create({
      data: { userId: nutris[Math.floor(i / per)].id, schoolId: schools[i].id },
    });
  }

  // ─── 4. Produtos (154 reais) ───────────────────────────────────────────────
  console.log("· produtos…");
  const rawProds = (baseDados.raw_prod_rows as unknown as ProdRow[]).filter(
    (r) => r[PROD] && r[PROD] !== "PRODUTO" && r["_row"] !== "4"
  );
  const estocaveis = (estocaveisJson as { nome: string; linha: string[] }[]);
  const estNames = new Set(estocaveis.map((e) => e.nome.toLowerCase().trim()));
  const estUnit: Record<string, string> = {};
  for (const e of estocaveis) estUnit[e.nome.toLowerCase().trim()] = (e.linha[2] || "un").trim();

  const catFix = (c: string) =>
    c.trim() === "Exclusivo paradaria" ? "Exclusivo Padaria" : c.trim();

  const products: { id: string; name: string; unit: string; category: string; isStockable: boolean; origin: string; price: number; price2: number }[] = [];
  let order = 0;
  for (const r of rawProds) {
    const name = (r[PROD] as string).trim();
    const unit = ((r["col4"] as string) || "un").trim().replace("und", "un");
    const category = catFix((r["col5"] as string) || "Outros");
    const origin = /agricultura/i.test(r["col6"] as string) ? "AF" : "MERCADO";
    const price = num(r["col2"] as string);
    const price2 = num(r["col3"] as string);
    const isStockable =
      category === "Estocáveis" ||
      (estNames.has(name.toLowerCase()) && category !== "Gás");
    const licitCode =
      [...estNames].includes(name.toLowerCase())
        ? // v0.54 — código de linha extraído como STRING de dígitos: o num()
          // antigo convertia "1.10" para 1.1 (float) e o String() de volta
          // dava "1.1" — código de item licitado mutilado silenciosamente.
          (estocaveis.find((e) => e.nome.toLowerCase().trim() === name.toLowerCase())?.linha[0] ?? "").toString().trim() || null
        : null;
    const p = await db.product.create({
      data: {
        name, unit, category, origin, isStockable, price, price2: price2 || null,
        adminOrder: order++,
        licitCode: licitCode && licitCode !== "0" ? licitCode : null,
      },
    });
    products.push({ id: p.id, name, unit, category, isStockable, origin, price, price2 });
  }
  const prodByName = new Map(products.map((p) => [p.name, p]));

  // ─── 5. Fornecedores reais + licitações (mapeamento real das abas) ─────────
  console.log("· fornecedores e licitações…");
  const SUPPLIERS: { key: string; name: string; isAF: boolean }[] = [
    { key: "COOPERLAF", name: "COOPERLAF", isAF: true },
    { key: "SUPERMERCADOS PRIMAVERA", name: "Supermercados Primavera", isAF: false },
    { key: "FRUTAS TAKAHASHI", name: "Frutas Takahashi", isAF: false },
    { key: "PRIME NORTE", name: "Prime Norte", isAF: true },
    { key: "M.A.E COMERCIO", name: "M.A.E Comércio", isAF: false },
    { key: "ALIMEX", name: "Alimex", isAF: false },
    { key: "COAIT", name: "COAIT", isAF: true },
    { key: "CASA CARNES CHAPECO", name: "Casa de Carnes Chapecó", isAF: false },
    { key: "ASCOP", name: "ASCOP", isAF: true },
  ];
  const supplierIdByKey: Record<string, string> = {};
  for (const s of SUPPLIERS) {
    const created = await db.supplier.create({ data: { name: s.name, isAF: s.isAF } });
    supplierIdByKey[s.key] = created.id;
  }

  // DE_PARA → licitName
  const depara = (fornecedoresJson.de_para as string[][]).filter((r) => r && r[1]);
  const licitNameOf = (fornKey: string, prodName: string): string | null => {
    const hit = depara.find((r) => r[0] === `${fornKey}|${prodName}`);
    if (!hit) return null;
    const parts = (hit[1] || "").split("|");
    return parts[parts.length - 1] || null;
  };

  // Fator de saldo demo por categoria (volume licitado plausível)
  const saldoDemo = (name: string, category: string): number => {
    const base = between(`s:${name}`, 12, 48) * 250; // 3.000 – 12.000
    if (category.startsWith("Produtos Cárneos")) return Math.round(between(`c:${name}`, 8, 24) * 150);
    if (category.startsWith("Estocáveis")) return Math.round(between(`e:${name}`, 20, 60) * 100);
    if (category.startsWith("Leite")) return Math.round(between(`l:${name}`, 10, 30) * 100);
    return Math.round(base / 50) * 50;
  };

  const fornecedores = fornecedoresJson.fornecedores as Record<string, { produto: string; saldo: unknown }[]>;
  for (const [fornKey, prods] of Object.entries(fornecedores)) {
    for (const item of prods) {
      const pname = (item.produto || "").trim();
      if (!pname || /^(ASSINATURA|DATA DA|TOTAL|PRODUTO)/i.test(pname)) continue;
      const prod = prodByName.get(pname);
      if (!prod) continue; // item de aba sem correspondência na BaseDados (rodapé etc.)
      const balance = saldoDemo(pname, prod.category);
      const ref = prodByName.get(pname)!;
      await db.licitation.create({
        data: {
          productId: prod.id,
          supplierId: supplierIdByKey[fornKey],
          licitName: licitNameOf(fornKey, pname),
          price: ref.price > 0 ? ref.price : Math.round(between(`p:${pname}`, 300, 900)) / 100,
          price2: ref.price2 > 0 ? ref.price2 : null,
          balance,
          balanceTotal: Math.round(balance * (1.4 + between(`t:${pname}`, 0, 8) / 10)), // teto licitado demo (real virá do contratos)
          capacity: Math.round((balance * 0.65) / 50) * 50,
        },
      });
    }
  }

  // ─── 6. Calendário ─────────────────────────────────────────────────────────
  console.log("· calendário 2026-2027…");
  interface Wk { start: Date; sem: number; month: number; idx: number; status: string }
  const mkWeeks = (y: number, fromM: number, fromD: number, toM: number, toD: number, yearId: string, firstIdx: number) => {
    const out: Wk[] = [];
    // v0.44 — semanas à meia-noite UTC (convenção das datas puras): o
    // new Date(y, m, d) LOCAL nascia deslocado fora do fuso UTC
    let dt = new Date(Date.UTC(y, fromM - 1, fromD));
    const end = new Date(Date.UTC(y, toM - 1, toD));
    let idx = firstIdx;
    while (dt <= end) {
      const month = dt.getUTCMonth() + 1;
      out.push({
        start: new Date(dt),
        sem: month >= 2 && month <= 7 ? 1 : 2,
        month,
        idx: idx++,
        status: "ABERTA",
      });
      dt = addDays(dt, 7);
    }
    return out;
  };
  const mondays2026 = mkWeeks(2026, 10, 5, 12, 21, y2026.id, 1); // 05/10 … 21/12/2026
  const mondays2027 = mkWeeks(2027, 2, 1, 12, 20, y2027.id, 1); // 01/02 … 20/12/2027

  const weekIds: Record<string, string> = {};
  for (const w of [...mondays2026, ...mondays2027]) {
    const created = await db.week.create({
      data: {
        yearId: w.start.getFullYear() === 2026 ? y2026.id : y2027.id,
        startDate: w.start,
        endDate: addDays(w.start, 4),
        semester: w.sem,
        monthIndex: w.month,
        weekIndex: w.idx,
        // v0.19 — 15h de Cuiabá (UTC−4) = 19:00 UTC; ver CLOSE_HOUR_UTC no calendar.ts
        closeDue: (() => { const c = addDays(w.start, -10); c.setUTCHours(19, 0, 0, 0); return c; })(),
        dispatchFrom: addDays(w.start, -4),
        dispatchTo: addDays(w.start, -3),
        deliveryDate: w.start,
      },
    });
    weekIds[fmtBR(w.start)] = created.id;
  }
  // A semana 26/10/2026: deslocada p/ terça 27/10 (recesso — como no exemplo real do gestor)
  const wk26 = await db.week.findUnique({ where: { id: weekIds["26/10"] } });
  if (wk26) {
    await db.week.update({
      where: { id: wk26.id },
      data: {
        startDate: d(2026, 10, 27), // terça pós-recesso — o rótulo vira "Semana 27/10"
        endDate: d(2026, 10, 31),
        deliveryDate: d(2026, 10, 27),
        note: "Início deslocado para terça (recesso escolar)",
      },
    });
  }

  // ─── 7. Estoque inicial (INVENTÁRIO demo — o admin lança a contagem real) ──
  console.log("· estoque inicial…");
  const stockables = products.filter((p) => p.isStockable);
  for (const p of stockables) {
    const qtd = between(`inv:${p.name}`, 80, 240) * 100; // 8.000 – 24.000
    await db.stockMovement.create({
      data: {
        productId: p.id, type: "INVENTARIO", quantity: qtd,
        note: "Contagem inicial (demo) — substituir pelo inventário real",
        createdBy: cdUser.id,
      },
    });
  }
  // 2 entradas demo recentes (histórico)
  const ent1 = stockables[0], ent2 = stockables[1];
  if (ent1) await db.stockMovement.create({ data: { productId: ent1.id, type: "ENTRADA", quantity: 2000, nf: "NF 12345 — Cooperlaf", note: "Recebimento sinalizado no contratos", createdBy: cdUser.id } });
  if (ent2) await db.stockMovement.create({ data: { productId: ent2.id, type: "ENTRADA", quantity: 1500, nf: "NF 12346 — Primavera", note: "Recebimento sinalizado no contratos", createdBy: cdUser.id } });

  // ─── 8. Semanas demo (histórico p/ relatórios, rodízio e estoque) ──────────
  // 05/10 e 12/10: ENVIADA, guias confirmadas (despacho físico baixado)
  // 19/10: ENVIADA, guias geradas NÃO confirmadas (comprometido / "a despachar")
  // 26/10 (rótulo 27/10): ABERTA com 8 escolas lançadas — a semana viva do demo
  console.log("· semanas demo…");
  const PERISH = ["Melão", "Banana maçã", "Cenoura", "Repolho verde", "Abacaxi", "Melancia", "Mexerica ou Poncã", "Polpa de maracujá", "Batata Inglesa", "Alface", "Abóbora Cabotiá", "Beterraba"].map((n) => prodByName.get(n)).filter(Boolean) as typeof products;
  const STOCK_DEMO = ["Arroz Branco", "Feijão Carioca", "Açúcar", "Óleo de Soja", "Café", "Farinha de Trigo", "Macarrão Espaguete", "Sal Refinado", "Molho de Tomate", "Milho Verde", "Fubá", "Aveia em flocos"].map((n) => prodByName.get(n)).filter(Boolean) as typeof products;

  const qtdDemo = (schoolIdx: number, prodName: string): number => {
    const meals = schoolRows[schoolIdx]?.mealsPerDay || 300;
    const fator = between(`q:${schoolIdx}:${prodName}`, 15, 35);
    return Math.max(2, Math.round((meals / 100) * (fator / 10)));
  };

  // últimas atribuições por escola×produto (para o rodízio do seed alternar)
  const lastSup: Record<string, string> = {};

  const buildDemoWeek = async (mondayKey: string, opts: { sent: boolean; confirmGuides: boolean; schoolsN: number; offsetParity: number }) => {
    const weekId = weekIds[mondayKey];
    if (!weekId) return;
    const demoSchools = schools.slice(0, opts.schoolsN);
    const fitRows: { productId: string; schoolId: string; supplierId: string; quantity: number }[] = [];
    let guideNum = 0;
    const guideRows: { schoolId: string; route: string; schoolIdx: number; items: { productId: string; quantity: number; unit: string }[] }[] = [];

    for (let si = 0; si < demoSchools.length; si++) {
      const school = demoSchools[si];
      const isPadaria = school.id === padaria.id;
      const schoolProducts = isPadaria
        ? [...PERISH.slice(0, 4), ...STOCK_DEMO.slice(0, 6)]
        : [...PERISH, ...STOCK_DEMO];

      for (const prod of schoolProducts) {
        if (prod.category === "Exclusivo Padaria" && !isPadaria) continue;
        const q = qtdDemo(si, prod.name);
        await db.weekEntry.create({
          data: { weekId, schoolId: school.id, productId: prod.id, quantity: q, createdBy: nutris[si % 4].id },
        });
        if (prod.isStockable) {
          // estocável: entra na guia de despacho do CD (reserva no fechamento)
          guideRows.push({
            schoolId: school.id, route: school.route || "A", schoolIdx: si,
            items: [{ productId: prod.id, quantity: q, unit: prod.unit }],
          });
        } else {
          // perecível: encaixe com rodízio (alternar fornecedor por escola entre semanas)
          // v0.54 — orderBy explícito: sem ele o Postgres não garante ordem de
          // retorno, e o rodízio (candidates[0] vs último) podia alternar
          // entre seeds diferentes do mesmo banco — demo não determinístico.
          const licits = await db.licitation.findMany({ where: { productId: prod.id, active: true }, orderBy: { id: "asc" } });
          if (licits.length === 0) continue;
          let licit = licits[0];
          if (licits.length > 1) {
            const key = `${school.id}:${prod.id}`;
            const last = lastSup[key];
            const candidates = licits.filter((l) => l.id !== last);
            licit = (opts.offsetParity + si) % 2 === 0
              ? (candidates[0] ?? licits[0])
              : (candidates[candidates.length - 1] ?? licits[0]);
            if (licit.id === last && licits.length > 1) licit = licits.find((l) => l.id !== last) ?? licit;
          }
          lastSup[`${school.id}:${prod.id}`] = licit.id;
          await db.fit.create({
            data: { weekId, productId: prod.id, schoolId: school.id, supplierId: licit.supplierId, quantity: q },
          });
          fitRows.push({ productId: prod.id, schoolId: school.id, supplierId: licit.supplierId, quantity: q });
        }
      }
    }

    // Agrupar itens de guia por escola (mesma escola acumula itens)
    const guideBySchool = new Map<string, { route: string; schoolIdx: number; items: { productId: string; quantity: number; unit: string }[] }>();
    for (const g of guideRows) {
      const cur = guideBySchool.get(g.schoolId) || { route: g.route, schoolIdx: g.schoolIdx, items: [] };
      cur.items.push(...g.items);
      guideBySchool.set(g.schoolId, cur);
    }

    // RESERVA de estoque (fechamento) — por escola × estocável
    for (const [schoolId, g] of guideBySchool) {
      for (const it of g.items) {
        await db.stockMovement.create({
          data: { productId: it.productId, type: "RESERVA", quantity: it.quantity, weekId, schoolId, createdBy: admin.id },
        });
      }
    }

    // Pedidos por fornecedor (a partir dos fits)
    const bySupplier = new Map<string, { productId: string; schoolId: string; quantity: number; unit: string }[]>();
    for (const f of fitRows) {
      const unit = products.find((p) => p.id === f.productId)?.unit || "un";
      const cur = bySupplier.get(f.supplierId) || [];
      cur.push({ productId: f.productId, schoolId: f.schoolId, quantity: f.quantity, unit });
      bySupplier.set(f.supplierId, cur);
    }
    for (const [supplierId, items] of bySupplier) {
      const order = await db.supplierOrder.create({
        data: { weekId, supplierId, version: 1, createdBy: admin.id },
      });
      for (const it of items) {
        await db.supplierOrderItem.create({ data: { orderId: order.id, ...it } });
      }
    }

    // Guias de despacho + confirmação (baixa física)
    for (const [schoolId, g] of guideBySchool) {
      const guide = await db.dispatchGuide.create({
        data: { weekId, schoolId, number: ++guideNum, route: g.route },
      });
      for (const it of g.items) {
        await db.dispatchGuideItem.create({ data: { guideId: guide.id, ...it } });
      }
      if (opts.confirmGuides) {
        await db.dispatchGuide.update({
          where: { id: guide.id },
          data: { confirmedAt: new Date(), confirmedBy: cdUser.id },
        });
        for (const it of g.items) {
          await db.stockMovement.create({ data: { productId: it.productId, type: "RESERVA_RELEASE", quantity: it.quantity, weekId, schoolId, createdBy: cdUser.id } });
          await db.stockMovement.create({ data: { productId: it.productId, type: "DESPACHO", quantity: it.quantity, weekId, schoolId, createdBy: cdUser.id, note: `Guia ${guideNum} — ${fmtBR(new Date())}` } });
        }
      }
    }

  };

  // Marca a semana demo como ENVIADA (fechada + pedidos enviados)
  async function finishWeek(mondayKey: string) {
    const weekId = weekIds[mondayKey];
    const wk = await db.week.findUnique({ where: { id: weekId } });
    if (!wk) return;
    await db.week.update({
      where: { id: weekId },
      data: {
        status: "ENVIADA",
        closedAt: addDays(wk.startDate, -10),
        closedBy: admin.id,
        sentAt: addDays(wk.startDate, -10),
      },
    });
  }

  await buildDemoWeek("05/10", { sent: true, confirmGuides: true, schoolsN: 10, offsetParity: 0 });
  await finishWeek("05/10");
  await buildDemoWeek("12/10", { sent: true, confirmGuides: true, schoolsN: 12, offsetParity: 1 });
  await finishWeek("12/10");
  await buildDemoWeek("19/10", { sent: true, confirmGuides: false, schoolsN: 12, offsetParity: 0 });
  await finishWeek("19/10");

  // Semana 27/10 (ABERTA): 8 escolas lançadas pela nutri — resto vazio para o gestor testar
  const wkOpen = weekIds["26/10"]; // criada como 26/10, deslocada p/ 27/10
  const openSchools = schools.slice(0, 8);
  for (let si = 0; si < openSchools.length; si++) {
    const school = openSchools[si];
    const mix = [...PERISH.slice(0, 6), ...STOCK_DEMO.slice(0, 5)];
    for (const prod of mix) {
      const q = qtdDemo(si, prod.name);
      await db.weekEntry.create({
        data: { weekId: wkOpen, schoolId: school.id, productId: prod.id, quantity: q, createdBy: nutris[si % 4].id },
      });
    }
  }

  // ─── 9. Auditoria inicial ──────────────────────────────────────────────────
  await db.auditLog.create({
    data: {
      userId: admin.id, userName: admin.name, action: "SEED",
      entity: "sistema", detail: "Seed v0.1 — dados reais das planilhas + demo 2026/2027",
    },
  });

  const counts = {
    users: await db.user.count(), schools: await db.school.count(),
    products: await db.product.count(), licited: await db.licitation.count(),
    weeks: await db.week.count(), entries: await db.weekEntry.count(),
    fits: await db.fit.count(), orders: await db.supplierOrder.count(),
    guides: await db.dispatchGuide.count(), movements: await db.stockMovement.count(),
  };
  console.log("SEED OK", JSON.stringify(counts, null, 1));
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => db.$disconnect());
