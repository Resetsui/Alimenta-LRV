"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollText, Search, RotateCcw, ChevronDown, ChevronRight } from "lucide-react";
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
  // linhas com os dados técnicos abertos (id do registro → fica fechado por padrão)
  const [abertos, setAbertos] = useState<Set<string>>(() => new Set());

  // busca com meio segundo de paciência (não dispara 1 consulta por tecla)
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 500);
    return () => clearTimeout(t);
  }, [q]);

  const filtering = action !== "todos" || user !== "todos" || entity !== "todos" || debouncedQ.trim() !== "";

  const load = useCallback(() => {
    const p = new URLSearchParams({ take: "300" });
    if (action !== "todos") p.set("action", action);
    if (user !== "todos") p.set("user", user);
    if (entity !== "todos") p.set("entity", entity);
    if (debouncedQ.trim()) p.set("q", debouncedQ.trim());
    api<{ logs: Log[]; facets: Facets }>(`/api/audit?${p.toString()}`)
      .then((r) => { setLogs(r.logs); setFacets(r.facets); })
      .catch((e) => toast.error((e as Error).message));
  }, [action, user, entity, debouncedQ]);

  useEffect(() => { load(); }, [load]);

  const reset = () => { setAction("todos"); setUser("todos"); setEntity("todos"); setQ(""); };
  const alterna = (id: string) => setAbertos((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <div className="p-4 sm:p-6 max-w-3xl mx-auto">
      <PageHeader icon={ScrollText} title="Auditoria" desc={<span className="hidden sm:block truncate">cada ação, por quem e por quê — nada pode ser apagado</span>} className="w-full">
        <span className="text-xs text-muted-foreground shrink-0">
          {logs === null ? "…" : `${logs.length} registro${logs.length === 1 ? "" : "s"}${filtering ? " (filtrados)" : ""}`}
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
                  className="mt-0.5 inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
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
      {logs !== null && logs.length === 300 && (
        <p className="mt-2 text-[11px] text-muted-foreground text-center">
          mostrando os 300 mais recentes{filtering ? " do filtro" : ""} — refine a busca para ver mais
        </p>
      )}
    </div>
  );
}
