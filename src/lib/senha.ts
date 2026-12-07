// v0.6.15 — regras da senha de primeiro acesso (puras: sem React, sem banco).
// A mesma função roda na tela (para avisar enquanto a pessoa digita) e no
// servidor (para não aceitar senha que só passou porque a tela foi contornada).

export const SENHA_MIN = 8;
// bcrypt só considera os primeiros 72 bytes — senha maior seria aceita e
// gravada cortada, e a pessoa não conseguiria entender por que não entra
export const SENHA_MAX = 72;

// senhas mais óbvias (a lista é pequena de propósito: as regras de formato
// acima já barram a maior parte; estas são as que passariam nas regras)
const COMUNS = new Set([
  "12345678", "123456789", "1234567890", "password", "password1", "senha123",
  "senha1234", "qwerty123", "abcd1234", "alimentacao", "alimentacao1", "lrvalimenta",
]);

export interface RegraSenha {
  id: "tamanho" | "letraNumero" | "pessoal" | "comum";
  rotulo: string;
  ok: boolean;
}

const normalizar = (t: string) =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, "");
// o mesmo sem pontos, arroba, hífen… ("Maria.Souza" e "MariaSouza" são a mesma coisa)
const semPontuacao = (t: string) => t.replace(/[^a-z0-9]/g, "");

/** Devolve as regras com o resultado de cada uma — na ordem em que aparecem na tela. */
export function regrasSenha(senha: string, pessoa: { email: string; name: string }): RegraSenha[] {
  const s = normalizar(senha);
  const sCompacta = semPontuacao(s);
  const localEmail = normalizar(pessoa.email.split("@")[0] ?? "");
  const nomes = pessoa.name.trim().split(/\s+/).map(normalizar).filter(Boolean);
  // "Maria de Souza" → também "mariasouza" (quem usa o nome como senha não
  // costuma digitar o "de")
  const primeiroUltimo = nomes.length > 1 ? `${nomes[0]}${nomes[nomes.length - 1]}` : "";
  const partesPessoais = [
    normalizar(pessoa.email), localEmail, normalizar(pessoa.name), primeiroUltimo,
    semPontuacao(localEmail), semPontuacao(normalizar(pessoa.name)),
  ].filter((p) => p.length >= 4);
  const parecePessoal = partesPessoais.some((p) => s.includes(p) || sCompacta.includes(p));
  return [
    {
      id: "tamanho",
      rotulo: `Pelo menos ${SENHA_MIN} caracteres`,
      ok: senha.length >= SENHA_MIN && senha.length <= SENHA_MAX,
    },
    {
      id: "letraNumero",
      rotulo: "Pelo menos uma letra e um número",
      ok: /[a-zA-Z]/.test(senha) && /[0-9]/.test(senha),
    },
    {
      id: "pessoal",
      rotulo: "Não pode ser o seu e-mail ou o seu nome",
      ok: s.length === 0 || !parecePessoal,
    },
    {
      id: "comum",
      rotulo: "Não pode ser uma senha óbvia (12345678, senha123…)",
      ok: s.length === 0 || !COMUNS.has(s),
    },
  ];
}

/** Válida a senha no servidor: devolve o motivo quando não serve. */
export function problemaSenha(senha: string, pessoa: { email: string; name: string }): string | null {
  if (typeof senha !== "string") return "Senha inválida";
  if (senha.length < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres`;
  if (senha.length > SENHA_MAX) return `A senha precisa ter no máximo ${SENHA_MAX} caracteres`;
  const quebrada = regrasSenha(senha, pessoa).find((r) => !r.ok);
  return quebrada ? quebrada.rotulo : null;
}

/** O convite de primeiro acesso ainda vale? (sem prazo = não vale) */
export function conviteValido(expiraEm: Date | null | undefined, agora = Date.now()): boolean {
  return !!expiraEm && expiraEm.getTime() > agora;
}

// prazo do convite: quem não cadastrar a senha nesse período precisa que o
// Adm renove (o acesso sem senha deixa de valer no minuto seguinte)
export const CONVITE_DIAS = 7;
export const conviteAte = (agora = Date.now()): Date => new Date(agora + CONVITE_DIAS * 86400000);
