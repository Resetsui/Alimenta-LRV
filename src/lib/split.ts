// LRV Alimenta — motor de divisão por porcentagem (v0.6)
//
// Módulo PURO (sem banco) compartilhado entre a tela (prévia ao vivo) e o
// servidor (aplicação): mesmas entradas, mesmo resultado.
//
// Regras:
//   1. Um único limitador: o SALDO disponível do fornecedor — o slider
//      nunca passa do % que o saldo permite (não dá 100% para quem não
//      tem saldo para o pedido inteiro)
//   2. Divisão em %: movendo um fornecedor, o resto do pedido se divide
//      entre os demais, proporcional ao saldo (respeitando o teto de cada um)
//   3. Déficit (soma dos saldos < pedido): não trava — sliders livres e o
//      excedente vira pendência do fornecedor que receber (avisado na tela)

export interface SplitSchool {
  schoolId: string; schoolName: string; quantity: number;
  // v0.46 — referência de capacidade para a TELA (o motor continua encaixando
  // pelo PEDIDO; alunos × refeições/dia é régua de sanidade para quem
  // distribui — padaria não tem alunos)
  students?: number; mealsPerDay?: number; isProduction?: boolean;
}

const EPS = 0.001;

export function sumBalance(balances: number[]): number {
  return balances.reduce((s, b) => s + Math.max(0, b), 0);
}

// déficit = nem todos os saldos juntos cobrem o pedido
export function isDeficit(balances: number[], total: number): boolean {
  return sumBalance(balances) < total - EPS;
}

// máximo que o fornecedor pode receber, em % do pedido (0–100)
export function maxPctOf(balance: number, total: number): number {
  if (total <= 0) return 100;
  return Math.min(100, Math.max(0, (Math.max(0, balance) / total) * 100));
}

// divisão padrão: proporcional ao saldo (quem tem mais saldo pega mais)
export function defaultPcts(balances: number[]): number[] {
  const sum = sumBalance(balances);
  if (sum <= EPS) return balances.map(() => 100 / Math.max(1, balances.length));
  return balances.map((b) => (Math.max(0, b) / sum) * 100);
}

// limites do slider de cada fornecedor:
//   máx = o saldo dele em % do pedido
//   mín = o que os OUTROS não conseguem absorver (abaixo disso alguém estoura)
// em déficit: livres [0,100] — algum fornecedor vai além do saldo de qualquer jeito
export function pctRanges(balances: number[], total: number): { min: number; max: number }[] {
  const maxes = balances.map((b) => maxPctOf(b, total));
  if (isDeficit(balances, total)) {
    return balances.map(() => ({ min: 0, max: 100 }));
  }
  return maxes.map((m, i) => ({
    min: Math.max(0, 100 - maxes.reduce((s, x, xi) => s + (xi === i ? 0 : x), 0)),
    max: Math.min(100, m),
  }));
}

// distribui `rest` (em %) entre `idxs`, proporcional ao saldo, respeitando o
// teto (maxes) de cada um — quem satura sai da rodada e o resto re-divide
// (water-fill). O que não couber (déficit) divide proporcional sem teto.
function waterFill(
  rest: number, balances: number[], maxes: number[], idxs: number[], out: number[],
): void {
  let remaining = rest;
  let open = [...idxs];
  for (let guard = 0; guard < 64 && open.length > 0 && remaining > 0.005; guard++) {
    const weights = open.map((i) => Math.max(0, balances[i]));
    let wsum = weights.reduce((s, w) => s + w, 0);
    if (wsum <= EPS) { weights.forEach((_, j) => { weights[j] = 1; }); wsum = weights.length; }
    let spilled = 0;
    const next: number[] = [];
    open.forEach((i, j) => {
      const share = (weights[j] / wsum) * remaining;
      const room = Math.max(0, maxes[i] - out[i]);
      if (share > room + 0.005) { out[i] += room; spilled += share - room; }
      else { out[i] += share; next.push(i); }
    });
    if (spilled <= 0.005) { remaining = 0; break; }
    remaining = spilled;
    open = next;
  }
  if (remaining > 0.005) {
    const weights = idxs.map((i) => Math.max(0, balances[i]));
    let wsum = weights.reduce((s, w) => s + w, 0);
    if (wsum <= EPS) { weights.forEach((_, j) => { weights[j] = 1; }); wsum = weights.length; }
    idxs.forEach((i, j) => { out[i] += (weights[j] / wsum) * remaining; });
  }
}

// move o slider do fornecedor `moved` para `v`% e redistribui o resto entre
// os demais (proporcional ao saldo, com teto). Soma sempre fecha em 100.
export function normalizePcts(
  pcts: number[], balances: number[], total: number, moved: number, v: number,
): number[] {
  const ranges = pctRanges(balances, total);
  const clamped = Math.min(ranges[moved].max, Math.max(ranges[moved].min, v));
  // os demais recomeçam do zero: o resto do pedido é re-dividido entre eles
  const out = pcts.map(() => 0);
  out[moved] = clamped;
  const others = pcts.map((_, i) => i).filter((i) => i !== moved);
  waterFill(100 - clamped, balances, ranges.map((r) => r.max), others, out);
  // resíduo de ponto flutuante volta para quem foi movido
  out[moved] += 100 - out.reduce((s, x) => s + x, 0);
  return out;
}

export interface SchoolFit {
  used: number[];   // kg reais por fornecedor (escolas inteiras)
  keys: number[];   // índice do fornecedor de cada escola (mesma ordem de `schools`)
  over: boolean[];  // fornecedor recebeu além do saldo?
}

// encaixe automático: escola NUNCA é quebrada em 2 fornecedores.
// Escolas maiores primeiro; cada uma vai para o fornecedor com folga que
// fica mais perto do alvo em % (rodízio — não repetir o último fornecedor
// da escola — desempata). Sem folga para ninguém: o de maior folga restante
// leva (menor estouro, marcado como over).
export function fitSchools(
  schools: SplitSchool[],
  balances: number[],
  targets: number[],
  lastSupplier?: Record<string, string>,
  supplierIds?: string[],
): SchoolFit {
  const used = balances.map(() => 0);
  const keys = schools.map(() => 0);
  const over = balances.map(() => false);
  // ordem determinística (cliente e servidor têm que empatar igual):
  // comparação lexicográfica simples, sem depender de locale do ambiente
  const order = schools
    .map((s, i) => ({ s, i }))
    .sort((a, b) =>
      b.s.quantity - a.s.quantity ||
      (a.s.schoolName < b.s.schoolName ? -1 : a.s.schoolName > b.s.schoolName ? 1 : 0) ||
      (a.s.schoolId < b.s.schoolId ? -1 : 1),
    );
  for (const { s, i } of order) {
    let best = -1;
    let bestDev = 0;
    let bestRot = false;
    for (let k = 0; k < balances.length; k++) {
      if (balances[k] - (used[k] + s.quantity) < -EPS) continue; // não tem folga
      const dev = Math.abs(used[k] + s.quantity - targets[k]);
      const rot = !lastSupplier?.[s.schoolId] || lastSupplier[s.schoolId] !== supplierIds?.[k];
      if (best === -1 || dev < bestDev - EPS || (Math.abs(dev - bestDev) <= EPS && rot && !bestRot)) {
        best = k; bestDev = dev; bestRot = rot;
      }
    }
    if (best === -1) {
      // ninguém tem folga total: maior folga restante = menor estouro
      let room = -Infinity;
      for (let k = 0; k < balances.length; k++) {
        const r = balances[k] - (used[k] + s.quantity);
        if (r > room) { room = r; best = k; }
      }
      if (best >= 0) over[best] = true;
    }
    if (best === -1) best = 0; // salvaguarda
    used[best] += s.quantity;
    keys[i] = best;
  }
  return { used, keys, over };
}
