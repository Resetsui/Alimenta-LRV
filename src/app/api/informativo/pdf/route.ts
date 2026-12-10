import { NextResponse } from "next/server";
import { requireSession, isGestor } from "@/lib/auth";
import { buildInformativoPdfFilename } from "@/lib/informativo";
import { buildInformativoPdf } from "@/lib/informativo-pdf";
import {
  buildWeekInformativoDocuments,
  getInformativoConfig,
  loadBrasaoBytes,
} from "@/lib/informativo-server";

export const runtime = "nodejs";

// GET /api/informativo/pdf?weekId=...&schoolId=...
// Gera sob demanda o PDF A4 vetorial oficial de uma escola específica da semana.
// Mesma tranca do panorama: somente Adm/Nutrição (a aba não aparece para os demais).
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isGestor(me)) {
    return NextResponse.json({ error: "Somente Adm ou Nutricionista" }, { status: 403 });
  }

  const url = new URL(req.url);
  const weekId = url.searchParams.get("weekId") ?? "";
  const schoolId = url.searchParams.get("schoolId") ?? "";
  const inline = url.searchParams.get("inline") === "1";

  if (!weekId || !schoolId) {
    return NextResponse.json({ error: "weekId e schoolId obrigatórios" }, { status: 422 });
  }

  const [bundle, config, logoBytes] = await Promise.all([
    buildWeekInformativoDocuments(weekId),
    getInformativoConfig(),
    loadBrasaoBytes(),
  ]);
  if (!bundle) return NextResponse.json({ error: "Semana inexistente" }, { status: 404 });

  const doc = bundle.documents.find((d) => d.schoolId === schoolId);
  if (!doc) {
    return NextResponse.json(
      { error: "Esta unidade não possui itens no pedido semanal oficial desta semana." },
      { status: 404 },
    );
  }

  const pdf = await buildInformativoPdf(doc, config, logoBytes);
  const filename = buildInformativoPdfFilename(doc);

  return new NextResponse(Buffer.from(pdf.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
