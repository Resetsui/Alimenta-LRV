import { NextResponse } from "next/server";

// v0.59 (D12) — leitura de corpo com tipo garantido nas rotas de escrita.
// Corpo que não é objeto (null, lista, texto, JSON quebrado) responde 400 em
// vez de HTTP 500 (TypeError ao ler propriedade) — e, no POST de escolas,
// `String(["x"])` ia além: CRIAVA registro com nome estranho. As telas sempre
// mandam objeto com id string; o guard é contra corpos malformados.
export async function leCorpo(req: Request): Promise<Record<string, unknown> | null> {
  const j: unknown = await req.json().catch(() => null);
  return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
}

// D12 — id que não é string (número, lista, objeto) não chega ao Prisma:
// devolve null e a rota responde 422 em vez de 500.
export const idTexto = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

// resposta padrão para corpo malformado (uma frase só, igual em todas as rotas)
export const corpoRuim = (): NextResponse =>
  NextResponse.json({ error: "Corpo inválido — envie um objeto JSON." }, { status: 400 });
