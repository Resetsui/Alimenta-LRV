// v0.6.15 — regras puras da GRADE AO VIVO (sem React, sem banco).
//
// A grade de lançamento recebe células do servidor por dois caminhos: a carga
// completa (produtos, saldos, escolas, células) e o vigia (só células, quando
// algo mudou na semana). Os dois passam por aqui para reaproveitar a leitura
// sem perder o que a pessoa está fazendo na tela:
//
//   · quantidade que ainda não bate com o que o servidor tinha confirmado
//     (gravação em voo, valor que acabou de ser digitado) NÃO é substituída;
//   · célula que mudou por causa de OUTRA pessoa e está na grade ganha um
//     realce — menos a que a própria pessoa está digitando nesse momento;
//   · o medidor de saldo de cada linha conta TODAS as escolas da semana: o
//     que está na grade (ao vivo, com o que foi digitado) + o que foi
//     lançado nas escolas fora dela.

export interface GradeCelulas {
  [schoolId: string]: { [productId: string]: number };
}

export type GradeQuantidades = Record<string, number>;

/**
 * Recalcula as quantidades mostradas na grade a partir das células novas do
 * servidor. Parte do que o servidor confirmou e devolve por cima o que é
 * local: `q[k]` só é preservado quando difere do que o servidor tinha
 * confirmado ANTES (`anterior`) — é gravação em voo ou valor recém-digitado.
 */
export function rebaseQty(
  q: GradeQuantidades,
  anterior: GradeCelulas,
  proximo: GradeCelulas,
  schoolIds: string[],
): GradeQuantidades {
  const out: GradeQuantidades = {};
  for (const sid of schoolIds) {
    const row = proximo[sid];
    if (!row) continue;
    for (const [pid, v] of Object.entries(row)) out[`${sid}:${pid}`] = v;
  }
  for (const [k, v] of Object.entries(q)) {
    const [sid, pid] = k.split(":");
    if (v !== (anterior[sid]?.[pid] ?? 0)) out[k] = v;
  }
  return out;
}

/**
 * Chaves ("escola:produto") das células da grade cujo valor mudou entre duas
 * leituras do servidor. `pular` recebe a chave e devolve true para não
 * realçar (usado para a célula com rascunho aberto).
 */
export function celulasAlteradas(
  anterior: GradeCelulas,
  proximo: GradeCelulas,
  schoolIds: string[],
  pular?: (key: string) => boolean,
): string[] {
  const out: string[] = [];
  for (const sid of schoolIds) {
    const a = anterior[sid] ?? {};
    const b = proximo[sid] ?? {};
    const pids = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const pid of pids) {
      if ((a[pid] ?? 0) === (b[pid] ?? 0)) continue;
      const key = `${sid}:${pid}`;
      if (!pular?.(key)) out.push(key);
    }
  }
  return out;
}

export interface ForaDaGrade {
  /** soma lançada nas escolas FORA da grade */
  qty: number;
  /** quantas escolas fora da grade lançaram o item */
  escolas: number;
}

/**
 * Por produto, quanto foi lançado nas escolas que NÃO estão na grade.
 * O medidor de saldo soma isso ao que está na grade: com várias pessoas
 * lançando ao mesmo tempo, cada uma tem escolas diferentes na tela, e o saldo
 * pertence à semana inteira, não à grade de cada uma.
 */
export function somasForaDaGrade(cells: GradeCelulas, schoolIds: string[]): Map<string, ForaDaGrade> {
  const naGrade = new Set(schoolIds);
  const out = new Map<string, ForaDaGrade>();
  for (const [sid, row] of Object.entries(cells)) {
    if (naGrade.has(sid)) continue;
    for (const [pid, v] of Object.entries(row)) {
      if (!(v > 0)) continue;
      const cur = out.get(pid) ?? { qty: 0, escolas: 0 };
      cur.qty += v;
      cur.escolas += 1;
      out.set(pid, cur);
    }
  }
  return out;
}
