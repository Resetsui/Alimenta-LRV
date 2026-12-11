import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSession, isAdmin } from "@/lib/auth";
import { sign } from "@/lib/audit";

// /api/backup — cópia COMPLETA do banco em JSON (v0.16, somente Adm).
//
// O XLSX de cadastros é para leitura humana; este aqui é para RECONSTRUÇÃO:
// todo o conteúdo de todas as tabelas (usuários com senha criptografada,
// anos/semanas, lançamentos com as duas digitações, encaixes, pedidos, guias,
// movimentos de estoque, contagens físicas do CD e a trilha de auditoria
// inteira) num arquivo só.
//
// Como usar (regra do gestor): baixar 1× por semana e guardar em lugar seguro
// (OneDrive/pendrive da secretaria). O Supabase grátis não tem histórico de
// restauração — este arquivo É o plano B do sistema.
//
// Para restaurar: não importar na mão — enviar o arquivo para o suporte.
export async function GET() {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Somente admin" }, { status: 403 });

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
    // v0.42 — espelho dos recebimentos do contratos (v0.24): sem ele, restaurar
    // um backup e rodar o sync reprocessava TODO o histórico e duplicava as
    // ENTRADAS de estoque do CD (o delta volta inteiro sem o enteredQty)
    db.recebimento.findMany({ orderBy: { createdAt: "asc" } }),
    // v0.56 — contagens físicas do CD: sem elas, o item que a contagem já
    // corrigiu voltaria como "pendente" e uma restauração poderia corrigir de
    // novo (ajuste em dobro)
    db.stockCount.findMany({ orderBy: { number: "asc" } }),
    db.stockCountItem.findMany({ orderBy: [{ countId: "asc" }, { productId: "asc" }] }),
  ]);

  const counts = {
    usuarios: users.length, anos: years.length, semanas: weeks.length,
    escolas: schools.length, produtos: products.length, fornecedores: suppliers.length,
    itensLicitados: licitations.length, atribuicoes: assignments.length,
    lancamentos: weekEntries.length, encaixes: fits.length,
    pedidos: supplierOrders.length, itensPedidos: supplierOrderItems.length,
    guias: dispatchGuides.length, itensGuias: dispatchGuideItems.length,
    movimentos: stockMovements.length, auditoria: auditLogs.length,
    recebimentos: recebimentos.length,
    contagens: stockCounts.length, itensContagens: stockCountItems.length,
  };

  // v0.44 — dinheiro em Decimal(12,2) no banco: o JSON.stringify de um
  // Decimal vira STRING ("12.50"). O backup é para RECONSTRUÇÃO — os valores
  // gravados como número (o formato que o Prisma aceita de volta), não como
  // string. Campos de quantidade continuam number nativos (Float).
  const numMoney = <T extends { price: unknown; price2?: unknown; balanceMoney?: unknown }>(r: T) => ({
    ...r,
    price: r.price == null ? null : Number(r.price),
    ...(r.price2 !== undefined ? { price2: r.price2 == null ? null : Number(r.price2) } : {}),
    ...(r.balanceMoney !== undefined ? { balanceMoney: r.balanceMoney == null ? null : Number(r.balanceMoney) } : {}),
  });
  const payload = {
    _aviso:
      "Backup completo do LRV Alimenta — guarde em local seguro (contém senhas criptografadas e dados da rede). Para restaurar, envie ao suporte; não edite este arquivo.",
    app: "lrv-alimenta",
    versao: "v0.617",
    geradoEm: new Date().toISOString(),
    geradoPor: me.name,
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

  await sign({
    userId: me.id, userName: me.name, action: "BACKUP", entity: "sistema",
    detail: counts,
  });

  const nome = `backup-lrv-alimenta-${new Date().toISOString().slice(0, 10)}.json`;
  return new NextResponse(JSON.stringify(payload, null, 1), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nome}"`,
      "Cache-Control": "no-store",
    },
  });
}
