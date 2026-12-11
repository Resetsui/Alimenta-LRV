import { NextResponse } from "next/server";
import { requireSession, isGestor } from "@/lib/auth";
import { buildFolhaPdfFilename } from "@/lib/folha-pedido";
import { generateTemplatePdfBuffer } from "@/lib/folha-pedido-server";

export const runtime = "nodejs";
export const maxDuration = 30;

// GET /api/folha-pedido/pdf?templateId=creche|all&hideZeroBalance=0|1
// Gera o PDF A4 vetorial com brasão oficial pronto para impressão frente e verso.
export async function GET(req: Request) {
  const me = await requireSession();
  if (!me) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!isGestor(me)) {
    return NextResponse.json({ error: "Restrito a Administrador e Nutricionista" }, { status: 403 });
  }

  const url = new URL(req.url);
  const templateId = (url.searchParams.get("templateId") ?? "").trim();
  const hideZeroBalance = url.searchParams.get("hideZeroBalance") === "1";

  if (!templateId || !/^[a-zA-Z0-9_-]{1,48}$/.test(templateId)) {
    return NextResponse.json({ error: "templateId inválido" }, { status: 422 });
  }

  try {
    const { pdf, templateName } = await generateTemplatePdfBuffer({
      templateId,
      hideZeroBalance,
    });
    const filename = buildFolhaPdfFilename(templateName);

    return new NextResponse(Buffer.from(pdf.bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(pdf.sizeBytes),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    const msg = (e as Error).message || "Não foi possível gerar o PDF";
    // v0.6.17 — só "modelo não encontrado" é 404; qualquer outra falha de
    // geração é erro do servidor (500): o 404 único escondia quebras reais.
    return NextResponse.json({ error: msg }, { status: msg.includes("não encontrado") ? 404 : 500 });
  }
}
