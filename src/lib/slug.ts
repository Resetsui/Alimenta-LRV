// Normalização de nome para CASAMENTO de registros — a MESMA função que o
// /api/sync-saldos usa para casar o produto do contratos com o catálogo
// local (v0.21: minúsculas, sem acento, pontuação vira espaço).
// v0.63 — extraída para lib para que as GUARDAS de duplicidade de produto
// (POST/PATCH /api/products) e o mapa de duplicatas do cadastro usem
// EXATAMENTE a mesma noção de "mesmo nome" que a sincronização — senão a
// tela considera duplicata um par que o sync acha distinto (ou vice-versa).
export const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[.,;:()[\]{}"'«»“”‘’\-–—/\\|·]+/g, " ")
    .replace(/\s+/g, " ").trim();
