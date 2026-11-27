"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollText, Search, RotateCcw, ChevronDown, ChevronRight, Download } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { actionLabel, entityLabel } from "@/lib/audit-text";

// Auditoria — minimalista e aberta a TODOS os usuários autenticados
// (pedido do gestor: transparência para a equipe). A trilha é append-only:
// ninguém, nem o Adm, pode apagar ou editar o que está aqui.
// v0.16 — filtros de verdade (ação, usuário, entidade e busca livre),
// aplicados NO SERVIDOR: achar "quem reabriu a semana X" ficou 1 busca.
// v0.56 — cada linha é uma FRASE em português ("Rosalia fechou a semana
// 08/02"), montada no servidor por lib/audit-text. O que antes ocupava a
// linha — códigos como UPDATE, "produto · cck8rp" e o JSON do detalhe —
// ficou atrás de "detalhes técnicos" (é o que o suporte precisa quando algo
// dá errado, não o que a equipe lê no dia a dia).
// v0.62 (D17) — período (de/até), paginação por acúmulo ("Carregar mais")
// e Exportar CSV gerado no navegador (mesmo padrão do export de Cadastros).
// A carga ganhou guarda de sequência: a resposta de um filtro antigo não
// sobrescreve a do filtro novo.

interface Log {
  id: string; at: string; user: string; action: string; entity: string;
  entityId: string | null; detail: unknown; reason: string | null;
  badge: string; text: string;
}
interface Facets { actions: string[]; users: string[]; entities: string[] }

const ACT_CLS: Record<string, string> = {
  FECHAR: "bg-primary/15 text-primary", REABRIR: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  SUPLEMENTO: "bg-amber-500/15 text-amber-700 dark:text-amber-400", DISTRIBUIR: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  DESPACHAR: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400", ESTOQUE: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  AJUSTE_ESTOQUE: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  LOGIN: "bg-muted text-muted-foreground", SEED: "bg-muted text-muted-foreground",
  BACKUP: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
};
const ACT_DEFAULT_CLS = "bg-sky-500/15 text-sky-700 dark:text-sky-400";

const dtPt = (iso: string): string =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });

export function AuditoriaView() {
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [facets, setFacets] = useState<Facets>({ actions: [], users: [], entities: [] });
  const [action, setAction] = useState("todos");
  const [user, setUser] = useState("todos");
  const [entity, setEntity] = useState("todos");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  // v0.62 (D17) — período (de/até), páginas acumuladas, total do filtro
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportando, setExportando] = useState(false);
  // linhas com os dados técnicos abertos (id do registro → fica fechado por padrão)
  const [abertos, setAbertos] = useState<Set<string>>(() => new Set());
  // v0.62 (D17) — guarda de sequência: só a resposta da carga MAIS RECENTE
  // atualiza a tela (trocar dois filtros rápido não deixa a resposta do
  // filtro antigo sobrescrever a do novo — falha apontada pela auditoria)
  const cargaId = useRef(0);

  // busca com meio segundo de paciência (não dispara 1 consulta por tecla)
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 500);
    return () => clearTimeout(t);
  }, [q]);

  // qualquer mudança de filtro volta para a página 1
  useEffect(() => { setPage(1); }, [action, user, entity, debouncedQ, de, ate]);

  const filtering = action !== "todos" || user !== "todos" || entity !== "todos" || debouncedQ.trim() !== "" || de !== "" || ate !== "";

  const load = useCallback(() => {
    const meuId = ++cargaId.current;
    setBusy(true);
    const p = new URLSearchParams({ take: "300", skip: String((page - 1) * 300) });
    if (action !== "todos") p.set("action", action);
    if (user !== "todos") p.set("user", user);
    if (entity !== "todos") p.set("entity", entity);
    if (debouncedQ.trim()) p.set("q", debouncedQ.trim());
    // o período viaja com o fuso do NAVEGADOR: "de" é a meia-noite local do
    // dia inicial e "até" o fim (23:59:59.999) do dia final — cobre exatamente
    // o que a tela mostra em data/hora
    if (de) p.set("from", new Date(`${de}T00:00:00`).toISOString());
    if (ate) p.set("to", new Date(`${ate}T23:59:59.999`).toISOString());
    api<{ logs: Log[]; facets: Facets; total: number }>(`/api/audit?${p.toString()}`)
      .then((r) => {
        if (meuId !== cargaId.current) return; // resposta de um filtro antigo: descarta
        // página 1 substitui; páginas seguintes ACUMULAM (sem duplicar: a
        // trilha cresce no topo e um skip pode deslizar entre duas cargas)
        setLogs((prev) => (page === 1 || !prev ? r.logs : [...prev, ...r.logs.filter((n) => !prev.some((v) => v.id === n.id))]));
        setFacets(r.facets);
        setTotal(r.total);
      })
      .catch((e) => { if (meuId === cargaId.current) toast.error((e as Error).message); })
      .finally(() => { if (meuId === cargaId.current) setBusy(false); });
  }, [action, user, entity, debouncedQ, de, ate, page]);

  useEffect(() => { load(); }, [load]);

  const reset = () => { setAction("todos"); setUser("todos"); setEntity("todos"); setQ(""); setDe(""); setAte(""); };
  const alterna = (id: string) => setAbertos((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // v0.62 (D17) — CSV gerado NO NAVEGADOR (padrão do export de Cadastros:
  // URL.createObjectURL + <a download>, sem rota nova de download): percorre
  // as páginas do filtro atual até esgotar, com teto de segurança de 5.000
  // linhas (avisa se cortar — o suporte pode refinar o período).
  const exportarCsv = async () => {
    if (logs === null || logs.length === 0) return toast.info("Nada para exportar com esses filtros");
    setExportando(true);
    try {
      const LIMITE = 5000;
      const todas: Log[] = [];
      for (let skip = 0; skip < LIMITE; skip += 300) {
        const p = new URLSearchParams({ take: "300", skip: String(skip) });
        if (action !== "todos") p.set("action", action);
        if (user !== "todos") p.set("user", user);
        if (entity !== "todos") p.set("entity", entity);
        if (debouncedQ.trim()) p.set("q", debouncedQ.trim());
        if (de) p.set("from", new Date(`${de}T00:00:00`).toISOString());
        if (ate) p.set("to", new Date(`${ate}T23:59:59.999`).toISOString());
        const r = await api<{ logs: Log[] }>(`/api/audit?${p.toString()}`);
        todas.push(...r.logs);
        if (r.logs.length < 300) break;
      }
      const cortado = todas.length >= LIMITE;
      // CSV pt-BR para planilha: BOM (Excel lê UTF-8), separador ; e campos
      // entre aspas com " dobrada
      const esc = (v: unknown): string =>
        `"${v === null || v === undefined ? "" : String(v).replaceAll("\"", "\"\"")}"`;
      const linhas = ["data;usuário;ação;tipo;frase;motivo;detalhes técnicos"];
      for (const l of todas) {
        linhas.push([
          esc(dtPt(l.at)),
          esc(l.user),
          esc(l.badge),
          esc(entityLabel(l.entity)),
          esc(l.text),
          esc(l.reason ?? ""),
          esc(`${l.action} · ${l.entity}${l.entityId ? ` · ${l.entityId}` : ""}${l.detail !== null ? ` — ${typeof l.detail === "string" ? l.detail : JSON.stringify(l.detail)}` : ""}`),
        ].join(";"));
      }
      const blob = new Blob(["\uFEFF" + linhas.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `auditoria-lrv-alimenta-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      if (cortado) toast.warning(`CSV cortado em ${LIMITE} linhas — refine o período para exportar tudo`);
      else toast.success(`CSV exportado — ${todas.length} registro${todas.length === 1 ? "" : "s"}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExportando(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-3xl mx-auto">
      <PageHeader icon={ScrollText} title="Auditoria" desc={<span className="hidden sm:block truncate">cada ação, por quem e por quê — nada pode ser apagado</span>} className="w-full">
        <span className="text-xs text-muted-foreground shrink-0">
          {logs === null
            ? "…"
            : `${logs.length}${total !== null && total > logs.length ? ` de ${total}` : ""} registro${logs.length === 1 ? "" : "s"}${filtering ? " (filtrados)" : ""}`}
        </span>
      </PageHeader>

      {/* v0.16 — filtros no servidor: ação, usuário, entidade + busca livre */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Select value={action} onValueChange={setAction}>
          <SelectTrigger className="w-40 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todas as ações</SelectItem>
            {/* v0.56 — a opção mostra o rótulo em português; o valor continua o código da trilha */}
            {facets.actions.map((a) => <SelectItem key={a} value={a}>{actionLabel(a)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={user} onValueChange={setUser}>
          <SelectTrigger className="w-44 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os usuários</SelectItem>
            {facets.users.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={entity} onValueChange={setEntity}>
          <SelectTrigger className="w-44 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os tipos</SelectItem>
            {facets.entities.map((e) => <SelectItem key={e} value={e}>{entityLabel(e)}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="relative flex-1 min-w-40 max-w-xs">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar (quem, escola, produto, motivo…)"
            className="pl-8 h-8 text-xs"
          />
        </div>
        {/* v0.62 (D17) — período: de/até; o dia é o que a tela mostra (fuso local) */}
        <Input type="date" value={de} onChange={(e) => setDe(e.target.value)} className="w-[8.25rem] h-8 text-xs" title="A partir de (inclui o dia)" aria-label="Data inicial" />
        <Input type="date" value={ate} onChange={(e) => setAte(e.target.value)} className="w-[8.25rem] h-8 text-xs" title="Até (inclui o dia)" aria-label="Data final" />
        <Button
          size="sm"
          variant="outline"
          className="h-8 px-2 text-xs"
          onClick={exportarCsv}
          disabled={exportando || logs === null || logs.length === 0}
          title="Exporta TODAS as páginas do filtro atual em CSV (teto de 5.000 linhas)"
        >
          <Download className="w-3.5 h-3.5" /> {exportando ? "exportando…" : "Exportar CSV"}
        </Button>
        {filtering && (
          <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={reset} title="Limpar todos os filtros">
            <RotateCcw className="w-3.5 h-3.5" /> limpar
          </Button>
        )}
      </div>

      <div className="mt-3 divide-y text-sm">
        {logs === null && (
          // v0.30 — linhas pulsando no lugar do spinner
          <div className="py-6 space-y-2.5">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="h-9 rounded-lg bg-accent animate-pulse" />)}
          </div>
        )}
        {logs?.map((l) => {
          const aberto = abertos.has(l.id);
          return (
            <div key={l.id} className="py-2 flex gap-3 items-start">
              <Badge
                variant="secondary"
                className={cn("shrink-0 mt-0.5 text-[10px] justify-center w-[7.25rem] truncate", ACT_CLS[l.action] ?? ACT_DEFAULT_CLS)}
                title={actionLabel(l.action)}
              >
                {l.badge}
              </Badge>
              <div className="min-w-0 flex-1">
                {/* v0.56 — quem + o que, em uma frase */}
                <p className="leading-snug break-words">
                  <span className="font-semibold">{l.user}</span>{" "}
                  <span>{l.text}</span>
                </p>
                {l.reason && (
                  <div className="text-xs mt-0.5 text-amber-700 dark:text-amber-400">motivo: {l.reason}</div>
                )}
                <button
                  type="button"
                  onClick={() => alterna(l.id)}
                  // v0.63 — alvo de toque 36×36 (era 111×16 — seção 3 do relatório)
                  className="mt-0.5 -mb-1 inline-flex min-h-9 items-center gap-0.5 rounded-md px-2 py-2 -mx-2 text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent/60 transition-colors"
                  aria-expanded={aberto}
                  title="Dados como estão gravados no sistema (para o suporte)"
                >
                  {aberto ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} detalhes técnicos
                </button>
                {aberto && (
                  <code className="block mt-1 rounded-md bg-muted px-2 py-1.5 text-[11px] text-muted-foreground break-words whitespace-pre-wrap font-mono">
                    {l.action} · {l.entity}{l.entityId ? ` · ${l.entityId}` : ""}
                    {l.detail !== null && `\n${typeof l.detail === "string" ? l.detail : JSON.stringify(l.detail)}`}
                  </code>
                )}
              </div>
              <span className="text-xs text-muted-foreground shrink-0 tabular-nums">{dtPt(l.at)}</span>
            </div>
          );
        })}
        {logs?.length === 0 && (
          <div className="py-8 text-center text-muted-foreground flex items-center justify-center gap-2 text-sm">
            <ScrollText className="w-4 h-4" />
            {filtering ? "nada encontrado com esses filtros" : "nada registrado ainda"}
          </div>
        )}
      </div>
      {/* v0.62 (D17) — paginação por acúmulo: a página 1 substitui, "Carregar
          mais" soma 300 e junta na lista (sem duplicar) */}
      {logs !== null && total !== null && logs.length < total && (
        <div className="mt-3 flex justify-center">
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setPage((p) => p + 1)} disabled={busy}>
            <ChevronDown className="w-3.5 h-3.5" /> Carregar mais — faltam {total - logs.length}
          </Button>
        </div>
      )}
      {busy && logs !== null && (
        <p className="mt-2 text-[11px] text-muted-foreground text-center">carregando…</p>
      )}
    </div>
  );
}
