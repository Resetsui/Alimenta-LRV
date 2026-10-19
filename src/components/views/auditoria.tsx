"use client";

import { useEffect, useState } from "react";
import { api } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { ScrollText, LoaderCircle, Lock } from "lucide-react";
import { useApp } from "@/store/app-store";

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
  const me = useApp((s) => s.me);
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [filter, setFilter] = useState("todos");

  useEffect(() => {
    api<{ logs: Log[] }>("/api/audit?take=300")
      .then((r) => setLogs(r.logs))
      .catch((e) => toast.error((e as Error).message));
  }, []);

  if (me?.role !== "ADMIN") {
    return (
      <div className="p-8 max-w-3xl mx-auto">
        <div className="rounded-xl border border-dashed p-10 text-center space-y-2">
          <Lock className="w-8 h-8 mx-auto text-muted-foreground" />
          <p className="text-sm text-muted-foreground">A auditoria é restrita ao gestor.</p>
        </div>
      </div>
    );
  }
  if (!logs) {
    return <div className="p-8 grid place-items-center text-muted-foreground"><LoaderCircle className="w-6 h-6 animate-spin" /></div>;
  }

  const actions = [...new Set(logs.map((l) => l.action))];
  const shown = filter === "todos" ? logs : logs.filter((l) => l.action === filter);

  return (
    <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[220px]">
          <h1 className="text-2xl font-bold tracking-tight">Auditoria</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Tudo o que aconteceu, por quem e por quê. Append-only — nada pode ser apagado.</p>
        </div>
        <Select value={filter} onValueChange={setFilter}>
          <SelectTrigger className="w-44 h-9"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todas as ações</SelectItem>
            {actions.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="divide-y text-sm max-h-[74vh] overflow-y-auto thin-scroll">
            {shown.map((l) => (
              <div key={l.id} className="px-4 py-2.5 flex gap-3 items-start">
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
              <div className="p-8 text-center text-muted-foreground flex items-center justify-center gap-2 text-sm">
                <ScrollText className="w-4 h-4" /> nada registrado ainda
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
