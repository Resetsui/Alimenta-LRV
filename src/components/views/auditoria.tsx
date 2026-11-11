"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollText, LoaderCircle, Search, RotateCcw } from "lucide-react";

// Auditoria — minimalista e aberta a TODOS os usuários autenticados
// (pedido do gestor: transparência para a equipe). A trilha é append-only:
// ninguém, nem o Adm, pode apagar ou editar o que está aqui.
// v0.16 — filtros de verdade (ação, usuário, entidade e busca livre),
// aplicados NO SERVIDOR: achar "quem reabriu a semana X" ficou 1 busca.

interface Log {
  id: string; at: string; user: string; action: string; entity: string;
  entityId: string | null; detail: unknown; reason: string | null;
}
interface Facets { actions: string[]; users: string[]; entities: string[] }

const ACT_CLS: Record<string, string> = {
  FECHAR: "bg-primary/15 text-primary", REABRIR: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  SUPLEMENTO: "bg-amber-500/15 text-amber-700 dark:text-amber-400", DISTRIBUIR: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  DESPACHAR: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400", ESTOQUE: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  LOGIN: "bg-muted text-muted-foreground", SEED: "bg-muted text-muted-foreground",
  BACKUP: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
};

export function AuditoriaView() {
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [facets, setFacets] = useState<Facets>({ actions: [], users: [], entities: [] });
  const [action, setAction] = useState("todos");
  const [user, setUser] = useState("todos");
  const [entity, setEntity] = useState("todos");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");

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

  return (
    <div className="p-4 sm:p-6 max-w-3xl mx-auto">
      <div className="flex items-center gap-2 flex-wrap">
        <ScrollText className="w-4 h-4 text-muted-foreground shrink-0" />
        <h1 className="text-lg font-semibold tracking-tight">Auditoria</h1>
        <span className="text-xs text-muted-foreground hidden sm:block truncate">cada ação, por quem e por quê — nada pode ser apagado</span>
        <span className="ml-auto text-xs text-muted-foreground shrink-0">
          {logs === null ? "…" : `${logs.length} registro${logs.length === 1 ? "" : "s"}${filtering ? " (filtrados)" : ""}`}
        </span>
      </div>

      {/* v0.16 — filtros no servidor: ação, usuário, entidade + busca livre */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Select value={action} onValueChange={setAction}>
          <SelectTrigger className="w-36 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todas as ações</SelectItem>
            {facets.actions.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={user} onValueChange={setUser}>
          <SelectTrigger className="w-40 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os usuários</SelectItem>
            {facets.users.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={entity} onValueChange={setEntity}>
          <SelectTrigger className="w-36 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todas as entidades</SelectItem>
            {facets.entities.map((e) => <SelectItem key={e} value={e}>{e}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="relative flex-1 min-w-40 max-w-xs">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar (quem, motivo, detalhe…)"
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
        {logs?.map((l) => (
          <div key={l.id} className="py-2 flex gap-3 items-start">
            <Badge variant="secondary" className={cn("shrink-0 mt-0.5 text-[10px]", ACT_CLS[l.action] ?? "bg-muted")}>{l.action}</Badge>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-semibold">{l.user}</span>
                <span className="text-muted-foreground text-xs">
                  {l.entity}{l.entityId ? ` · ${l.entityId.slice(-6)}` : ""}
                </span>
              </div>
              {l.reason && (
                <div className="text-xs mt-0.5 text-amber-700 dark:text-amber-400">motivo: {l.reason}</div>
              )}
              {typeof l.detail === "object" && l.detail !== null && (
                <code className="text-[11px] text-muted-foreground block mt-0.5 break-words">
                  {JSON.stringify(l.detail)}
                </code>
              )}
            </div>
            <span className="text-xs text-muted-foreground shrink-0 tabular-nums">
              {new Date(l.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })}
            </span>
          </div>
        ))}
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
