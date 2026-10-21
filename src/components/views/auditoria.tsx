"use client";

import { useEffect, useState } from "react";
import { api } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollText, LoaderCircle } from "lucide-react";

// Auditoria — minimalista e aberta a TODOS os usuários autenticados
// (pedido do gestor: transparência para a equipe). A trilha é append-only:
// ninguém, nem o Adm, pode apagar ou editar o que está aqui.

interface Log {
  id: string; at: string; user: string; action: string; entity: string;
  entityId: string | null; detail: unknown; reason: string | null;
}

const ACT_CLS: Record<string, string> = {
  FECHAR: "bg-primary/15 text-primary", REABRIR: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  SUPLEMENTO: "bg-amber-500/15 text-amber-700 dark:text-amber-400", DISTRIBUIR: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  DESPACHAR: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400", ESTOQUE: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  LOGIN: "bg-muted text-muted-foreground", SEED: "bg-muted text-muted-foreground",
};

export function AuditoriaView() {
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [filter, setFilter] = useState("todos");

  useEffect(() => {
    api<{ logs: Log[] }>("/api/audit?take=300")
      .then((r) => setLogs(r.logs))
      .catch((e) => toast.error((e as Error).message));
  }, []);

  if (!logs) {
    return <div className="p-8 grid place-items-center text-muted-foreground"><LoaderCircle className="w-6 h-6 animate-spin" /></div>;
  }

  const actions = [...new Set(logs.map((l) => l.action))];
  const shown = filter === "todos" ? logs : logs.filter((l) => l.action === filter);

  return (
    <div className="p-4 sm:p-6 max-w-3xl mx-auto">
      <div className="flex items-center gap-2">
        <ScrollText className="w-4 h-4 text-muted-foreground shrink-0" />
        <h1 className="text-lg font-semibold tracking-tight">Auditoria</h1>
        <span className="text-xs text-muted-foreground hidden sm:block truncate">cada ação, por quem e por quê — nada pode ser apagado</span>
        <div className="ml-auto shrink-0">
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger className="w-40 h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todas as ações</SelectItem>
              {actions.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="mt-3 divide-y text-sm">
        {shown.map((l) => (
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
              {new Date(l.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
            </span>
          </div>
        ))}
        {shown.length === 0 && (
          <div className="py-8 text-center text-muted-foreground flex items-center justify-center gap-2 text-sm">
            <ScrollText className="w-4 h-4" /> nada registrado ainda
          </div>
        )}
      </div>
    </div>
  );
}
