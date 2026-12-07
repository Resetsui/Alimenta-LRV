// LRV Alimenta — Auditoria em linguagem de gente (v0.56)
//
// A trilha guarda códigos curtos (ação, entidade, id) e um detalhe em JSON —
// ótimo para consultar, ilegível na tela:
//     produto · cck8rp {"tipo":"INVENTARIO","quantidade":4,"nota":"27/11",…}
// Este módulo traduz CADA formato que as rotas gravam no sign() para uma
// frase em português:
//     Wender Silva  lançou inventário de 4 de Açúcar — observação: 27/11
//
// Módulo PURO (sem banco): a rota /api/audit monta a frase e devolve pronta,
// e a tela usa os mesmos rótulos nos filtros.
//
// Manutenção: quem criar uma ação nova no sign() precisa (1) registrá-la em
// ACTION_LABEL e (2) escrever o caso em describe(). Formato que não tem caso
// próprio cai no genérico (chaves traduzidas, nulos escondidos) — a tela
// nunca quebra, só fica menos específica.

import { ROLE_LABEL } from "./roles";
import { PHASES } from "./phases";

export type AuditDetail = Record<string, unknown> | string | null;
// id → nome, resolvido pela rota (semana → "08/02"; escola, produto,
// fornecedor e usuário → nome). Id que não existe mais (cadastro excluído)
// simplesmente não está no mapa — a frase usa o que tem no detalhe.
export type AuditNames = Record<string, string>;

// rótulo curto do selo, por ação
export const ACTION_LABEL: Record<string, string> = {
  CREATE: "Cadastro",
  UPDATE: "Alteração",
  DELETE: "Exclusão",
  ESTOQUE: "Estoque",
  FECHAR: "Fechamento",
  REABRIR: "Reabertura",
  DISTRIBUIR: "Distribuição",
  DESPACHAR: "Despacho",
  SUPLEMENTO: "Guia suplementar",
  // v0.6.9 — ações da aba Vínculos e do reset apareciam com o nome cru
  CONFIRMAR_DUPLICATA: "Vínculo (está correto)",
  REABRIR_DUPLICATA: "Vínculo (reabrir par)",
  DESIGNORAR_CONTRATO: "Vínculo (deixar de ignorar)",
  MESCLAR_PRODUTO: "Vínculo (mesclar)",
  RESET_TESTES: "Reset de testes",
  CONFERIR: "Conferência",
  RESOLVER_CONFERENCIA: "Conferência",
  LANÇAR: "Lançamento",
  REORDENAR: "Ordem",
  RENOMEAR_CATEGORIA: "Categoria",
  PREPARAR_ANO: "Calendário",
  SYNC_SALDOS: "Saldos do contratos",
  SEND_BANDEJA: "Bandeja do contratos",
  LOGIN: "Acesso",
  // v0.6.15 — senha criada pela própria pessoa na tela de primeiro acesso
  SENHA_PRIMEIRO_ACESSO: "Primeiro acesso",
  BACKUP: "Backup",
  SEED: "Carga inicial",
  CONTAGEM_INICIAR: "Contagem",
  CONTAGEM_CONCLUIR: "Contagem",
  CONTAGEM_CANCELAR: "Contagem",
  CONTAGEM_REABRIR: "Contagem",
  AJUSTE_ESTOQUE: "Ajuste de estoque",
};
export const actionLabel = (action: string): string => ACTION_LABEL[action] ?? action;

const ENTITY_LABEL: Record<string, string> = {
  produto: "produto",
  fornecedor: "fornecedor",
  escola: "escola",
  usuário: "usuário",
  semana: "semana",
  lancamento: "lançamento",
  guia: "guia",
  "item licitado": "item licitado",
  "rotas de fornecedor": "rotas de fornecedor",
  categoria: "categoria",
  ano: "ano",
  saldos: "saldos do contratos",
  bandeja: "bandeja do contratos",
  "pedido extra": "pedido extra",
  sessão: "sessão",
  sistema: "sistema",
  atribuição: "atribuição de escolas",
  contagem: "contagem de estoque",
};
// rótulo da entidade para o filtro e para o genérico
export const entityLabel = (entity: string): string => ENTITY_LABEL[entity] ?? entity;

// chaves que o genérico conhece (formato sem caso próprio) e as contagens do backup
const KEY_LABEL: Record<string, string> = {
  nome: "nome", name: "nome", de: "de", para: "para", note: "observação", nota: "observação",
  motivo: "motivo", reason: "motivo", ativo: "ativo", active: "situação", quantidade: "quantidade",
  tipo: "tipo", role: "papel", email: "e-mail", telefone: "telefone", phone: "telefone",
  cnpj: "CNPJ", contrato: "contrato", contractNumber: "contrato", escola: "escola",
  semana: "semana", produto: "produto", categoria: "categoria", itens: "itens",
  usuarios: "usuários", anos: "anos", semanas: "semanas", escolas: "escolas", produtos: "produtos",
  fornecedores: "fornecedores", itensLicitados: "itens licitados", atribuicoes: "atribuições de escolas",
  lancamentos: "lançamentos", encaixes: "encaixes", pedidos: "pedidos", itensPedidos: "itens de pedido",
  guias: "guias", itensGuias: "itens de guia", movimentos: "movimentos de estoque",
  auditoria: "registros de auditoria", recebimentos: "recebimentos",
  contagens: "contagens de estoque", itensContagens: "itens de contagem",
};

// ─── formatadores ───────────────────────────────────────────────────────────
const obj = (d: unknown): Record<string, unknown> =>
  d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : {};
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const qty = (v: unknown): string => {
  const x = num(v);
  return x === null ? String(v ?? "?") : x.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
};
const money = (v: unknown): string => {
  const x = num(v) ?? (typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
  return x === null ? "—" : x.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
};
const plural = (n: number, um: string, varios: string): string => `${qty(n)} ${n === 1 ? um : varios}`;
const joinPt = (items: string[]): string =>
  items.length <= 1 ? items.join("")
    : items.length === 2 ? `${items[0]} e ${items[1]}`
    : `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}`;
// listas longas (escolas sem lançamento, itens em déficit…): mostra 6 e resume o resto
const resumo = (items: string[], max = 6): string =>
  items.length > max ? `${items.slice(0, max).join(", ")} e mais ${qty(items.length - max)}` : joinPt(items);
const simNao = (v: unknown): string => (v ? "sim" : "não");
const ativo = (v: unknown): string => (v ? "ativo" : "inativo");
const dirTxt = (v: unknown): string => (str(v) === "up" ? "para cima" : "para baixo");
// "Semana 08/02" → "08/02"
const semanaDe = (v: unknown): string => str(v).replace(/^semana\s+/i, "");
const phaseLabel = (v: unknown): string => PHASES[str(v)]?.label ?? str(v);
const originLabel = (v: unknown): string => (str(v) === "AF" ? "agricultura familiar" : str(v) === "MERCADO" ? "mercado/indústria" : str(v));

// "campo: valor" dos CADASTROS. O detalhe do sign() não diz o que MUDOU, só o
// que foi gravado — então valor vazio (null/"") não some: aparece como
// "sem preenchimento: CNPJ, e-mail" (é o que de fato está no cadastro).
const fields = () => {
  const cheios: string[] = [];
  const vazios: string[] = [];
  return {
    add(label: string, v: unknown, fmt: (v: unknown) => string = str): void {
      if (v === undefined) return;
      if (v === null || v === "" || (Array.isArray(v) && v.length === 0)) vazios.push(label);
      else cheios.push(`${label}: ${fmt(v)}`);
    },
    raw(txt: string): void { if (txt) cheios.push(txt); },
    text(): string {
      const out: string[] = [];
      if (cheios.length) out.push(cheios.join(" · "));
      if (vazios.length) out.push(`sem preenchimento: ${joinPt(vazios)}`);
      return out.length ? ` — ${out.join(" · ")}` : "";
    },
  };
};
// preço do 2º semestre aceita null = "só há preço no 1º" — não é campo esquecido
const preco2 = (f: ReturnType<typeof fields>, v: unknown): void => {
  if (v === undefined) return;
  f.raw(v === null ? "preço ref. 2º sem: removido" : `preço ref. 2º sem: ${money(v)}`);
};

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string | null;
  detail?: unknown;
  names?: AuditNames;
}

// Frase do registro, começando pelo verbo no passado (a tela põe o nome de
// quem na frente: "Rosalia Silva fechou a semana 08/02"). Quem fez NÃO entra
// aqui — a trilha guarda em userName.
export function describe(entry: AuditEntry): string {
  const { action, entity } = entry;
  const d = obj(entry.detail);
  const names = entry.names ?? {};
  const id = entry.entityId ?? "";
  // nome pelo id — ou o texto que veio no detalhe, ou o próprio id
  const nm = (fallback = ""): string => names[id] || fallback || id;
  const wk = (): string => semanaDe(names[id]) || semanaDe(d.label) || semanaDe(d.semana) || id;
  const school = (): string => names[str(d.escola)] || str(d.escola) || "escola";
  const n = (k: string): number => num(d[k]) ?? 0;

  switch (action) {
    // ── cadastros ──────────────────────────────────────────────────────────
    case "CREATE": {
      if (entity === "fornecedor") return `cadastrou o fornecedor ${str(d.nome) || nm()}`;
      if (entity === "produto") return `cadastrou o produto ${str(d.nome) || nm()} na categoria ${str(d.categoria)}`;
      if (entity === "escola") return `cadastrou a escola ${str(d.nome) || nm()}`;
      if (entity === "usuário") {
        const aguarda = d.primeiroAcesso === true ? " (aguarda o primeiro acesso)" : "";
        return `cadastrou o usuário ${str(d.nome) || nm()} como ${ROLE_LABEL[str(d.role)] ?? str(d.role)}${aguarda}`;
      }
      if (entity === "pedido extra") {
        const fim = [str(d.motivo) ? `motivo: ${str(d.motivo)}` : "", str(d.destino) ? `destino: ${str(d.destino)}` : ""].filter(Boolean);
        return `criou pedido extra para ${str(d.fornecedor)} — ${plural(n("itens"), "item", "itens")} em ${plural(n("linhas"), "linha", "linhas")}${fim.length ? ` · ${fim.join(" · ")}` : ""}`;
      }
      break;
    }

    case "DELETE": {
      if (entity === "fornecedor") {
        // "excluir" com histórico NÃO apaga: inativa o fornecedor e os itens
        // licitados dele (os pedidos antigos continuam batendo)
        const modo = str(d.modo) || "excluído";
        const hist = d.itensLicitadosDesativados === undefined
          ? ""
          : `: ${plural(n("itensLicitadosDesativados"), "item licitado desativado", "itens licitados desativados")}, ${plural(n("pedidos"), "pedido no histórico", "pedidos no histórico")} e ${plural(n("encaixes"), "encaixe no histórico", "encaixes no histórico")}`;
        return `pediu para excluir o fornecedor ${str(d.nome) || nm()} — ${modo}${hist}`;
      }
      if (entity === "produto") return `excluiu o produto ${str(d.nome) || nm()}${str(d.categoria) ? ` da categoria ${str(d.categoria)}` : ""}`;
      if (entity === "escola") return `excluiu a escola ${str(d.nome) || nm()}`;
      if (entity === "usuário") return `excluiu o usuário ${str(d.nome) || nm()}${str(d.email) ? ` (${str(d.email)})` : ""}`;
      break;
    }

    case "UPDATE": {
      if (entity === "semana") {
        const de = semanaDe(d.de), para = semanaDe(d.para);
        if (d.deslocadas !== undefined) {
          // atalho "deslocar as semanas seguintes junto"
          const dias = n("dias");
          return `deslocou o início da semana de ${de} para ${para} e arrastou ${plural(n("deslocadas"), "semana seguinte", "semanas seguintes")} (${dias > 0 ? "+" : ""}${qty(dias)} ${dias === 1 ? "dia" : "dias"})`;
        }
        // "note" ausente = a observação não foi tocada; null = salva em branco
        const nota = "note" in d ? (str(d.note) ? ` — observação: ${str(d.note)}` : " — sem observação") : "";
        if (para === "datas") return `alterou as datas da semana ${de} (fechamento, vans e consumo)${nota}`;
        if (para && para !== de) return `deslocou o início da semana de ${de} para ${para}${nota}`;
        return `editou a semana ${de} — início mantido${nota}`;
      }
      if (entity === "fornecedor") {
        // o PUT grava {telefone, contrato}; o PATCH, {phone, contractNumber}
        const f = fields();
        f.add("CNPJ", d.cnpj);
        f.add("e-mail", d.email);
        f.add("telefone", "telefone" in d ? d.telefone : d.phone);
        f.add("contrato nº", "contrato" in d ? d.contrato : d.contractNumber);
        if (d.isAF !== undefined) f.raw(`agricultura familiar: ${simNao(d.isAF)}`);
        if (d.active !== undefined) f.raw(`situação: ${ativo(d.active)}`);
        return `alterou o cadastro do fornecedor ${str(d.nome) || str(d.name) || nm("fornecedor")}${f.text()}`;
      }
      if (entity === "rotas de fornecedor") {
        const rotas = Array.isArray(d.rotas) ? d.rotas.map(String) : [];
        return `definiu as rotas de entrega de ${str(d.fornecedor) || nm("fornecedor")}: ${rotas.length ? resumo(rotas) : "nenhuma"}`;
      }
      if (entity === "item licitado") {
        // nome: o que veio no detalhe (renomeação) ou o resolvido pela rota
        // ("Açúcar · Prime Norte"); sem nenhum dos dois, a referência do id
        const alvo = names[id] || str(d.licitName) || `ref. ${id}`;
        const f = fields();
        f.add("nome licitado", d.licitName);
        if ("balance" in d) f.raw(`saldo: ${money(d.balance)}`);
        f.add("capacidade", d.capacity, money);
        if ("price" in d) f.raw(`preço de referência: ${money(d.price)}`);
        preco2(f, d.price2);
        if ("active" in d) f.raw(`situação: ${ativo(d.active)}`);
        return `alterou o item licitado ${alvo}${f.text()}`;
      }
      if (entity === "usuário") {
        const f = fields();
        if ("role" in d) f.raw(`papel: ${ROLE_LABEL[str(d.role)] ?? str(d.role)}`);
        f.add("e-mail", d.email);
        if ("active" in d) f.raw(`situação: ${ativo(d.active)}`);
        // v0.6.15 — ações de acesso (redefinir acesso / renovar convite)
        if (typeof d.acesso === "string") f.raw(`acesso ${d.acesso}`);
        if (typeof d.convite === "string") f.raw(`convite de primeiro acesso ${d.convite}`);
        // registros antigos: o Adm definia a senha da conta diretamente
        if (d.password) f.raw("senha redefinida");
        return `alterou o usuário ${str(d.name) || nm("usuário")}${f.text()}`;
      }
      if (entity === "produto") {
        const f = fields();
        f.add("unidade", d.unit);
        f.add("categoria", d.category);
        if ("origin" in d) f.raw(`origem: ${originLabel(d.origin)}`);
        if ("isStockable" in d) f.raw(`estocável (sai do CD): ${simNao(d.isStockable)}`);
        f.add("marca aprovada", d.approvedBrand);
        f.add("código CD", d.licitCode);
        if ("price" in d) f.raw(`preço de referência: ${money(d.price)}`);
        preco2(f, d.price2);
        if ("active" in d) f.raw(`situação: ${ativo(d.active)}`);
        return `alterou o produto ${str(d.name) || nm("produto")}${f.text()}`;
      }
      if (entity === "escola") {
        const f = fields();
        f.add("fase", d.phase, phaseLabel);
        f.add("rota", d.route);
        if ("isProduction" in d) f.raw(`produção própria (padaria): ${simNao(d.isProduction)}`);
        if ("studentsPartial" in d || "studentsIntegral" in d) f.raw(`alunos: ${qty(d.studentsPartial)} parcial + ${qty(d.studentsIntegral)} integral`);
        if ("mealsPerDay" in d) f.raw(`refeições por dia: ${qty(d.mealsPerDay)}`);
        if ("contactName" in d || "contactPhone" in d) {
          f.raw(`contato: ${[str(d.contactName), str(d.contactPhone)].filter(Boolean).join(" · ") || "—"}`);
        }
        if ("cookEmails" in d) f.raw(`e-mails das cozinheiras: ${Array.isArray(d.cookEmails) ? (d.cookEmails as unknown[]).map(String).filter(Boolean).join(", ") || "—" : str(d.cookEmails) || "—"}`);
        if ("active" in d) f.raw(`situação: ${ativo(d.active)}`);
        return `alterou o cadastro da escola ${str(d.name) || nm("escola")}${f.text()}`;
      }
      if (entity === "atribuição") {
        return `definiu as escolas de ${nm("usuário")}: ${plural(n("escolas"), "escola", "escolas")}`;
      }
      break;
    }

    // ── movimentos do CD ───────────────────────────────────────────────────
    case "ESTOQUE": {
      const tipo = str(d.tipo);
      const produto = str(d.produto) || nm("produto");
      const q = qty(d.quantidade);
      const verbo: Record<string, string> = {
        INVENTARIO: "lançou inventário de",
        ENTRADA: "deu entrada de",
        DEVOLUCAO: "registrou devolução de",
        PERDA: "registrou perda de",
        BAIXA: "deu baixa de",
        AJUSTE_POS: "ajustou para cima o estoque de",
        AJUSTE_NEG: "ajustou para baixo o estoque de",
      };
      const base = verbo[tipo] ? `${verbo[tipo]} ${q} de ${produto}` : `movimentou ${q} de ${produto} (${tipo})`;
      const fim = [str(d.nf) ? `NF ${str(d.nf)}` : "", str(d.nota) ? `observação: ${str(d.nota)}` : ""].filter(Boolean);
      return fim.length ? `${base} — ${fim.join(" · ")}` : base;
    }

    // ── contagem física e ajuste (v0.56) ───────────────────────────────────
    case "CONTAGEM_INICIAR":
      return `iniciou a contagem de estoque nº ${str(d.numero) || nm("—")}${str(d.observacao) ? ` — observação: ${str(d.observacao)}` : ""}`;
    case "CONTAGEM_CONCLUIR": {
      // {numero, itens, contados, divergentes, abaixoDoComprometido}
      const parts = [
        plural(n("contados") || n("itens"), "item contado", "itens contados"),
        plural(n("divergentes"), "com diferença", "com diferença"),
      ];
      if (n("abaixoDoComprometido") > 0) {
        parts.push(`${plural(n("abaixoDoComprometido"), "contado", "contados")} abaixo do comprometido com as escolas`);
      }
      return `concluiu a contagem de estoque nº ${str(d.numero) || nm("—")} — ${parts.join(", ")}`;
    }
    case "CONTAGEM_REABRIR":
      return `reabriu a contagem de estoque nº ${str(d.numero) || nm("—")} para editar`;
    case "CONTAGEM_CANCELAR":
      return `cancelou a contagem de estoque nº ${str(d.numero) || nm("—")}${str(d.motivo) ? ` — motivo: ${str(d.motivo)}` : ""}`;
    case "AJUSTE_ESTOQUE": {
      // pela contagem: {numero, itens, aumentos, reducoes, produtos:[{produto, de, para}]}
      if (entity === "contagem") {
        const lista = arr(d.produtos).map((p) => `${str(p.produto)} (${qty(p.de)} → ${qty(p.para)})`);
        return `ajustou o estoque pela contagem nº ${str(d.numero) || nm("—")}: ${plural(n("itens") || lista.length, "item", "itens")} (${plural(n("aumentos"), "para cima", "para cima")}, ${plural(n("reducoes"), "para baixo", "para baixo")})${lista.length ? ` — ${resumo(lista)}` : ""}`;
      }
      // ajuste manual avulso: {tipo: "manual", produto, de, para, motivo}
      const de = num(d.de), para = num(d.para);
      const delta = de !== null && para !== null ? para - de : null;
      return `fez ajuste manual no estoque de ${str(d.produto) || nm("produto")}: de ${qty(d.de)} para ${qty(d.para)}${delta !== null ? ` (${delta > 0 ? "+" : ""}${qty(delta)})` : ""}${str(d.motivo) ? ` — motivo: ${str(d.motivo)}` : ""}`;
    }

    // ── semana ─────────────────────────────────────────────────────────────
    case "FECHAR": {
      const deficits = arr(d.deficits), semLic = arr(d.semLicitacao), semLanc = arr(d.escolasSemLancamento);
      const parts = [plural(n("reservas"), "reserva de estoque criada", "reservas de estoque criadas")];
      if (deficits.length) {
        parts.push(`${plural(deficits.length, "item sem saldo no CD para reservar", "itens sem saldo no CD para reservar")}: ${resumo(deficits.map((x) => `${str(x.name)} (faltam ${qty(x.deficit)}${str(x.unit) ? ` ${str(x.unit)}` : ""})`))}`);
      }
      if (semLic.length) parts.push(`${plural(semLic.length, "item pedido sem item licitado", "itens pedidos sem item licitado")}: ${resumo(semLic.map((x) => str(x.name)))}`);
      if (semLanc.length) parts.push(`${plural(semLanc.length, "escola sem lançamento", "escolas sem lançamento")}: ${resumo(semLanc.map((x) => str(x.name) || names[str(x.schoolId)] || "escola"))}`);
      return `fechou a semana ${wk()} — ${parts.join(" · ")}`;
    }
    case "REABRIR":
      return `reabriu a semana ${wk()} — ${plural(n("releases"), "reserva devolvida ao saldo", "reservas devolvidas ao saldo")}`;
    case "DISTRIBUIR":
      return `distribuiu a semana ${wk()} — ${plural(n("produtos"), "produto", "produtos")} dividido${n("produtos") === 1 ? "" : "s"}, ${plural(n("pedidos"), "pedido a fornecedor", "pedidos a fornecedores")} e ${plural(n("guias"), "guia do CD", "guias do CD")}`;
    case "PREPARAR_ANO":
      return `gerou o calendário de ${str(d.value)} — ${plural(n("semanas"), "semana", "semanas")}`;
    case "REORDENAR":
      return entity === "categoria"
        ? `moveu a categoria ${str(d.categoria)} ${dirTxt(d.direção)}${Array.isArray(d.ordem) ? ` — ordem: ${(d.ordem as unknown[]).map(String).join(" › ")}` : ""}`
        : `moveu o produto ${str(d.produto) || nm()} ${dirTxt(d.direção)} na grade`;
    case "RENOMEAR_CATEGORIA":
      return `renomeou a categoria "${str(d.de)}" para "${str(d.para)}" — ${plural(n("produtos"), "produto atualizado", "produtos atualizados")}`;
    case "SEND_BANDEJA": {
      const parts = [plural(n("fornecedores"), "fornecedor", "fornecedores"), plural(n("itens"), "item", "itens")];
      if (n("estocaveisIgnorados") > 0) parts.push(`${plural(n("estocaveisIgnorados"), "item estocável fora", "itens estocáveis fora")} (não passam pela bandeja)`);
      const extra: string[] = [];
      const reenv = Array.isArray(d.reenviados) ? d.reenviados.map(String) : [];
      if (reenv.length) extra.push(`reenviados após recusa lá: ${resumo(reenv)}`);
      const rec = Array.isArray(d.recusadosNaoEnviados) ? d.recusadosNaoEnviados.map(String) : [];
      if (rec.length) extra.push(`não reenviados (recusados lá): ${resumo(rec)}`);
      return `enviou para a bandeja do contratos a semana ${semanaDe(d.semana)}${str(d.entrega) ? ` (entrega em ${str(d.entrega)})` : ""} — ${parts.join(", ")}${extra.length ? ` · ${extra.join(" · ")}` : ""}`;
    }

    // ── lançamento e conferência ───────────────────────────────────────────
    case "LANÇAR":
      return `iniciou o lançamento de ${school()} na semana ${semanaDe(d.semana) || wk()}`;
    case "CONFERIR": {
      const base = `fez a conferência (2ª digitação) de ${school()} na semana ${wk()}`;
      if (d.vazio) {
        const f = n("faltaram");
        return `${base} — sem valor digitado: ${plural(f, "item da 1ª digitação ficou", "itens da 1ª digitação ficaram")} como não conferido${f === 1 ? "" : "s"}`;
      }
      return `${base} — ${plural(n("conferidos"), "item conferido", "itens conferidos")}, ${plural(n("divergentes"), "divergente", "divergentes")} e ${plural(n("faltaram"), "não digitado", "não digitados")}`;
    }
    case "RESOLVER_CONFERENCIA":
      return `resolveu as divergências da conferência de ${school()} na semana ${wk()} — ${plural(n("aplicados"), "valor definido", "valores definidos")}, ${plural(n("removidos"), "linha removida", "linhas removidas")}`;
    case "DESPACHAR":
      return `confirmou o despacho da guia nº ${str(d.numero) || nm("guia")} para ${school()} — ${plural(n("itens"), "item", "itens")} · semana ${semanaDe(d.semana) || wk()}${d.lote ? " (lote da rota)" : ""}`;
    case "CONFIRMAR_DUPLICATA":
      return `marcou o par como correto (não é duplicata) — ${str(d.par).replace("|", " × ")}`;
    case "REABRIR_DUPLICATA":
      return `reabriu o par para nova análise — ${str(d.par).replace("|", " × ")}`;
    case "DESIGNORAR_CONTRATO":
      return `tirou da lista de ignorados do contrato o item “${str(d.nomeNormalizado)}” — volta a casar na próxima sincronização`;
    case "MESCLAR_PRODUTO":
      return `mesclou produtos — manteve “${str(d.manter)}” e removeu “${str(d.remover)}” (${n("itensMovidos")} de fornecedor movidos, ${n("itensFundidos")} fundidos)`;
    case "RESET_TESTES":
      return "rodou o reset de testes (catálogo, lançamentos e semanas de teste)";
    case "SUPLEMENTO":
      return `gerou guia suplementar para ${school()} — ${plural(n("itens"), "item", "itens")} · semana ${semanaDe(d.semana) || wk()}`;

    // ── sistema ────────────────────────────────────────────────────────────
    case "SYNC_SALDOS": {
      const via = ({ manual: "a pedido", auto: "ao abrir o sistema", cron: "pela rotina diária" } as Record<string, string>)[str(d.via)] ?? str(d.via);
      const parts = [
        plural(n("lidos"), "item lido", "itens lidos"),
        plural(n("atualizados"), "atualizado", "atualizados"),
        plural(n("inalterados"), "sem alteração", "sem alteração"),
        plural(n("criados"), "novo", "novos"),
      ];
      const extras: string[] = [];
      const mais = (k: string, um: string, varios: string): void => { if (n(k) > 0) extras.push(plural(n(k), um, varios)); };
      mais("fornecedoresCriados", "fornecedor criado", "fornecedores criados");
      mais("produtosCriados", "produto criado", "produtos criados");
      mais("licitPreenchidos", "item licitado preenchido", "itens licitados preenchidos");
      mais("fornecedoresRemovidos", "fornecedor removido", "fornecedores removidos");
      mais("agregados", "saldo agregado", "saldos agregados");
      mais("semSaldoNoContratos", "item sem saldo no contratos", "itens sem saldo no contratos");
      // v0.6.10 — ciclo do contrato
      mais("foraDoContrato", "item desativado — fora do contratos", "itens desativados — fora do contratos");
      mais("reativados", "item reativado", "itens reativados");
      mais("preco1SemRestaurado", "item com o 1º sem recuperado do produto", "itens com o 1º sem recuperado do produto");
      if (Array.isArray(d.contratosVencidos) && d.contratosVencidos.length > 0) {
        extras.push(
          `${plural(d.contratosVencidos.length, "contrato vencido", "contratos vencidos")} — saldo não contado `
          + `(${(d.contratosVencidos as unknown[]).map(str).filter(Boolean).join(", ")})`,
        );
      }
      let rec = "";
      if (d.recebimentos === "ponte indisponível") rec = " · recebimentos: ponte com o contratos indisponível";
      else if ("itens" in obj(d.recebimentos)) {
        const r = obj(d.recebimentos);
        const nn = (k: string): number => num(r[k]) ?? 0;
        rec = ` · recebimentos: ${plural(nn("itens"), "item", "itens")} (${plural(nn("entradas"), "entrada", "entradas")}, ${plural(nn("ajustes"), "ajuste", "ajustes")}, ${plural(nn("entregaDireta"), "entrega direta", "entregas diretas")})`;
      }
      return `sincronizou os saldos do contratos (${via}) — ${parts.join(", ")}${extras.length ? ` · ${extras.join(", ")}` : ""}${rec}`;
    }
    case "BACKUP": {
      // contagens por tabela, só as que têm algo
      const pares = Object.entries(d)
        .filter(([, v]) => num(v) !== null && num(v) !== 0)
        .map(([k, v]) => `${qty(v)} ${KEY_LABEL[k] ?? k}`);
      return `gerou o backup completo — ${resumo(pares, 10)}`;
    }
    case "LOGIN": {
      // v0.6.15 — o detalhe pode trazer " · primeiro acesso (senha a cadastrar)"
      // depois do papel, quando a pessoa entrou só com o e-mail
      const [papelBruto, ...resto] = str(entry.detail).split(" · ");
      const primeiro = resto.some((t) => t.includes("primeiro acesso"));
      const papel = ROLE_LABEL[papelBruto] ?? papelBruto;
      return `entrou no sistema como ${papel || "usuário"}${primeiro ? " — primeiro acesso (senha a cadastrar)" : ""}`;
    }
    case "SENHA_PRIMEIRO_ACESSO":
      return "cadastrou a senha de primeiro acesso";
    case "SEED":
      return `carregou os dados iniciais do sistema${typeof entry.detail === "string" ? ` — ${entry.detail}` : ""}`;
  }

  // ── genérico: formato sem caso próprio ───────────────────────────────────
  const verbos: Record<string, string> = { CREATE: "cadastrou", UPDATE: "alterou", DELETE: "excluiu" };
  const resto = Object.entries(d)
    .filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== true)
    .map(([k, v]) => `${KEY_LABEL[k] ?? k}: ${typeof v === "object" ? JSON.stringify(v) : typeof v === "number" ? qty(v) : String(v)}`)
    .join(" · ");
  return `${verbos[action] ?? `registrou (${action})`} ${entityLabel(entity)}${resto ? ` — ${resto}` : ""}`;
}
