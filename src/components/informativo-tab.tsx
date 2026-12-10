"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, useApp } from "@/store/app-store";
import { isGestor } from "@/lib/roles";
import { normalizeSearch } from "@/lib/dashboard-pulse";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InformativoA4Sheet } from "@/components/informativo-a4-sheet";
import { NutritionistLoader } from "@/components/nutritionist-loader";
import { EmptyIllustration } from "@/components/empty-illustration";
import {
  DEFAULT_INFORMATIVO_CONFIG,
  DEFAULT_KITCHEN_INSTRUCTION,
  buildInformativoEmailHtml,
  buildInformativoPdfFilename,
  buildInformativoSubject,
  buildTuesdayCronExpression,
  parseEmailList,
  summarizeInformativo,
  type InformativoConfig,
  type InformativoDocument,
} from "@/lib/informativo";
import {
  AlertTriangle,
  Check,
  Download,
  Eye,
  FileText,
  LoaderCircle,
  Mail,
  Pencil,
  Printer,
  RotateCcw,
  Search,
  Send,
  Settings2,
  X,
} from "lucide-react";

interface SchoolDispatchEntry {
  status: "sent" | "error";
  sentAt: string;
  sentBy: string;
  via: "manual" | "cron";
  to: string[];
  cc: string[];
  itemCount: number;
  messageId?: string;
  error?: string;
}

interface InformativoApiResponse {
  week: {
    id: string;
    label: string;
    monthLabel: string;
    deliveryDateLabel: string;
    status: string;
    startDate: string;
    deliveryDate: string | null;
  };
  config: InformativoConfig;
  brevo: {
    configured: boolean;
    senderEmail: string | null;
    senderName: string;
  };
  log: {
    weekId: string;
    updatedAt: string;
    lastRunBy?: string;
    lastRunVia?: "manual" | "cron";
    schools: Record<string, SchoolDispatchEntry>;
  };
  documents: InformativoDocument[];
  counts: {
    total: number;
    sent: number;
    pending: number;
    missingEmail: number;
    failed: number;
  };
}

type StatusFilter = "todas" | "pendentes" | "sem_email" | "enviadas" | "erro";

function fmtDateTimeShort(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function InformativoTab({ weekId }: { weekId: string }) {
  const me = useApp((s) => s.me);
  const canManage = isGestor(me);

  const [data, setData] = useState<InformativoApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<StatusFilter>("todas");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Edição rápida de e-mails (TO + CC) direto na tabela
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTo, setEditTo] = useState("");
  const [editCc, setEditCc] = useState("");

  // Modal de prévia da escola (Folha A4 + E-mail HTML)
  const [previewDoc, setPreviewDoc] = useState<InformativoDocument | null>(null);
  const [previewMode, setPreviewMode] = useState<"pdf" | "email">("pdf");
  const [previewGrayscale, setPreviewGrayscale] = useState(false);

  // Modal de configurações
  const [cfgOpen, setCfgOpen] = useState(false);
  const [cfgForm, setCfgForm] = useState<InformativoConfig>(DEFAULT_INFORMATIVO_CONFIG);

  // Modal de e-mail teste
  const [testOpen, setTestOpen] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [testSchoolId, setTestSchoolId] = useState("");

  const seqRef = useRef(0);
  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const res = await api<InformativoApiResponse>(`/api/informativo?weekId=${encodeURIComponent(weekId)}`);
      if (seq !== seqRef.current) return;
      setData(res);
      setCfgForm(res.config);
      if (res.documents.length > 0) {
        setTestSchoolId((prev) =>
          prev && res.documents.some((d) => d.schoolId === prev) ? prev : res.documents[0].schoolId,
        );
      }
    } catch (e) {
      if (seq === seqRef.current) toast.error((e as Error).message);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [weekId]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      void load();
    });
    return () => cancelAnimationFrame(id);
  }, [load]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = normalizeSearch(search.trim());
    return data.documents.filter((doc) => {
      const entry = data.log.schools[doc.schoolId];
      const hasTo = parseEmailList(doc.emailTo).length > 0;
      const state: StatusFilter =
        entry?.status === "sent"
          ? "enviadas"
          : entry?.status === "error"
            ? "erro"
            : !hasTo
              ? "sem_email"
              : "pendentes";

      if (filter !== "todas" && state !== filter) return false;
      if (!q) return true;
      return (
        normalizeSearch(doc.schoolName).includes(q) ||
        normalizeSearch(doc.emailTo).includes(q) ||
        normalizeSearch(doc.emailCc).includes(q)
      );
    });
  }, [data, filter, search]);

  const startEditEmails = (doc: InformativoDocument) => {
    setEditingId(doc.schoolId);
    setEditTo(doc.emailTo);
    setEditCc(doc.emailCc);
  };

  const saveEmails = async (schoolId: string) => {
    setBusyId(`save-${schoolId}`);
    try {
      await api("/api/informativo", {
        method: "POST",
        body: JSON.stringify({
          action: "save-school-emails",
          schoolId,
          emailTo: editTo,
          emailCc: editCc,
        }),
      });
      toast.success("E-mails da escola salvos");
      setEditingId(null);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const sendSingleSchool = async (doc: InformativoDocument) => {
    setBusyId(`send-${doc.schoolId}`);
    try {
      await api("/api/informativo", {
        method: "POST",
        body: JSON.stringify({
          action: "send-school",
          weekId,
          schoolId: doc.schoolId,
        }),
      });
      toast.success(`Informativo enviado para ${doc.schoolName}`);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const sendPendingWeek = async () => {
    setBusyId("send-week");
    try {
      const res = await api<{
        result: {
          sent: number;
          skippedAlreadySent: number;
          skippedNoEmail: number;
          failed: { schoolName: string; error: string }[];
        };
      }>("/api/informativo", {
        method: "POST",
        body: JSON.stringify({ action: "send-week", weekId }),
      });
      const r = res.result;
      if (r.sent > 0) {
        toast.success(
          `Disparo concluído: ${r.sent} guia${r.sent > 1 ? "s" : ""} enviada${r.sent > 1 ? "s" : ""}` +
            (r.skippedNoEmail > 0 ? ` · ${r.skippedNoEmail} sem e-mail` : "") +
            (r.failed.length > 0 ? ` · ${r.failed.length} com erro` : ""),
        );
      } else if (r.failed.length > 0) {
        toast.error(`Nenhuma guia enviada — ${r.failed[0].schoolName}: ${r.failed[0].error}`);
      } else {
        toast.info("Nenhuma unidade pendente com e-mail válido para disparar.");
      }
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const saveConfig = async () => {
    setBusyId("save-config");
    try {
      await api("/api/informativo", {
        method: "POST",
        body: JSON.stringify({ action: "save-config", ...cfgForm }),
      });
      toast.success("Configurações do informativo salvas");
      setCfgOpen(false);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const sendTest = async () => {
    const valid = parseEmailList(testEmail);
    if (valid.length === 0) {
      toast.error("Informe um e-mail válido para receber o teste.");
      return;
    }
    setBusyId("send-test");
    try {
      const res = await api<{ target: string; schoolName: string; pdfKb: number; pdfPages: number }>(
        "/api/informativo",
        {
          method: "POST",
          body: JSON.stringify({
            action: "send-test",
            weekId,
            schoolId: testSchoolId || undefined,
            targetEmail: valid[0],
          }),
        },
      );
      toast.success(
        `E-mail teste (${res.schoolName} · ${res.pdfKb} KB) enviado para ${res.target}`,
      );
      setTestOpen(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const downloadPdf = (doc: InformativoDocument) => {
    const url = `/api/informativo/pdf?weekId=${encodeURIComponent(weekId)}&schoolId=${encodeURIComponent(doc.schoolId)}`;
    const a = document.createElement("a");
    a.href = url;
    a.download = buildInformativoPdfFilename(doc);
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  if (loading && !data) {
    return <NutritionistLoader label="Montando informativos da semana…" />;
  }

  if (!data) {
    return (
      <div className="surface-panel rounded-xl p-8 text-center text-sm text-muted-foreground">
        Não foi possível carregar o informativo desta semana.
      </div>
    );
  }

  const cronInfo = buildTuesdayCronExpression(data.config.tuesdayHourCuiaba);
  const canDispatchWeek =
    canManage && data.week.status === "ENVIADA" && data.brevo.configured && data.counts.pending > 0;

  return (
    <div className="space-y-4">
      {/* ── Cabeçalho operacional & resumo da automação ───────────────────── */}
      <div className="bg-card border border-border rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <h2 className="text-base font-bold tracking-tight">
              Informativo Semanal · {data.week.label}
            </h2>
            <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed">
              Disparo automático{" "}
              <b className="text-foreground">
                {data.config.autoEnabled ? cronInfo.labelCuiaba : "pausado"}
              </b>{" "}
              via Brevo API · apenas pedido semanal oficial (sem pedidos extras) · PDF A4 com brasão
              anexado para impressão na cozinha.
            </p>
          </div>

          {canManage && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9"
                onClick={() => {
                  setCfgForm(data.config);
                  setCfgOpen(true);
                }}
              >
                <Settings2 className="w-3.5 h-3.5" /> Configurar
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9"
                disabled={data.documents.length === 0 || !data.brevo.configured}
                title={
                  !data.brevo.configured
                    ? "Configure BREVO_API_KEY e BREVO_SENDER_EMAIL na Vercel para enviar"
                    : "Receber 1 exemplo real na sua caixa de entrada"
                }
                onClick={() => setTestOpen(true)}
              >
                <Mail className="w-3.5 h-3.5" /> Enviar teste
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-9"
                disabled={!canDispatchWeek || busyId === "send-week"}
                title={
                  data.week.status !== "ENVIADA"
                    ? "Disponível após a semana ser distribuída e marcada como ENVIADA"
                    : !data.brevo.configured
                      ? "Configure as chaves da Brevo na Vercel para ativar o disparo"
                      : undefined
                }
                onClick={() => void sendPendingWeek()}
              >
                {busyId === "send-week" ? (
                  <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {busyId === "send-week"
                  ? "Enviando…"
                  : `Enviar pendentes (${data.counts.pending})`}
              </Button>
            </div>
          )}
        </div>

        {/* Avisos contextuais objetivos */}
        {!data.brevo.configured && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/8 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-300 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div>
              <span className="font-semibold">Envio por e-mail aguardando ativação na Vercel:</span>{" "}
              os PDFs A4 e a edição de e-mails das escolas já funcionam normalmente. Para liberar o
              envio real e o disparo automático das terças, adicione{" "}
              <code className="font-mono text-[11px]">BREVO_API_KEY</code>,{" "}
              <code className="font-mono text-[11px]">BREVO_SENDER_EMAIL</code> e{" "}
              <code className="font-mono text-[11px]">CRON_SECRET</code> nas variáveis de ambiente da
              Vercel.
            </div>
          </div>
        )}

        {data.week.status !== "ENVIADA" && (
          <div className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            Esta semana está <b className="text-foreground">{data.week.status.toLowerCase()}</b>. O
            informativo oficial das escolas só é disparado quando a semana estiver{" "}
            <b className="text-foreground">ENVIADA</b> (com pedidos aos fornecedores e guias do CD
            gerados).
          </div>
        )}

        {/* 4 contadores tabulares */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-border/80">
          <div>
            <div className="text-[11px] text-muted-foreground">Unidades na semana</div>
            <div className="text-xl font-bold font-mono tabular-nums mt-0.5">
              {data.counts.total}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Prontas para envio</div>
            <div className="text-xl font-bold font-mono tabular-nums text-primary mt-0.5">
              {data.counts.pending}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Enviadas</div>
            <div className="text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
              {data.counts.sent}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Sem e-mail principal</div>
            <div className="text-xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
              {data.counts.missingEmail}
            </div>
          </div>
        </div>
      </div>

      {/* ── Tabela de escolas da semana ───────────────────────────────────── */}
      {data.documents.length === 0 ? (
        <div className="surface-panel rounded-xl p-10 text-center text-sm text-muted-foreground space-y-2">
          <EmptyIllustration variant="clipboard" className="w-16 h-16" />
          <div>
            Nenhuma unidade com itens oficiais nesta semana — distribua e envie a semana primeiro.
          </div>
        </div>
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-0.5 border border-border/70 overflow-x-auto">
              {(
                [
                  { key: "todas", label: `Todas (${data.counts.total})` },
                  { key: "pendentes", label: `Pendentes (${data.counts.pending})` },
                  { key: "sem_email", label: `Sem e-mail (${data.counts.missingEmail})` },
                  { key: "enviadas", label: `Enviadas (${data.counts.sent})` },
                  ...(data.counts.failed > 0
                    ? [{ key: "erro" as const, label: `Com erro (${data.counts.failed})` }]
                    : []),
                ] as { key: StatusFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap tabular-nums",
                    filter === f.key
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar escola ou e-mail…"
                className="h-8 pl-8 pr-7 w-56 text-xs bg-background"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Limpar busca"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground text-left">
                  <th className="py-2.5 px-4 font-semibold">Unidade escolar</th>
                  <th className="py-2.5 px-3 font-semibold">Destinatário (TO) e CC cozinha</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Itens</th>
                  <th className="py-2.5 px-3 font-semibold">Situação</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {rows.map((doc) => {
                  const summary = summarizeInformativo(doc);
                  const entry = data.log.schools[doc.schoolId];
                  const toList = parseEmailList(doc.emailTo);
                  const isEditing = editingId === doc.schoolId;

                  return (
                    <tr key={doc.schoolId} className="hover:bg-muted/25 transition-colors">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-foreground whitespace-nowrap">
                          {doc.schoolName}
                        </div>
                        <div className="text-[11px] text-muted-foreground whitespace-nowrap">
                          {summary.summaryLine}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 min-w-[270px]">
                        {isEditing ? (
                          <div className="space-y-1.5 py-0.5">
                            <Input
                              aria-label={`E-mail principal de ${doc.schoolName}`}
                              value={editTo}
                              onChange={(e) => setEditTo(e.target.value)}
                              placeholder="TO: escola@educacao.lrv.mt.gov.br"
                              className="h-7 text-xs bg-background"
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void saveEmails(doc.schoolId);
                                if (e.key === "Escape") setEditingId(null);
                              }}
                            />
                            <div className="flex items-center gap-1.5">
                              <Input
                                aria-label={`E-mails em cópia de ${doc.schoolName}`}
                                value={editCc}
                                onChange={(e) => setEditCc(e.target.value)}
                                placeholder="CC merendeiras (separe por vírgula)"
                                className="h-7 text-xs bg-background"
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") void saveEmails(doc.schoolId);
                                  if (e.key === "Escape") setEditingId(null);
                                }}
                              />
                              <Button
                                type="button"
                                size="sm"
                                className="h-7 px-2.5 text-xs shrink-0"
                                disabled={busyId === `save-${doc.schoolId}`}
                                onClick={() => void saveEmails(doc.schoolId)}
                              >
                                Salvar
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs shrink-0"
                                onClick={() => setEditingId(null)}
                              >
                                <X className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-2 group">
                            <div className="min-w-0 leading-snug">
                              {toList.length > 0 ? (
                                <div className="text-foreground truncate max-w-[270px]">
                                  {toList.join(", ")}
                                </div>
                              ) : canManage ? (
                                <button
                                  type="button"
                                  onClick={() => startEditEmails(doc)}
                                  className="text-amber-700 dark:text-amber-400 font-medium hover:underline"
                                >
                                  Sem e-mail principal · cadastrar
                                </button>
                              ) : (
                                <span className="text-amber-700 dark:text-amber-400">
                                  Sem e-mail principal
                                </span>
                              )}
                              {doc.emailCc && (
                                <div className="text-[11px] text-muted-foreground truncate max-w-[270px]">
                                  CC: {doc.emailCc}
                                </div>
                              )}
                            </div>
                            {canManage && toList.length > 0 && (
                              <button
                                type="button"
                                aria-label={`Editar e-mails de ${doc.schoolName}`}
                                onClick={() => startEditEmails(doc)}
                                className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground shrink-0"
                                title="Editar TO e CC"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                        {summary.totalItems}
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {entry?.status === "sent" ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                            <Check className="w-3.5 h-3.5" /> Enviada ·{" "}
                            {fmtDateTimeShort(entry.sentAt)}
                          </span>
                        ) : entry?.status === "error" ? (
                          <span
                            title={entry.error}
                            className="inline-flex items-center gap-1 text-destructive font-medium"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" /> Erro no envio
                          </span>
                        ) : toList.length === 0 ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" /> Falta e-mail TO
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Aguardando envio</span>
                        )}
                      </td>

                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => {
                            setPreviewDoc(doc);
                            setPreviewMode("pdf");
                          }}
                        >
                          <Eye className="w-3.5 h-3.5" /> Prévia
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          onClick={() => downloadPdf(doc)}
                        >
                          <Download className="w-3.5 h-3.5" /> PDF
                        </Button>
                        {canManage && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            disabled={
                              toList.length === 0 ||
                              !data.brevo.configured ||
                              data.week.status !== "ENVIADA" ||
                              busyId === `send-${doc.schoolId}`
                            }
                            onClick={() => void sendSingleSchool(doc)}
                          >
                            {busyId === `send-${doc.schoolId}` ? (
                              <LoaderCircle className="w-3 h-3 animate-spin" />
                            ) : entry?.status === "sent" ? (
                              "Reenviar"
                            ) : (
                              "Enviar"
                            )}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-xs text-muted-foreground">
                      Nenhuma escola corresponde ao filtro atual.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Modal: Prévia real do PDF A4 e do E-mail HTML da escola ───────── */}
      <Dialog open={previewDoc !== null} onOpenChange={(o) => !o && setPreviewDoc(null)}>
        <DialogContent className="sm:max-w-[min(56rem,calc(100%-2rem))] max-h-[90vh] flex flex-col p-0 overflow-hidden">
          {previewDoc && (
            <>
              <div className="px-5 py-3.5 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-card shrink-0">
                <div className="min-w-0">
                  <DialogTitle className="text-sm font-bold truncate">
                    {previewDoc.schoolName} · {previewDoc.weekLabel}
                  </DialogTitle>
                  <DialogDescription className="text-xs truncate mt-0.5">
                    {buildInformativoSubject(previewDoc)}
                  </DialogDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 pr-6">
                  <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-0.5 border border-border/70">
                    <button
                      type="button"
                      onClick={() => setPreviewMode("pdf")}
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium",
                        previewMode === "pdf"
                          ? "bg-card text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <FileText className="w-3.5 h-3.5" /> Folha A4
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode("email")}
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium",
                        previewMode === "email"
                          ? "bg-card text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Mail className="w-3.5 h-3.5" /> E-mail HTML
                    </button>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant={previewGrayscale ? "default" : "outline"}
                    className="h-8 text-xs"
                    onClick={() => setPreviewGrayscale((g) => !g)}
                  >
                    <Printer className="w-3.5 h-3.5" /> P&amp;B
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => downloadPdf(previewDoc)}
                  >
                    <Download className="w-3.5 h-3.5" /> Baixar PDF
                  </Button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto thin-scroll bg-muted/40 p-4 sm:p-5">
                {previewMode === "pdf" ? (
                  <InformativoA4Sheet
                    doc={previewDoc}
                    options={{ ...data.config, grayscalePreview: previewGrayscale }}
                  />
                ) : (
                  <div className="max-w-[700px] mx-auto bg-card border border-border rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-border text-xs space-y-1">
                      <div>
                        <span className="text-muted-foreground">Para:</span>{" "}
                        <span className="font-medium">
                          {parseEmailList(previewDoc.emailTo).join(", ") || "(sem e-mail principal)"}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">CC:</span>{" "}
                        <span>{parseEmailList(previewDoc.emailCc).join(", ") || "—"}</span>
                      </div>
                      <div className="text-muted-foreground">
                        Anexo: <span className="font-mono text-foreground">{buildInformativoPdfFilename(previewDoc)}</span>
                      </div>
                    </div>
                    <iframe
                      title="Prévia do e-mail HTML"
                      sandbox=""
                      srcDoc={buildInformativoEmailHtml(previewDoc, data.config, "/brasao-lrv.png")}
                      className={cn(
                        "w-full h-[640px] border-0 bg-[#f4f6f5]",
                        previewGrayscale && "grayscale",
                      )}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Modal: Configurações do Informativo e Terça Automática ────────── */}
      <Dialog open={cfgOpen} onOpenChange={setCfgOpen}>
        <DialogContent className="sm:max-w-[min(32rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Configurações do Informativo</DialogTitle>
            <DialogDescription>
              Personalize o PDF A4 oficial, o corpo do e-mail e o disparo automático das terças-feiras.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-sm font-medium">Disparo automático às terças-feiras</div>
                <div className="text-xs text-muted-foreground">
                  Envia às 14h (Cuiabá) a semana ENVIADA da entrega seguinte (vercel.json)
                </div>
              </div>
              <Switch
                checked={cfgForm.autoEnabled}
                onCheckedChange={(v) => setCfgForm((c) => ({ ...c, autoEnabled: v }))}
              />
            </label>

            <div className="border-t border-border pt-3 space-y-3">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium">Coluna OK (quadradinho à caneta)</div>
                  <div className="text-[11px] text-muted-foreground">
                    Para ticar cada produto recebido na cozinha
                  </div>
                </div>
                <Switch
                  checked={cfgForm.showCheckColumn}
                  onCheckedChange={(v) => setCfgForm((c) => ({ ...c, showCheckColumn: v }))}
                />
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium">Coluna Obs. / Conf.</div>
                  <div className="text-[11px] text-muted-foreground">
                    Espaço para anotar falta, sobra ou avaria
                  </div>
                </div>
                <Switch
                  checked={cfgForm.showObsColumn}
                  onCheckedChange={(v) => setCfgForm((c) => ({ ...c, showObsColumn: v }))}
                />
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium">Tabela resumo no corpo do e-mail</div>
                  <div className="text-[11px] text-muted-foreground">
                    Permite conferir rápido no celular antes de abrir o PDF
                  </div>
                </div>
                <Switch
                  checked={cfgForm.showTableInEmail}
                  onCheckedChange={(v) => setCfgForm((c) => ({ ...c, showTableInEmail: v }))}
                />
              </label>
            </div>

            <div className="space-y-1.5 border-t border-border pt-3">
              <Label htmlFor="inf-replyto" className="text-xs">
                E-mail de resposta (Reply-To, opcional)
              </Label>
              <Input
                id="inf-replyto"
                value={cfgForm.replyTo}
                onChange={(e) => setCfgForm((c) => ({ ...c, replyTo: e.target.value }))}
                placeholder="alimentacao.escolar@lrv.mt.gov.br"
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="inf-instr" className="text-xs">
                  Instrução para a cozinha
                </Label>
                {cfgForm.instructionText !== DEFAULT_KITCHEN_INSTRUCTION && (
                  <button
                    type="button"
                    onClick={() =>
                      setCfgForm((c) => ({ ...c, instructionText: DEFAULT_KITCHEN_INSTRUCTION }))
                    }
                    className="text-[11px] text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Restaurar padrão
                  </button>
                )}
              </div>
              <Textarea
                id="inf-instr"
                rows={4}
                value={cfgForm.instructionText}
                onChange={(e) => setCfgForm((c) => ({ ...c, instructionText: e.target.value }))}
                className="text-xs leading-relaxed"
              />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCfgOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={busyId === "save-config"}
              onClick={() => void saveConfig()}
            >
              {busyId === "save-config" ? "Salvando…" : "Salvar configurações"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Modal: Enviar e-mail teste real via Brevo ─────────────────────── */}
      <Dialog open={testOpen} onOpenChange={setTestOpen}>
        <DialogContent className="sm:max-w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Enviar e-mail teste</DialogTitle>
            <DialogDescription>
              Dispara 1 e-mail real via Brevo com o PDF A4 anexado (marcado com [TESTE] no assunto)
              apenas para o endereço abaixo.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="test-email-input" className="text-xs">
                Seu e-mail para receber o teste
              </Label>
              <Input
                id="test-email-input"
                type="email"
                value={testEmail}
                onChange={(e) => setTestEmail(e.target.value)}
                placeholder="seu.email@lrv.mt.gov.br"
                className="h-9 text-xs"
              />
            </div>

            {data.documents.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="test-school-select" className="text-xs">
                  Unidade usada como exemplo
                </Label>
                <select
                  id="test-school-select"
                  value={testSchoolId}
                  onChange={(e) => setTestSchoolId(e.target.value)}
                  className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs"
                >
                  {data.documents.map((d) => (
                    <option key={d.schoolId} value={d.schoolId}>
                      {d.schoolName} ({d.items.length} itens)
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setTestOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={busyId === "send-test"}
              onClick={() => void sendTest()}
            >
              {busyId === "send-test" ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {busyId === "send-test" ? "Enviando…" : "Enviar teste"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
