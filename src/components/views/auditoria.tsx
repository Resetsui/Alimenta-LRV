"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { AnimatePresence, motion } from "framer-motion";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollText, Search, RotateCcw, ChevronDown, ChevronRight, Download } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { NutritionistLoader } from "@/components/nutritionist-loader";
import { EmptyIllustration } from "@/components/empty-illustration";
import { actionLabel, entityLabel } from "@/lib/audit-text";

interface Log {
  id: string; at: string; user: string; action: string; entity: string;
  entityId: string | null; detail: unknown; reason: string | null;
  badge: string; text: string;
}
interface Facets { actions: string[]; users: string[]; entities: string[] }

const ACT_CLS: Record<string, string> = {
  FECHAR: "bg-primary/15 text-primary",
  REABRIR: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  SUPLEMENTO: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  DISTRIBUIR: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  DESPACHAR: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  ESTOQUE: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  AJUSTE_ESTOQUE: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  LOGIN: "bg-muted text-muted-foreground",
  SEED: "bg-muted text-muted-foreground",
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
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [abertos, setAbertos] = useState<Set<string>>(() => new Set());
  const cargaId = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q);
      setPage(1);
    }, 450);
    return () => clearTimeout(t);
  }, [q]);

  const filtering = action !== "todos" || user !== "todos" || entity !== "todos" || debouncedQ.trim() !== "" || de !== "" || ate !== "";

  useEffect(() => {
    let alive = true;
    const meuId = ++cargaId.current;
    (async () => {
      setBusy(true);
      const p = new URLSearchParams({ take: "300", skip: String((page - 1) * 300) });
      if (action !== "todos") p.set("action", action);
      if (user !== "todos") p.set("user", user);
      if (entity !== "todos") p.set("entity", entity);
      if (debouncedQ.trim()) p.set("q", debouncedQ.trim());
      if (de) p.set("from", new Date(`${de}T00:00:00`).toISOString());
      if (ate) p.set("to", new Date(`${ate}T23:59:59.999`).toISOString());
      try {
        const r = await api<{ logs: Log[]; facets: Facets; total: number }>(`/api/audit?${p.toString()}`);
        if (!alive || meuId !== cargaId.current) return;
        setLogs((prev) => (page === 1 || !prev ? r.logs : [...prev, ...r.logs.filter((n) => !prev.some((v) => v.id === n.id))]));
        setFacets(r.facets);
        setTotal(r.total);
      } catch (e) {
        if (alive && meuId === cargaId.current) toast.error((e as Error).message);
      } finally {
        if (alive && meuId === cargaId.current) setBusy(false);
      }
    })();
    return () => { alive = false; };
  }, [action, user, entity, debouncedQ, de, ate, page]);

  const reset = () => {
    setAction("todos");
    setUser("todos");
    setEntity("todos");
    setQ("");
    setDebouncedQ("");
    setDe("");
    setAte("");
    setPage(1);
  };

  const alterna = (id: string) => setAbertos((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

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
      if (cortado) toast.warning(`CSV limitado a ${LIMITE} linhas — refine o período para exportar tudo`);
      else toast.success(`CSV exportado — ${todas.length} registro${todas.length === 1 ? "" : "s"}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExportando(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
      <PageHeader icon={ScrollText} title="Auditoria" desc="Histórico imutável de ações do sistema" className="w-full">
        <span className="font-mono text-xs text-muted-foreground tabular-nums shrink-0">
          {logs === null
            ? "…"
            : `${logs.length}${total !== null && total > logs.length ? ` de ${total}` : ""} registro${logs.length === 1 ? "" : "s"}${filtering ? " (filtrados)" : ""}`}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="h-9"
          onClick={exportarCsv}
          disabled={exportando || logs === null || logs.length === 0}
        >
          <Download className="w-3.5 h-3.5" /> {exportando ? "Exportando…" : "Exportar CSV"}
        </Button>
      </PageHeader>

      {/* Barra de filtros */}
      <div className="surface-panel rounded-2xl p-3 flex flex-wrap items-center gap-2">
        <Select value={action} onValueChange={(v) => { setAction(v); setPage(1); }}>
          <SelectTrigger className="w-36 h-9 text-xs bg-background"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todas as ações</SelectItem>
            {facets.actions.map((a) => <SelectItem key={a} value={a}>{actionLabel(a)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={user} onValueChange={(v) => { setUser(v); setPage(1); }}>
          <SelectTrigger className="w-40 h-9 text-xs bg-background"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os usuários</SelectItem>
            {facets.users.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={entity} onValueChange={(v) => { setEntity(v); setPage(1); }}>
          <SelectTrigger className="w-36 h-9 text-xs bg-background"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os tipos</SelectItem>
            {facets.entities.map((e) => <SelectItem key={e} value={e}>{entityLabel(e)}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="relative flex-1 min-w-44">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar usuário, escola, produto…"
            className="pl-8 h-9 text-xs bg-background"
          />
        </div>
        <Input type="date" value={de} onChange={(e) => { setDe(e.target.value); setPage(1); }} className="w-[9.5rem] h-9 text-xs bg-background" aria-label="Data inicial" />
        <Input type="date" value={ate} onChange={(e) => { setAte(e.target.value); setPage(1); }} className="w-[9.5rem] h-9 text-xs bg-background" aria-label="Data final" />
        {filtering && (
          <Button size="sm" variant="ghost" className="h-9 px-2.5 text-xs" onClick={reset}>
            <RotateCcw className="w-3.5 h-3.5" /> Limpar
          </Button>
        )}
      </div>

      {/* Trilha */}
      <div className="surface-panel rounded-2xl overflow-hidden">
        {logs === null ? (
          <NutritionistLoader label="Carregando o histórico de auditoria…" className="min-h-[320px]" />
        ) : logs.length === 0 ? (
          <div className="py-12 px-4 text-center text-muted-foreground flex flex-col items-center justify-center gap-2 text-sm">
            <EmptyIllustration variant={filtering ? "search" : "clipboard"} className="w-16 h-16" />
            <span>{filtering ? "Nenhum registro encontrado com esses filtros." : "Nenhum registro ainda."}</span>
          </div>
        ) : (
          <div className="divide-y divide-border/60 text-sm">
            {logs.map((l) => {
              const aberto = abertos.has(l.id);
              return (
                <div key={l.id} className="px-4 py-3 flex gap-3 items-start hover:bg-muted/20 transition-colors">
                  <Badge
                    variant="secondary"
                    className={cn("shrink-0 mt-0.5 text-[10px] justify-center w-[7.25rem] truncate", ACT_CLS[l.action] ?? ACT_DEFAULT_CLS)}
                    title={actionLabel(l.action)}
                  >
                    {l.badge}
                  </Badge>
                  <div className="min-w-0 flex-1">
                    <p className="leading-snug break-words text-[13px]">
                      <span className="font-semibold">{l.user}</span>{" "}
                      <span className="text-foreground/90">{l.text}</span>
                    </p>
                    {l.reason && (
                      <div className="text-xs mt-0.5 text-amber-700 dark:text-amber-400">Motivo: {l.reason}</div>
                    )}
                    <button
                      type="button"
                      onClick={() => alterna(l.id)}
                      className="mt-1 inline-flex items-center gap-1 rounded-md py-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                      aria-expanded={aberto}
                    >
                      {aberto ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Detalhes técnicos
                    </button>
                    <AnimatePresence initial={false}>
                      {aberto && (
                        <motion.code
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.16 }}
                          className="block mt-1.5 rounded-lg bg-muted px-2.5 py-2 text-[11px] text-muted-foreground break-words whitespace-pre-wrap font-mono overflow-hidden"
                        >
                          {l.action} · {l.entity}{l.entityId ? ` · ${l.entityId}` : ""}
                          {l.detail !== null && `\n${typeof l.detail === "string" ? l.detail : JSON.stringify(l.detail)}`}
                        </motion.code>
                      )}
                    </AnimatePresence>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground shrink-0 tabular-nums">{dtPt(l.at)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {logs !== null && total !== null && logs.length < total && (
        <div className="flex justify-center">
          <Button size="sm" variant="outline" className="h-9 text-xs" onClick={() => setPage((p) => p + 1)} disabled={busy}>
            <ChevronDown className="w-3.5 h-3.5" /> Carregar mais ({total - logs.length} restantes)
          </Button>
        </div>
      )}
      {busy && logs !== null && (
        <p className="text-[11px] text-muted-foreground text-center">Carregando…</p>
      )}
    </div>
  );
}
