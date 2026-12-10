"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { BrandLogo } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { InformativoA4Sheet } from "@/components/informativo-a4-sheet";
import {
  DEFAULT_INFORMATIVO_OPTIONS,
  DEFAULT_KITCHEN_INSTRUCTION,
  buildInformativoEmailHtml,
  buildInformativoPdfFilename,
  buildInformativoSubject,
  buildTuesdayCronExpression,
  parseEmailList,
  summarizeInformativo,
  type InformativoOptions,
} from "@/lib/informativo";
import { buildInformativoPdf } from "@/lib/informativo-pdf";
import {
  INITIAL_DISPATCH_ROWS,
  PREVIEW_SCENARIOS,
  type DispatchRow,
} from "@/lib/informativo-samples";
import { normalizeSearch } from "@/lib/dashboard-pulse";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  Download,
  FileText,
  Mail,
  Monitor,
  Moon,
  Paperclip,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Smartphone,
  Sun,
  X,
} from "lucide-react";

type WorkspaceTab = "pdf" | "email" | "disparo";
type PdfViewMode = "folha" | "binario";
type EmailViewport = "desktop" | "mobile";
type DispatchFilter = "todas" | "pronta" | "sem_email" | "enviada";

export default function InformativoPreviewPage() {
  const [dark, setDark] = useState(false);
  const [tab, setTab] = useState<WorkspaceTab>("pdf");
  const [scenarioId, setScenarioId] = useState(PREVIEW_SCENARIOS[0].id);
  const [options, setOptions] = useState<InformativoOptions>(DEFAULT_INFORMATIVO_OPTIONS);
  const [pdfViewMode, setPdfViewMode] = useState<PdfViewMode>("folha");
  const [emailViewport, setEmailViewport] = useState<EmailViewport>("desktop");

  // Estado real do PDF binário gerado pelo pdf-lib
  const logoBytesRef = useRef<Uint8Array | null>(null);
  const [logoLoaded, setLogoLoaded] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfMeta, setPdfMeta] = useState<{ pages: number; kb: number; ms: number } | null>(null);
  const [generatingPdf, setGeneratingPdf] = useState(false);

  // Estado do simulador de disparo semanal (terça-feira à tarde via Brevo)
  const [dispatchRows, setDispatchRows] = useState<DispatchRow[]>(INITIAL_DISPATCH_ROWS);
  const [dispatchFilter, setDispatchFilter] = useState<DispatchFilter>("todas");
  const [dispatchSearch, setDispatchSearch] = useState("");
  const [dispatchRunning, setDispatchRunning] = useState(false);
  const [editingEmailId, setEditingEmailId] = useState<string | null>(null);
  const [editingEmailValue, setEditingEmailValue] = useState("");
  const [testEmailTarget, setTestEmailTarget] = useState("alimentacao.escolar@lrv.mt.gov.br");

  useEffect(() => {
    const isDark = localStorage.getItem("lrv-theme") === "dark";
    document.documentElement.classList.toggle("dark", isDark);
    const id = requestAnimationFrame(() => setDark(isDark));
    return () => cancelAnimationFrame(id);
  }, []);

  const toggleDark = useCallback(() => {
    setDark((prev) => {
      const next = !prev;
      localStorage.setItem("lrv-theme", next ? "dark" : "light");
      document.documentElement.classList.toggle("dark", next);
      return next;
    });
  }, []);

  // Carrega o brasão oficial uma única vez para embutir no PDF vetorial real
  useEffect(() => {
    let active = true;
    fetch("/brasao-lrv.png")
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((buf) => {
        if (!active) return;
        if (buf) logoBytesRef.current = new Uint8Array(buf);
        setLogoLoaded(true);
      })
      .catch(() => {
        if (active) setLogoLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const currentScenario = useMemo(
    () => PREVIEW_SCENARIOS.find((s) => s.id === scenarioId) ?? PREVIEW_SCENARIOS[0],
    [scenarioId],
  );
  const doc = currentScenario.doc;
  const summary = useMemo(() => summarizeInformativo(doc), [doc]);
  const subject = useMemo(() => buildInformativoSubject(doc), [doc]);
  const pdfFilename = useMemo(() => buildInformativoPdfFilename(doc), [doc]);
  const cronInfo = useMemo(
    () => buildTuesdayCronExpression(options.tuesdayHourCuiaba),
    [options.tuesdayHourCuiaba],
  );

  // Gera o PDF vetorial REAL sempre que o cenário ou as opções do documento mudam
  useEffect(() => {
    if (!logoLoaded) return;
    let cancelled = false;
    let createdUrl: string | null = null;

    const timer = window.setTimeout(async () => {
      setGeneratingPdf(true);
      const t0 = performance.now();
      try {
        const result = await buildInformativoPdf(doc, options, logoBytesRef.current);
        if (cancelled) return;
        const ms = Math.max(1, Math.round(performance.now() - t0));
        const blob = new Blob([new Uint8Array(result.bytes)], { type: "application/pdf" });
        createdUrl = URL.createObjectURL(blob);
        setPdfUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
        setPdfMeta({
          pages: result.pageCount,
          kb: Math.max(1, Math.round(result.sizeBytes / 1024)),
          ms,
        });
      } catch (err) {
        if (!cancelled) {
          toast.error(`Falha ao gerar PDF: ${(err as Error).message}`);
        }
      } finally {
        if (!cancelled) setGeneratingPdf(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [doc, options, logoLoaded]);

  // Limpa o blob URL ao sair da página
  useEffect(() => {
    return () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
  }, [pdfUrl]);

  const emailHtml = useMemo(
    () => buildInformativoEmailHtml(doc, options, "/brasao-lrv.png"),
    [doc, options],
  );

  const handleDownloadPdf = useCallback(async () => {
    try {
      const result = await buildInformativoPdf(doc, options, logoBytesRef.current);
      const blob = new Blob([new Uint8Array(result.bytes)], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = pdfFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast.success(`PDF gerado e baixado (${Math.max(1, Math.round(result.sizeBytes / 1024))} KB)`);
    } catch (err) {
      toast.error(`Não foi possível gerar o PDF: ${(err as Error).message}`);
    }
  }, [doc, options, pdfFilename]);

  // Estatísticas e filtros do simulador de terça-feira
  const dispatchCounts = useMemo(() => {
    let pronta = 0;
    let semEmail = 0;
    let enviada = 0;
    for (const r of dispatchRows) {
      if (r.status === "pronta") pronta++;
      else if (r.status === "sem_email") semEmail++;
      else enviada++;
    }
    return { total: dispatchRows.length, pronta, semEmail, enviada };
  }, [dispatchRows]);

  const filteredDispatchRows = useMemo(() => {
    const q = normalizeSearch(dispatchSearch.trim());
    return dispatchRows.filter((r) => {
      if (dispatchFilter !== "todas" && r.status !== dispatchFilter) return false;
      if (!q) return true;
      return (
        normalizeSearch(r.schoolName).includes(q) ||
        normalizeSearch(r.emailTo).includes(q) ||
        normalizeSearch(r.emailCc).includes(q)
      );
    });
  }, [dispatchRows, dispatchFilter, dispatchSearch]);

  const runTuesdaySimulation = useCallback(() => {
    const readyCount = dispatchRows.filter((r) => r.status === "pronta").length;
    if (readyCount === 0) {
      toast.info("Nenhuma escola pendente com e-mail válido para enviar.");
      return;
    }
    setDispatchRunning(true);
    window.setTimeout(() => {
      const nowLabel = `Terça · ${String(options.tuesdayHourCuiaba).padStart(2, "0")}:02`;
      setDispatchRows((prev) =>
        prev.map((r) =>
          r.status === "pronta" ? { ...r, status: "enviada", sentAt: nowLabel } : r,
        ),
      );
      setDispatchRunning(false);
      const missing = dispatchRows.filter((r) => r.status === "sem_email").length;
      toast.success(
        `Simulação concluída: ${readyCount} guias enviadas via Brevo${missing > 0 ? ` · ${missing} escola(s) sem e-mail principal` : ""}`,
      );
    }, 550);
  }, [dispatchRows, options.tuesdayHourCuiaba]);

  const sendSingleSimulated = useCallback((row: DispatchRow) => {
    if (parseEmailList(row.emailTo).length === 0) {
      toast.error("Cadastre um e-mail principal válido antes de enviar.");
      return;
    }
    const stamp = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    setDispatchRows((prev) =>
      prev.map((r) =>
        r.schoolId === row.schoolId
          ? { ...r, status: "enviada", sentAt: `Reenvio · ${stamp}` }
          : r,
      ),
    );
    toast.success(`Simulação: guia enviada para ${row.schoolName}`);
  }, []);

  const saveEditedEmail = useCallback(
    (schoolId: string) => {
      const cleaned = parseEmailList(editingEmailValue).join(", ");
      if (!cleaned) {
        toast.error("Informe um e-mail válido (ex.: escola@educacao.lrv.mt.gov.br).");
        return;
      }
      setDispatchRows((prev) =>
        prev.map((r) =>
          r.schoolId === schoolId ? { ...r, emailTo: cleaned, status: "pronta" } : r,
        ),
      );
      setEditingEmailId(null);
      setEditingEmailValue("");
      toast.success("E-mail atualizado na simulação — escola pronta para envio.");
    },
    [editingEmailValue],
  );

  const openSchoolInPdf = useCallback((schoolId: string) => {
    const match = PREVIEW_SCENARIOS.find((s) => s.doc.schoolId === schoolId);
    setScenarioId(match ? match.id : PREVIEW_SCENARIOS[0].id);
    setTab("pdf");
  }, []);

  const toList = parseEmailList(doc.emailTo);
  const ccList = parseEmailList(doc.emailCc);

  return (
    <div className="h-dvh overflow-hidden flex bg-background text-foreground">
      {/* ─── Sidebar de controles da prévia ────────────────────────────────── */}
      <aside className="hidden lg:flex w-[288px] shrink-0 bg-sidebar border-r border-sidebar-border flex-col">
        <div className="h-14 px-4 flex items-center gap-2.5 border-b border-sidebar-border shrink-0">
          <BrandLogo className="w-8 h-8 shrink-0" />
          <div className="min-w-0 leading-tight">
            <div className="font-bold tracking-tight text-[15px] truncate">LRV Alimenta</div>
            <div className="text-[11px] text-muted-foreground truncate">
              Prévia · Informativo Semanal
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto thin-scroll p-3.5 space-y-5">
          {/* Cenário de escola */}
          <section className="space-y-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Cenário de teste
            </h2>
            <div className="space-y-1.5">
              {PREVIEW_SCENARIOS.map((sc) => {
                const active = sc.id === scenarioId;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setScenarioId(sc.id)}
                    className={cn(
                      "w-full text-left px-3 py-2 rounded-lg border transition-colors",
                      active
                        ? "bg-primary/10 border-primary/40 text-foreground"
                        : "bg-card/60 border-border/70 text-foreground/85 hover:bg-accent/60",
                    )}
                  >
                    <div className="text-xs font-semibold truncate">{sc.label}</div>
                    <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                      {sc.caption}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Ajustes visuais do PDF e do E-mail */}
          <section className="space-y-2.5 pt-3 border-t border-sidebar-border/80">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Personalização do documento
            </h2>

            <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
              <div className="min-w-0">
                <div className="text-xs font-medium">Quadradinho de check</div>
                <div className="text-[11px] text-muted-foreground">
                  Coluna OK para ticar à caneta
                </div>
              </div>
              <Switch
                aria-label="Exibir quadradinho de check à caneta"
                checked={options.showCheckColumn}
                onCheckedChange={(v) => setOptions((o) => ({ ...o, showCheckColumn: v }))}
              />
            </label>

            <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
              <div className="min-w-0">
                <div className="text-xs font-medium">Coluna Obs. / Conf.</div>
                <div className="text-[11px] text-muted-foreground">
                  Espaço para anotar falta ou avaria
                </div>
              </div>
              <Switch
                aria-label="Exibir coluna de observação à caneta"
                checked={options.showObsColumn}
                onCheckedChange={(v) => setOptions((o) => ({ ...o, showObsColumn: v }))}
              />
            </label>

            <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
              <div className="min-w-0">
                <div className="text-xs font-medium">Tabela no corpo do e-mail</div>
                <div className="text-[11px] text-muted-foreground">
                  Leitura rápida sem abrir o PDF
                </div>
              </div>
              <Switch
                aria-label="Incluir tabela resumo no corpo do e-mail"
                checked={options.showTableInEmail}
                onCheckedChange={(v) => setOptions((o) => ({ ...o, showTableInEmail: v }))}
              />
            </label>

            <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
              <div className="min-w-0">
                <div className="text-xs font-medium">Simular impressora P&amp;B</div>
                <div className="text-[11px] text-muted-foreground">
                  Testar contraste sem cor
                </div>
              </div>
              <Switch
                aria-label="Simular impressão em preto e branco"
                checked={options.grayscalePreview}
                onCheckedChange={(v) => setOptions((o) => ({ ...o, grayscalePreview: v }))}
              />
            </label>
          </section>

          {/* Horário automático da terça-feira */}
          <section className="space-y-2 pt-3 border-t border-sidebar-border/80">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Agendamento · Terça à tarde
            </h2>
            <div className="grid grid-cols-3 gap-1.5">
              {([14, 15, 16] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setOptions((o) => ({ ...o, tuesdayHourCuiaba: h }))}
                  className={cn(
                    "h-8 rounded-lg border text-xs font-semibold tabular-nums transition-colors",
                    options.tuesdayHourCuiaba === h
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-card border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {h}h00
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Horário de Cuiabá (UTC-4) · Brevo API · apenas pedido semanal oficial (sem extras).
            </p>
          </section>

          {/* Texto da instrução para a cozinha */}
          <section className="space-y-2 pt-3 border-t border-sidebar-border/80">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Instrução à cozinha
              </h2>
              {options.instructionText !== DEFAULT_KITCHEN_INSTRUCTION && (
                <button
                  type="button"
                  onClick={() =>
                    setOptions((o) => ({ ...o, instructionText: DEFAULT_KITCHEN_INSTRUCTION }))
                  }
                  className="text-[11px] font-medium text-primary hover:underline inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> Padrão
                </button>
              )}
            </div>
            <textarea
              aria-label="Texto de instrução para a cozinha"
              rows={4}
              value={options.instructionText}
              onChange={(e) => setOptions((o) => ({ ...o, instructionText: e.target.value }))}
              className="w-full rounded-lg border border-border bg-card px-2.5 py-2 text-xs leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none"
            />
          </section>
        </div>

        <div className="p-3 border-t border-sidebar-border flex items-center justify-between gap-2 shrink-0">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Voltar ao sistema
          </Link>
          <button
            type="button"
            onClick={toggleDark}
            aria-label={dark ? "Ativar tema claro" : "Ativar tema escuro"}
            className="h-8 w-8 rounded-lg border border-border bg-card grid place-items-center text-muted-foreground hover:text-foreground transition-colors shrink-0"
          >
            {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </aside>

      {/* ─── Área principal da prévia ──────────────────────────────────────── */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar limpa em 3 zonas */}
        <header className="h-14 shrink-0 border-b border-border bg-card/90 backdrop-blur px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <Link
              href="/"
              className="lg:hidden inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground mr-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Sistema
            </Link>
            <span className="font-semibold text-foreground whitespace-nowrap shrink-0">
              Prévia do Informativo
            </span>
            <span className="hidden sm:inline text-muted-foreground">/</span>
            <span className="hidden sm:inline text-muted-foreground truncate">
              {doc.schoolName}
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Visualizações da prévia"
            className="inline-flex items-center gap-1 rounded-lg bg-muted p-1 border border-border/70 shrink-0"
          >
            {(
              [
                { key: "pdf", label: "PDF A4", icon: FileText },
                { key: "email", label: "E-mail HTML", icon: Mail },
                { key: "disparo", label: "Disparo de terça", icon: CalendarClock },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(item.key)}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0",
                    active
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              className="h-9 whitespace-nowrap shrink-0"
              onClick={() => void handleDownloadPdf()}
            >
              <Download className="w-4 h-4" />
              Baixar PDF A4
            </Button>
          </div>
        </header>

        {/* Faixa móvel de cenários (somente telas menores que lg) */}
        <div className="lg:hidden px-4 py-2 border-b border-border bg-muted/30 flex items-center gap-2 overflow-x-auto">
          {PREVIEW_SCENARIOS.map((sc) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => setScenarioId(sc.id)}
              className={cn(
                "px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap shrink-0",
                sc.id === scenarioId
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-card border-border text-muted-foreground",
              )}
            >
              {sc.label}
            </button>
          ))}
        </div>

        {/* ── CONTEÚDO DAS 3 ABAS ─────────────────────────────────────────── */}
        <main className="flex-1 min-h-0 overflow-y-auto thin-scroll bg-muted/35 p-4 sm:p-6">
          {/* ABA 1: PDF A4 */}
          {tab === "pdf" && (
            <div className="max-w-5xl mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-card border border-border rounded-xl px-4 py-3">
                <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold text-foreground">{pdfFilename}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {pdfMeta
                      ? `${pdfMeta.pages} ${pdfMeta.pages === 1 ? "página" : "páginas"} · ${pdfMeta.kb} KB · gerado em ${pdfMeta.ms} ms`
                      : "Gerando PDF vetorial…"}
                  </span>
                  {options.grayscalePreview && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-foreground inline-flex items-center gap-1">
                        <Printer className="w-3.5 h-3.5" /> Modo impressora P&amp;B
                      </span>
                    </>
                  )}
                </div>

                <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-0.5 border border-border/70">
                  <button
                    type="button"
                    onClick={() => setPdfViewMode("folha")}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
                      pdfViewMode === "folha"
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Folha A4 interativa
                  </button>
                  <button
                    type="button"
                    onClick={() => setPdfViewMode("binario")}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
                      pdfViewMode === "binario"
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    PDF real (pdf-lib)
                  </button>
                </div>
              </div>

              {pdfViewMode === "folha" ? (
                <InformativoA4Sheet doc={doc} options={options} />
              ) : (
                <div className="bg-card border border-border rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-border bg-muted/40 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      Arquivo binário real produzido pelo motor vetorial (o mesmo que sairá anexado pela Brevo).
                    </span>
                    {generatingPdf && (
                      <span className="inline-flex items-center gap-1.5 text-primary font-medium">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Atualizando…
                      </span>
                    )}
                  </div>
                  {pdfUrl ? (
                    <iframe
                      title="Visualizador do PDF A4 real"
                      src={pdfUrl}
                      className="w-full h-[78vh] min-h-[680px] bg-slate-200"
                    />
                  ) : (
                    <div className="h-[520px] grid place-items-center text-sm text-muted-foreground">
                      Montando o arquivo PDF vetorial…
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ABA 2: E-MAIL HTML */}
          {tab === "email" && (
            <div className="max-w-5xl mx-auto space-y-4">
              {/* Barra de controle do viewport de e-mail */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-card border border-border rounded-xl px-4 py-3">
                <div className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">Remetente Brevo API</span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span>
                    {toList.length > 0
                      ? `${toList.length} destinatário principal · ${ccList.length} CC merendeiras`
                      : "Atenção: escola sem e-mail principal cadastrado"}
                  </span>
                </div>

                <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-0.5 border border-border/70">
                  <button
                    type="button"
                    onClick={() => setEmailViewport("desktop")}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                      emailViewport === "desktop"
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Monitor className="w-3.5 h-3.5" /> Computador
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmailViewport("mobile")}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                      emailViewport === "mobile"
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Smartphone className="w-3.5 h-3.5" /> Celular (390px)
                  </button>
                </div>
              </div>

              {/* Aviso se o cenário selecionado não tiver e-mail principal */}
              {toList.length === 0 && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <div>
                    <div className="font-semibold">
                      Esta escola está sem e-mail principal (TO) cadastrado
                    </div>
                    <p className="mt-0.5 opacity-90">
                      No disparo automático de terça-feira, o sistema pula esta unidade sem travar as demais e registra o alerta no painel de status para correção.
                    </p>
                  </div>
                </div>
              )}

              {/* Moldura realista de caixa de entrada */}
              <div
                className={cn(
                  "mx-auto bg-card border border-border rounded-xl overflow-hidden shadow-xs transition-all",
                  emailViewport === "mobile" ? "max-w-[400px]" : "w-full",
                )}
              >
                <div className="px-5 py-4 border-b border-border space-y-2 bg-card">
                  <h2 className="text-sm sm:text-base font-bold text-foreground leading-snug">
                    {subject}
                  </h2>
                  <dl className="grid grid-cols-[54px_1fr] gap-y-1 text-xs">
                    <dt className="text-muted-foreground font-medium">De:</dt>
                    <dd className="text-foreground truncate">
                      Coordenação de Alimentação Escolar · LRV Alimenta &lt;nao-responda@alimentacao-lrv.org&gt;
                    </dd>
                    <dt className="text-muted-foreground font-medium">Para:</dt>
                    <dd className={cn("truncate", toList.length === 0 ? "text-amber-600 dark:text-amber-400 font-medium" : "text-foreground")}>
                      {toList.length > 0 ? toList.join(", ") : "(nenhum e-mail principal cadastrado)"}
                    </dd>
                    <dt className="text-muted-foreground font-medium">CC:</dt>
                    <dd className="text-muted-foreground truncate">
                      {ccList.length > 0 ? ccList.join(", ") : "—"}
                    </dd>
                  </dl>

                  {/* Anexo PDF clicável */}
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => void handleDownloadPdf()}
                      className="inline-flex items-center gap-2.5 rounded-lg border border-border bg-muted/50 hover:bg-muted px-3 py-2 text-left transition-colors"
                    >
                      <Paperclip className="w-4 h-4 text-primary shrink-0" />
                      <div className="leading-tight">
                        <div className="text-xs font-semibold text-foreground">{pdfFilename}</div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          PDF A4 · {pdfMeta ? `${pdfMeta.kb} KB · ${pdfMeta.pages} pág.` : "pronto"} · clique para baixar
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Corpo HTML isolado em iframe (idêntico ao cliente de e-mail) */}
                <iframe
                  title="Prévia do e-mail HTML"
                  srcDoc={emailHtml}
                  className={cn(
                    "w-full border-0 bg-[#f4f6f5]",
                    emailViewport === "mobile" ? "h-[680px]" : "h-[760px]",
                    options.grayscalePreview && "grayscale",
                  )}
                />
              </div>
            </div>
          )}

          {/* ABA 3: SIMULADOR DE DISPARO DE TERÇA-FEIRA */}
          {tab === "disparo" && (
            <div className="max-w-5xl mx-auto space-y-4">
              {/* Resumo do agendamento + ações de teste */}
              <div className="bg-card border border-border rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-bold tracking-tight">
                      Automação de Terça-feira à Tarde · Brevo API
                    </h2>
                    <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed">
                      Agenda fixa em <b className="text-foreground">{cronInfo.labelCuiaba}</b>{" "}
                      (<span className="font-mono">{cronInfo.cron}</span> UTC). Dispara somente a semana{" "}
                      <b className="text-foreground">ENVIADA</b> da entrega seguinte, exclusivamente com o pedido semanal oficial (sem pedidos extras) e sem duplicar escolas já notificadas.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-9"
                      onClick={() => {
                        setDispatchRows(INITIAL_DISPATCH_ROWS);
                        toast.info("Simulação reiniciada para o estado de terça antes do disparo.");
                      }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Reiniciar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-9"
                      disabled={dispatchRunning || dispatchCounts.pronta === 0}
                      onClick={runTuesdaySimulation}
                    >
                      <Send className="w-3.5 h-3.5" />
                      {dispatchRunning
                        ? "Disparando…"
                        : `Simular disparo de terça (${dispatchCounts.pronta})`}
                    </Button>
                  </div>
                </div>

                {/* 4 métricas tabulares enxutas */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-border/80">
                  <div>
                    <div className="text-[11px] text-muted-foreground">Unidades na semana</div>
                    <div className="text-xl font-bold font-mono tabular-nums mt-0.5">
                      {dispatchCounts.total}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted-foreground">Prontas para envio</div>
                    <div className="text-xl font-bold font-mono tabular-nums text-primary mt-0.5">
                      {dispatchCounts.pronta}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted-foreground">Enviadas com sucesso</div>
                    <div className="text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {dispatchCounts.enviada}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted-foreground">Sem e-mail principal</div>
                    <div className="text-xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
                      {dispatchCounts.semEmail}
                    </div>
                  </div>
                </div>

                {/* Envio de e-mail teste */}
                <div className="pt-3 border-t border-border/80 flex flex-wrap items-center gap-2.5">
                  <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">
                    Teste na minha caixa de entrada:
                  </span>
                  <Input
                    aria-label="E-mail de destino para teste"
                    value={testEmailTarget}
                    onChange={(e) => setTestEmailTarget(e.target.value)}
                    placeholder="seu.email@prefeitura.gov.br"
                    className="h-8 w-72 sm:w-80 text-xs bg-background"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs"
                    onClick={() => {
                      const valid = parseEmailList(testEmailTarget);
                      if (valid.length === 0) {
                        toast.error("Digite um e-mail válido para testar.");
                        return;
                      }
                      toast.success(
                        `Simulação: e-mail teste (${doc.schoolName} + PDF ${pdfMeta?.kb ?? 45} KB) enviado para ${valid[0]}`,
                      );
                    }}
                  >
                    <Mail className="w-3.5 h-3.5" /> Simular teste
                  </Button>
                </div>
              </div>

              {/* Tabela interativa das 25 escolas da rede */}
              <div className="bg-card border border-border rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2.5">
                  <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-0.5 border border-border/70">
                    {(
                      [
                        { key: "todas", label: `Todas (${dispatchCounts.total})` },
                        { key: "pronta", label: `Prontas (${dispatchCounts.pronta})` },
                        { key: "sem_email", label: `Sem e-mail (${dispatchCounts.semEmail})` },
                        { key: "enviada", label: `Enviadas (${dispatchCounts.enviada})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setDispatchFilter(f.key)}
                        className={cn(
                          "px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap tabular-nums",
                          dispatchFilter === f.key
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
                      value={dispatchSearch}
                      onChange={(e) => setDispatchSearch(e.target.value)}
                      placeholder="Buscar escola ou e-mail…"
                      className="h-8 pl-8 pr-7 w-56 text-xs bg-background"
                    />
                    {dispatchSearch && (
                      <button
                        type="button"
                        aria-label="Limpar busca"
                        onClick={() => setDispatchSearch("")}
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
                        <th className="py-2.5 px-3 font-semibold">Destinatário (TO) e CC merendeiras</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Itens</th>
                        <th className="py-2.5 px-3 font-semibold">Situação</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {filteredDispatchRows.map((row) => {
                        const isEditing = editingEmailId === row.schoolId;
                        return (
                          <tr key={row.schoolId} className="hover:bg-muted/25 transition-colors">
                            <td className="py-2.5 px-4 font-medium text-foreground whitespace-nowrap">
                              {row.schoolName}
                            </td>
                            <td className="py-2.5 px-3 min-w-[260px]">
                              {isEditing ? (
                                <div className="flex items-center gap-1.5">
                                  <Input
                                    aria-label={`E-mail principal de ${row.schoolName}`}
                                    value={editingEmailValue}
                                    onChange={(e) => setEditingEmailValue(e.target.value)}
                                    placeholder="escola@educacao.lrv.mt.gov.br"
                                    className="h-7 text-xs bg-background"
                                    autoFocus
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") saveEditedEmail(row.schoolId);
                                      if (e.key === "Escape") setEditingEmailId(null);
                                    }}
                                  />
                                  <Button
                                    type="button"
                                    size="sm"
                                    className="h-7 px-2.5 text-xs"
                                    onClick={() => saveEditedEmail(row.schoolId)}
                                  >
                                    Salvar
                                  </Button>
                                </div>
                              ) : (
                                <div className="leading-snug">
                                  {row.emailTo ? (
                                    <div className="text-foreground truncate max-w-[280px]">
                                      {row.emailTo}
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingEmailId(row.schoolId);
                                        setEditingEmailValue("");
                                      }}
                                      className="text-amber-700 dark:text-amber-400 font-medium hover:underline"
                                    >
                                      Sem e-mail principal · cadastrar na simulação
                                    </button>
                                  )}
                                  {row.emailCc && (
                                    <div className="text-[11px] text-muted-foreground truncate max-w-[280px]">
                                      CC: {row.emailCc}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                              {row.itemsCount} itens
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {row.status === "enviada" && (
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                  <Check className="w-3.5 h-3.5" /> Enviada · {row.sentAt}
                                </span>
                              )}
                              {row.status === "pronta" && (
                                <span className="text-muted-foreground">
                                  Aguardando terça {options.tuesdayHourCuiaba}h
                                </span>
                              )}
                              {row.status === "sem_email" && (
                                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                                  <AlertTriangle className="w-3.5 h-3.5" /> Falta e-mail TO
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() => openSchoolInPdf(row.schoolId)}
                              >
                                Ver PDF
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2.5 text-xs"
                                disabled={row.status === "sem_email"}
                                onClick={() => sendSingleSimulated(row)}
                              >
                                {row.status === "enviada" ? "Reenviar" : "Enviar"}
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredDispatchRows.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-10 text-center text-muted-foreground">
                            Nenhuma escola encontrada para este filtro.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
