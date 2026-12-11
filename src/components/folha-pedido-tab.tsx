"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  DEFAULT_BACK_QUALITY,
  DEFAULT_BAKERY_SCHEDULE,
  DEFAULT_FRONT_QUALITY,
  DEFAULT_PADARIA_QUALITY,
  buildFolhaPages,
  buildFolhaPdfFilename,
  formatProductSheetLabel,
  normalizeSheetText,
  type FolhaBakerySchedule,
  type FolhaCatalogProduct,
  type FolhaLayoutMode,
  type FolhaStoreConfig,
  type FolhaTemplate,
} from "@/lib/folha-pedido";
import { FolhaPedidoA4Sheet } from "@/components/folha-pedido-a4-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertTriangle,
  Check,
  Copy,
  FileDown,
  Files,
  Grid2x2,
  ListChecks,
  LoaderCircle,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";

interface ApiPayload {
  config: FolhaStoreConfig;
  catalog: FolhaCatalogProduct[];
  catOrder: string[];
  newProductIds: string[];
}

type ListFilter = "all" | "selected" | "front" | "back" | "zero";
type WorkspaceMode = "editor" | "matrix";

function cloneConfig(c: FolhaStoreConfig): FolhaStoreConfig {
  return JSON.parse(JSON.stringify(c)) as FolhaStoreConfig;
}

export function FolhaPedidoTab() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedConfig, setSavedConfig] = useState<FolhaStoreConfig | null>(null);
  const [draftConfig, setDraftConfig] = useState<FolhaStoreConfig | null>(null);
  const [catalog, setCatalog] = useState<FolhaCatalogProduct[]>([]);
  const [newProductIds, setNewProductIds] = useState<string[]>([]);

  const [activeTemplateId, setActiveTemplateId] = useState<string>("creche");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("editor");
  const [activePageIdx, setActivePageIdx] = useState<number>(0);
  const [hideZeroBalance, setHideZeroBalance] = useState<boolean>(false);
  const [bwMode, setBwMode] = useState<boolean>(false);

  // Filtros do checklist e da matriz
  const [search, setSearch] = useState<string>("");
  const [listFilter, setListFilter] = useState<ListFilter>("all");
  const [matrixOnlyNew, setMatrixOnlyNew] = useState<boolean>(false);
  const [matrixCategory, setMatrixCategory] = useState<string>("ALL");

  // Estados de rede
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Diálogo de edição / criação de modelo
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editingDraft, setEditingDraft] = useState<FolhaTemplate | null>(null);
  const [editingIsNew, setEditingIsNew] = useState(false);
  const [optionsFrontText, setOptionsFrontText] = useState("");
  const [optionsBackText, setOptionsBackText] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api<ApiPayload>("/api/folha-pedido");
      setSavedConfig(data.config);
      setDraftConfig(cloneConfig(data.config));
      setCatalog(data.catalog);
      setNewProductIds(data.newProductIds);
      setActiveTemplateId((cur) =>
        data.config.templates.some((t) => t.id === cur)
          ? cur
          : (data.config.templates[0]?.id ?? "creche"),
      );
    } catch (e) {
      setLoadError((e as Error).message || "Não foi possível carregar as folhas de pedido.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      void load();
    });
    return () => cancelAnimationFrame(raf);
  }, [load]);

  const dirty = useMemo(() => {
    if (!savedConfig || !draftConfig) return false;
    return JSON.stringify(savedConfig.templates) !== JSON.stringify(draftConfig.templates);
  }, [savedConfig, draftConfig]);

  const activeTemplate = useMemo(() => {
    if (!draftConfig) return null;
    return (
      draftConfig.templates.find((t) => t.id === activeTemplateId) ??
      draftConfig.templates[0] ??
      null
    );
  }, [draftConfig, activeTemplateId]);

  const pages = useMemo(() => {
    if (!activeTemplate) return [];
    return buildFolhaPages(activeTemplate, catalog, { hideZeroBalance });
  }, [activeTemplate, catalog, hideZeroBalance]);

  const safePageIdx = Math.min(activePageIdx, Math.max(0, pages.length - 1));
  const currentPage = pages[safePageIdx] ?? null;

  const newProductSet = useMemo(() => new Set(newProductIds), [newProductIds]);

  const categories = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const p of catalog) {
      if (!seen.has(p.category)) {
        seen.add(p.category);
        out.push(p.category);
      }
    }
    return out;
  }, [catalog]);

  const zeroBalanceCount = useMemo(
    () => catalog.filter((p) => !p.hasBalance).length,
    [catalog],
  );

  // Resumo por modelo para o seletor superior
  const templateStats = useMemo(() => {
    const map = new Map<
      string,
      { total: number; front: number; back: number; zeroIncluded: number; pageCount: number }
    >();
    if (!draftConfig) return map;
    for (const tpl of draftConfig.templates) {
      const sel = new Set(tpl.productIds);
      let front = 0;
      let back = 0;
      let zeroIncluded = 0;
      for (const p of catalog) {
        if (!sel.has(p.id)) continue;
        if (!p.hasBalance) zeroIncluded++;
        if (hideZeroBalance && !p.hasBalance) continue;
        if (p.isStockable) back++;
        else front++;
      }
      map.set(tpl.id, {
        total: front + back,
        front,
        back,
        zeroIncluded,
        pageCount: tpl.layoutMode === "pagina_unica" ? 1 : 2,
      });
    }
    return map;
  }, [draftConfig, catalog, hideZeroBalance]);

  // Checklist agrupado na ordem exata da Grade de Lançamento
  const filteredChecklistGroups = useMemo(() => {
    if (!activeTemplate) return [];
    const selSet = new Set(activeTemplate.productIds);
    const term = normalizeSheetText(search);
    const groupsMap = new Map<string, FolhaCatalogProduct[]>();

    for (const p of catalog) {
      if (listFilter === "selected" && !selSet.has(p.id)) continue;
      if (listFilter === "front" && p.isStockable) continue;
      if (listFilter === "back" && !p.isStockable) continue;
      if (listFilter === "zero" && p.hasBalance) continue;
      if (term) {
        const hay = normalizeSheetText(`${p.name} ${p.category} ${p.unit}`);
        if (!hay.includes(term)) continue;
      }
      const arr = groupsMap.get(p.category) ?? [];
      arr.push(p);
      groupsMap.set(p.category, arr);
    }

    return Array.from(groupsMap.entries()).map(([category, items]) => ({
      category,
      isStockable: items[0]?.isStockable ?? false,
      items,
      selectedCount: items.filter((i) => selSet.has(i.id)).length,
    }));
  }, [activeTemplate, catalog, search, listFilter]);

  // Produtos filtrados para a Matriz Rápida (4 modelos lado a lado)
  const matrixGroups = useMemo(() => {
    const term = normalizeSheetText(search);
    const groupsMap = new Map<string, FolhaCatalogProduct[]>();

    for (const p of catalog) {
      if (matrixOnlyNew && !newProductSet.has(p.id)) continue;
      if (matrixCategory !== "ALL" && p.category !== matrixCategory) continue;
      if (term) {
        const hay = normalizeSheetText(`${p.name} ${p.category} ${p.unit}`);
        if (!hay.includes(term)) continue;
      }
      const arr = groupsMap.get(p.category) ?? [];
      arr.push(p);
      groupsMap.set(p.category, arr);
    }
    return Array.from(groupsMap.entries()).map(([category, items]) => ({
      category,
      isStockable: items[0]?.isStockable ?? false,
      items,
    }));
  }, [catalog, search, matrixOnlyNew, newProductSet, matrixCategory]);

  // Mutações no rascunho local
  const toggleProductInTemplate = (templateId: string, productId: string) => {
    setDraftConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        templates: prev.templates.map((tpl) => {
          if (tpl.id !== templateId) return tpl;
          const exists = tpl.productIds.includes(productId);
          return {
            ...tpl,
            productIds: exists
              ? tpl.productIds.filter((id) => id !== productId)
              : [...tpl.productIds, productId],
          };
        }),
      };
    });
  };

  const setCategorySelection = (templateId: string, productIdsToSet: string[], checked: boolean) => {
    setDraftConfig((prev) => {
      if (!prev) return prev;
      const targetSet = new Set(productIdsToSet);
      return {
        ...prev,
        templates: prev.templates.map((tpl) => {
          if (tpl.id !== templateId) return tpl;
          const cur = new Set(tpl.productIds);
          if (checked) {
            for (const id of targetSet) cur.add(id);
          } else {
            for (const id of targetSet) cur.delete(id);
          }
          return { ...tpl, productIds: Array.from(cur) };
        }),
      };
    });
  };

  const updateBakerySchedule = (templateId: string, patch: Partial<FolhaBakerySchedule>) => {
    setDraftConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        templates: prev.templates.map((tpl) => {
          if (tpl.id !== templateId) return tpl;
          const current = tpl.bakerySchedule ?? { ...DEFAULT_BAKERY_SCHEDULE, enabled: true };
          return {
            ...tpl,
            bakerySchedule: { ...current, ...patch },
          };
        }),
      };
    });
  };

  const saveChanges = async (): Promise<boolean> => {
    if (!draftConfig) return false;
    setSaving(true);
    try {
      const res = await api<{ ok: boolean; config: FolhaStoreConfig; newProductIds: string[] }>(
        "/api/folha-pedido",
        {
          method: "POST",
          body: JSON.stringify({ action: "save", config: draftConfig }),
        },
      );
      setSavedConfig(res.config);
      setDraftConfig(cloneConfig(res.config));
      setNewProductIds(res.newProductIds);
      toast.success("Modelos de folha salvos com sucesso.");
      return true;
    } catch (e) {
      toast.error((e as Error).message || "Erro ao salvar modelos.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const markNewReviewed = async () => {
    setSaving(true);
    try {
      const res = await api<{ ok: boolean; config: FolhaStoreConfig; newProductIds: string[] }>(
        "/api/folha-pedido",
        {
          method: "POST",
          body: JSON.stringify({ action: "mark-reviewed" }),
        },
      );
      setSavedConfig(res.config);
      setDraftConfig(cloneConfig(res.config));
      setNewProductIds(res.newProductIds);
      setMatrixOnlyNew(false);
      toast.success("Catálogo marcado como revisado.");
    } catch (e) {
      toast.error((e as Error).message || "Erro ao marcar itens revisados.");
    } finally {
      setSaving(false);
    }
  };

  const resetActiveBuiltin = async () => {
    if (!activeTemplate?.builtin) return;
    setResetting(true);
    try {
      const res = await api<{ ok: boolean; config: FolhaStoreConfig; newProductIds: string[] }>(
        "/api/folha-pedido",
        {
          method: "POST",
          body: JSON.stringify({ action: "reset-template", templateId: activeTemplate.id }),
        },
      );
      setSavedConfig(res.config);
      setDraftConfig(cloneConfig(res.config));
      setNewProductIds(res.newProductIds);
      toast.success(`Seleção padrão de "${activeTemplate.name}" restaurada.`);
    } catch (e) {
      toast.error((e as Error).message || "Erro ao restaurar padrão.");
    } finally {
      setResetting(false);
    }
  };

  const downloadPdf = async (templateId: string, filenameLabel: string) => {
    if (dirty) {
      const ok = await saveChanges();
      if (!ok) return;
    }
    setDownloadingId(templateId);
    try {
      const qs = new URLSearchParams({
        templateId,
        hideZeroBalance: hideZeroBalance ? "1" : "0",
      });
      const res = await fetch(`/api/folha-pedido/pdf?${qs.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || `Erro ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = buildFolhaPdfFilename(filenameLabel);
      a.click();
      URL.revokeObjectURL(url);
      toast.success(
        templateId === "all"
          ? "Pacote completo em PDF baixado."
          : `PDF "${filenameLabel}" pronto para impressão.`,
      );
    } catch (e) {
      toast.error((e as Error).message || "Falha ao baixar PDF.");
    } finally {
      setDownloadingId(null);
    }
  };

  const openEditModal = (tpl: FolhaTemplate) => {
    setEditingDraft(JSON.parse(JSON.stringify(tpl)) as FolhaTemplate);
    setOptionsFrontText(tpl.frontQuality.options.join(", "));
    setOptionsBackText(tpl.backQuality.options.join(", "));
    setEditingIsNew(false);
    setSettingsOpen(true);
  };

  const openNewModal = (duplicateFrom?: FolhaTemplate) => {
    const base = duplicateFrom ?? activeTemplate;
    const id = `modelo-${Date.now().toString(36)}`;
    const next: FolhaTemplate = {
      id,
      name: duplicateFrom ? `${duplicateFrom.name} (cópia)` : "Novo modelo personalizado",
      shortBadge: duplicateFrom ? `${duplicateFrom.shortBadge.slice(0, 18)} 2` : "PERSONALIZADO",
      description: duplicateFrom ? duplicateFrom.description : "Modelo personalizado para unidades específicas.",
      layoutMode: base?.layoutMode ?? "frente_verso",
      headerTitle: base?.headerTitle ?? "Folha de Pedido — Alimentação Escolar",
      backHeaderTitle: base?.backHeaderTitle ?? "Centro de Distribuição — Alimentação Escolar (Estocáveis)",
      fixedUnitLabel: base?.fixedUnitLabel ?? null,
      hideUnitField: base?.hideUnitField ?? false,
      bakerySchedule: base?.bakerySchedule
        ? { ...base.bakerySchedule }
        : { ...DEFAULT_BAKERY_SCHEDULE },
      productIds: base ? [...base.productIds] : [],
      frontQuality: base ? { ...base.frontQuality, options: [...base.frontQuality.options] } : { ...DEFAULT_FRONT_QUALITY },
      backQuality: base ? { ...base.backQuality, options: [...base.backQuality.options] } : { ...DEFAULT_BACK_QUALITY },
      builtin: false,
    };
    setEditingDraft(next);
    setOptionsFrontText(next.frontQuality.options.join(", "));
    setOptionsBackText(next.backQuality.options.join(", "));
    setEditingIsNew(true);
    setSettingsOpen(true);
  };

  const applyTemplateModal = () => {
    if (!editingDraft || !draftConfig) return;
    const parseOpts = (raw: string, fallback: string[]) => {
      const list = raw
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 6);
      return list.length > 0 ? list : fallback;
    };
    const updated: FolhaTemplate = {
      ...editingDraft,
      name: editingDraft.name.trim() || "Modelo sem nome",
      shortBadge: (editingDraft.shortBadge.trim() || "MODELO").toUpperCase().slice(0, 28),
      frontQuality: {
        ...editingDraft.frontQuality,
        options: parseOpts(
          optionsFrontText,
          editingDraft.layoutMode === "pagina_unica"
            ? DEFAULT_PADARIA_QUALITY.options
            : DEFAULT_FRONT_QUALITY.options,
        ),
      },
      backQuality: {
        ...editingDraft.backQuality,
        options: parseOpts(optionsBackText, DEFAULT_BACK_QUALITY.options),
      },
    };

    setDraftConfig((prev) => {
      if (!prev) return prev;
      if (editingIsNew) {
        return { ...prev, templates: [...prev.templates, updated] };
      }
      return {
        ...prev,
        templates: prev.templates.map((t) => (t.id === updated.id ? updated : t)),
      };
    });
    setActiveTemplateId(updated.id);
    setSettingsOpen(false);
    toast.info("Ajuste aplicado ao rascunho — clique em Salvar alterações para gravar.");
  };

  const deleteCustomTemplate = (id: string) => {
    if (!draftConfig) return;
    const target = draftConfig.templates.find((t) => t.id === id);
    if (!target || target.builtin) return;
    const remaining = draftConfig.templates.filter((t) => t.id !== id);
    setDraftConfig({ ...draftConfig, templates: remaining });
    setActiveTemplateId(remaining[0]?.id ?? "creche");
    setSettingsOpen(false);
    toast.info(`Modelo "${target.name}" removido do rascunho.`);
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 space-y-4">
        <div className="h-6 w-64 rounded bg-muted animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-20 rounded-lg bg-muted/60 animate-pulse" />
          ))}
        </div>
        <div className="h-96 rounded-lg bg-muted/40 animate-pulse" />
      </div>
    );
  }

  if (loadError || !draftConfig || !activeTemplate) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center space-y-3">
        <AlertTriangle className="w-7 h-7 mx-auto text-amber-600" />
        <p className="text-sm text-foreground font-medium">
          {loadError || "Não foi possível carregar os modelos de folha."}
        </p>
        <Button size="sm" variant="outline" onClick={() => void load()}>
          Tentar novamente
        </Button>
      </div>
    );
  }

  const activeSelSet = new Set(activeTemplate.productIds);
  const activeStats = templateStats.get(activeTemplate.id);

  return (
    <div className="space-y-4">
      {/* Cabeçalho funcional + ações principais */}
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h2 className="text-base font-semibold text-foreground tracking-tight">
              Folhas de Pedido — Alimentação Escolar
            </h2>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Modelos em branco para impressão frente e verso, sempre sincronizados com o catálogo ativo e na mesma ordem da Grade de Lançamento.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="outline"
              className="h-9 whitespace-nowrap"
              onClick={() => openNewModal()}
              disabled={draftConfig.templates.length >= 12}
            >
              <Plus className="w-3.5 h-3.5" />
              Novo modelo
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="h-9 whitespace-nowrap"
              onClick={() => void downloadPdf("all", "Todos-os-Modelos")}
              disabled={downloadingId !== null}
            >
              {downloadingId === "all" ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Files className="w-3.5 h-3.5" />
              )}
              Pacote ({draftConfig.templates.length} modelos)
            </Button>

            <Button
              size="sm"
              className="h-9 whitespace-nowrap"
              onClick={() => void downloadPdf(activeTemplate.id, activeTemplate.name)}
              disabled={downloadingId !== null}
              data-folha="download-pdf"
            >
              {downloadingId === activeTemplate.id ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              Baixar PDF A4
            </Button>
          </div>
        </div>

        {/* Aviso de novos produtos da licitação não revisados */}
        {newProductIds.length > 0 && (
          <div className="rounded-lg border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
              <span className="font-semibold">
                {newProductIds.length}{" "}
                {newProductIds.length === 1
                  ? "item novo no catálogo"
                  : "itens novos no catálogo"}
              </span>{" "}
              ainda não foram revisados nos modelos de folha. Abra a matriz rápida para marcar em quais fases eles entram.
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs whitespace-nowrap bg-background"
                onClick={() => {
                  setWorkspaceMode("matrix");
                  setMatrixOnlyNew(true);
                }}
              >
                Revisar na matriz
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-8 text-xs whitespace-nowrap"
                onClick={() => void markNewReviewed()}
                disabled={saving}
              >
                Marcar revisados
              </Button>
            </div>
          </div>
        )}

        {/* Seletor dos modelos (sem pílulas decorativas; metadados limpos em texto tabular) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {draftConfig.templates.map((tpl) => {
            const st = templateStats.get(tpl.id);
            const active = tpl.id === activeTemplate.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setActiveTemplateId(tpl.id);
                  setActivePageIdx(0);
                }}
                data-folha-model={tpl.id}
                className={cn(
                  "text-left rounded-lg border p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "border-primary bg-primary/[0.06] dark:bg-primary/[0.12]"
                    : "border-border bg-background hover:bg-muted/40",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-foreground truncate">
                    {tpl.name}
                  </span>
                  {active && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                  <span>{st?.total ?? 0} itens</span>
                  <span aria-hidden="true">·</span>
                  {tpl.layoutMode === "pagina_unica" ? (
                    <span>1 página</span>
                  ) : (
                    <span>
                      {st?.front ?? 0} forn. / {st?.back ?? 0} CD
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Barra de controles de visualização e filtro de saldo */}
        <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-muted/70">
            <button
              type="button"
              onClick={() => setWorkspaceMode("editor")}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
                workspaceMode === "editor"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <ListChecks className="w-3.5 h-3.5" />
              Checklist e prévia A4
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode("matrix")}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
                workspaceMode === "matrix"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Grid2x2 className="w-3.5 h-3.5" />
              Matriz rápida ({draftConfig.templates.length} modelos)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
              <Switch
                checked={hideZeroBalance}
                onCheckedChange={setHideZeroBalance}
                data-folha="hide-zero-balance"
              />
              <span>
                Ocultar itens sem saldo{" "}
                <span className="text-muted-foreground tabular-nums">({zeroBalanceCount})</span>
              </span>
            </label>

            {workspaceMode === "editor" && (
              <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
                <Switch checked={bwMode} onCheckedChange={setBwMode} />
                <span className="inline-flex items-center gap-1">
                  <Printer className="w-3.5 h-3.5 text-muted-foreground" />
                  Simular P&amp;B
                </span>
              </label>
            )}
          </div>
        </div>
      </div>

      {/* Barra de alterações não salvas */}
      {dirty && (
        <div className="rounded-lg border border-primary/40 bg-primary/[0.06] dark:bg-primary/[0.14] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-medium text-foreground">
            Você tem alterações não salvas nos modelos de folha.
          </p>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="h-8 text-xs"
              onClick={() => {
                if (savedConfig) setDraftConfig(cloneConfig(savedConfig));
              }}
              disabled={saving}
            >
              Descartar
            </Button>
            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => void saveChanges()}
              disabled={saving}
              data-folha="save-changes"
            >
              {saving ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              Salvar alterações
            </Button>
          </div>
        </div>
      )}

      {/* MODO 1: Checklist à esquerda + Prévia A4 viva à direita */}
      {workspaceMode === "editor" ? (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(360px,430px)_1fr] gap-4 items-start">
          {/* Painel esquerdo: Checklist editável do modelo */}
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="p-3.5 border-b border-border space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-foreground truncate">
                    {activeTemplate.name}
                  </h3>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                    {activeTemplate.description || "Selecione os itens que entram neste modelo."}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    title="Configurar cabeçalho e rodapé de qualidade"
                    onClick={() => openEditModal(activeTemplate)}
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    title="Duplicar este modelo"
                    onClick={() => openNewModal(activeTemplate)}
                    disabled={draftConfig.templates.length >= 12}
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </Button>
                  {activeTemplate.builtin && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      title="Restaurar itens padrão deste modelo"
                      onClick={() => void resetActiveBuiltin()}
                      disabled={resetting}
                    >
                      {resetting ? (
                        <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                    </Button>
                  )}
                </div>
              </div>

              {/* Busca */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar produto ou categoria..."
                  className="h-8 pl-8 text-xs"
                />
              </div>

              {/* Filtros segmentados em linha única */}
              <div className="grid grid-cols-5 gap-1 p-1 rounded-lg bg-muted/65">
                {(
                  [
                    { id: "all", label: "Todos" },
                    { id: "selected", label: `Ativos (${activeTemplate.productIds.length})` },
                    { id: "front", label: "Forn." },
                    { id: "back", label: "CD" },
                    { id: "zero", label: "Saldo 0" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setListFilter(f.id)}
                    className={cn(
                      "px-1.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap tabular-nums text-center",
                      listFilter === f.id
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Lista categorizada exatamente na ordem da Grade de Lançamento */}
            <div className="max-h-[680px] overflow-y-auto divide-y divide-border">
              {filteredChecklistGroups.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  Nenhum produto encontrado com os filtros atuais.
                </div>
              ) : (
                filteredChecklistGroups.map((grp) => {
                  const allSelected = grp.selectedCount === grp.items.length;
                  return (
                    <div key={grp.category}>
                      <div className="sticky top-0 z-10 bg-muted/90 backdrop-blur-xs px-3.5 py-2 flex items-center justify-between gap-2 border-b border-border/70">
                        <div className="min-w-0 flex items-center gap-1.5 text-[11px]">
                          <span className="font-semibold text-foreground truncate">
                            {grp.category}
                          </span>
                          <span className="text-muted-foreground" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-muted-foreground tabular-nums shrink-0">
                            {grp.selectedCount}/{grp.items.length}
                          </span>
                          <span className="text-muted-foreground" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-muted-foreground shrink-0">
                            {grp.isStockable ? "CD" : "Forn."}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setCategorySelection(
                              activeTemplate.id,
                              grp.items.map((i) => i.id),
                              !allSelected,
                            )
                          }
                          className="text-[11px] font-medium text-primary hover:underline whitespace-nowrap shrink-0"
                        >
                          {allSelected ? "Desmarcar grupo" : "Marcar grupo"}
                        </button>
                      </div>

                      <div className="divide-y divide-border/50">
                        {grp.items.map((item) => {
                          const checked = activeSelSet.has(item.id);
                          const hiddenByZero = checked && hideZeroBalance && !item.hasBalance;
                          const isNew = newProductSet.has(item.id);
                          return (
                            <label
                              key={item.id}
                              className={cn(
                                "flex items-center justify-between gap-2.5 px-3.5 py-2 text-xs cursor-pointer transition-colors hover:bg-muted/35",
                                hiddenByZero && "opacity-55",
                              )}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={() =>
                                    toggleProductInTemplate(activeTemplate.id, item.id)
                                  }
                                />
                                <span
                                  className={cn(
                                    "truncate",
                                    checked ? "text-foreground font-medium" : "text-muted-foreground",
                                  )}
                                >
                                  {formatProductSheetLabel(item.name, item.unit)}
                                </span>
                              </span>

                              <span className="shrink-0 flex items-center gap-1.5 text-[10.5px] tabular-nums">
                                {isNew && (
                                  <span className="font-semibold text-amber-700 dark:text-amber-400">
                                    novo
                                  </span>
                                )}
                                {!item.hasBalance && (
                                  <span className="text-amber-700 dark:text-amber-400">
                                    {hiddenByZero ? "oculto (saldo 0)" : "sem saldo"}
                                  </span>
                                )}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Painel direito: Prévia A4 em tempo real */}
          <div className="rounded-xl border border-border bg-muted/35 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-background border border-border">
                {pages.map((pg, idx) => (
                  <button
                    key={pg.side}
                    type="button"
                    onClick={() => setActivePageIdx(idx)}
                    className={cn(
                      "px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap tabular-nums",
                      safePageIdx === idx
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {pg.side === "front"
                      ? `Página 1 · Fornecedores (${pg.itemCount})`
                      : pg.side === "back"
                        ? `Página 2 · Estoque CD (${pg.itemCount})`
                        : `Folha única (${pg.itemCount})`}
                  </button>
                ))}
              </div>

              <div className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                {activeStats && hideZeroBalance && activeStats.zeroIncluded > 0 ? (
                  <span>
                    {activeStats.zeroIncluded}{" "}
                    {activeStats.zeroIncluded === 1 ? "item ocultado" : "itens ocultados"} por saldo 0
                  </span>
                ) : activeTemplate.layoutMode === "pagina_unica" ? (
                  <span>Folha única em branco</span>
                ) : (
                  <span>Em branco · frente e verso</span>
                )}
              </div>
            </div>

            {activeTemplate.bakerySchedule?.enabled && (
              <div className="rounded-lg border border-border bg-card p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-foreground">
                    Programação da Padaria (sai no topo da folha)
                  </p>
                  <span className="text-[11px] text-muted-foreground">
                    Preencha aqui antes de baixar ou deixe vazio para escrever à caneta
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">Lanche da semana</Label>
                    <Input
                      value={activeTemplate.bakerySchedule.lanche}
                      onChange={(e) =>
                        updateBakerySchedule(activeTemplate.id, { lanche: e.target.value })
                      }
                      placeholder="Ex.: Cachorro-quente e bolo"
                      className="h-8 text-xs"
                      maxLength={140}
                      data-folha="padaria-lanche"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">Qtd. Pão Francês</Label>
                    <Input
                      value={activeTemplate.bakerySchedule.paoFrances}
                      onChange={(e) =>
                        updateBakerySchedule(activeTemplate.id, { paoFrances: e.target.value })
                      }
                      placeholder="Ex.: 1.800 unid."
                      className="h-8 text-xs"
                      maxLength={40}
                      data-folha="padaria-pao-frances"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Qtd. Pão de Cachorro-Quente
                    </Label>
                    <Input
                      value={activeTemplate.bakerySchedule.paoCachorroQuente}
                      onChange={(e) =>
                        updateBakerySchedule(activeTemplate.id, {
                          paoCachorroQuente: e.target.value,
                        })
                      }
                      placeholder="Ex.: 1.200 unid."
                      className="h-8 text-xs"
                      maxLength={40}
                      data-folha="padaria-pao-hotdog"
                    />
                  </div>
                </div>
              </div>
            )}

            {currentPage?.overflowWarning && (
              <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Esta página está bem cheia ({currentPage.itemCount} itens). As linhas do PDF foram comprimidas ao máximo para tentar caber em 1 folha — se mesmo assim o conteúdo transbordar, desmarque itens pouco usados ou volte ao formato frente e verso.
                </span>
              </div>
            )}

            {currentPage && <FolhaPedidoA4Sheet plan={currentPage} bwMode={bwMode} />}
          </div>
        </div>
      ) : (
        /* MODO 2: Matriz rápida (todos os modelos lado a lado) */
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="p-3.5 border-b border-border flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filtrar produto na matriz..."
                  className="h-8 pl-8 text-xs"
                />
              </div>

              <Select value={matrixCategory} onValueChange={setMatrixCategory}>
                <SelectTrigger className="h-8 w-52 text-xs">
                  <SelectValue placeholder="Todas as categorias" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Todas as categorias</SelectItem>
                  {categories.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {newProductIds.length > 0 && (
                <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none ml-1">
                  <Switch checked={matrixOnlyNew} onCheckedChange={setMatrixOnlyNew} />
                  <span>Apenas itens novos ({newProductIds.length})</span>
                </label>
              )}
            </div>

            <span className="text-[11px] text-muted-foreground">
              Marque diretamente em quais modelos cada produto aparece
            </span>
          </div>

          <div className="overflow-x-auto max-h-[680px]">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-muted border-b border-border">
                <tr>
                  <th className="text-left font-semibold text-foreground px-3.5 py-2.5 min-w-[260px]">
                    Produto (ordem da Grade de Lançamento)
                  </th>
                  <th className="text-left font-semibold text-muted-foreground px-2 py-2.5 w-[90px]">
                    Origem
                  </th>
                  {draftConfig.templates.map((tpl) => (
                    <th
                      key={tpl.id}
                      className="text-center font-semibold text-foreground px-2.5 py-2.5 min-w-[118px]"
                    >
                      <span className="block truncate max-w-[130px] mx-auto">{tpl.name}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {matrixGroups.length === 0 ? (
                  <tr>
                    <td
                      colSpan={2 + draftConfig.templates.length}
                      className="py-10 text-center text-muted-foreground"
                    >
                      Nenhum produto encontrado na matriz com os filtros atuais.
                    </td>
                  </tr>
                ) : (
                  matrixGroups.flatMap((grp) => [
                    <tr key={`mcat-${grp.category}`} className="bg-muted/50">
                      <td
                        colSpan={2 + draftConfig.templates.length}
                        className="px-3.5 py-1.5 text-[11px] font-semibold text-foreground"
                      >
                        {grp.category}{" "}
                        <span className="font-normal text-muted-foreground tabular-nums">
                          · {grp.items.length} {grp.items.length === 1 ? "item" : "itens"}
                        </span>
                      </td>
                    </tr>,
                    ...grp.items.map((item) => {
                      const isNew = newProductSet.has(item.id);
                      return (
                        <tr key={item.id} className="hover:bg-muted/30">
                          <td className="px-3.5 py-2 text-foreground">
                            <div className="flex items-center gap-2">
                              <span>{formatProductSheetLabel(item.name, item.unit)}</span>
                              {isNew && (
                                <span className="text-[10.5px] font-semibold text-amber-700 dark:text-amber-400">
                                  novo
                                </span>
                              )}
                              {!item.hasBalance && (
                                <span className="text-[10.5px] text-muted-foreground">
                                  · sem saldo
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-2 py-2 text-[11px] text-muted-foreground whitespace-nowrap">
                            {item.isStockable ? "Estoque CD" : "Fornecedor"}
                          </td>
                          {draftConfig.templates.map((tpl) => {
                            const checked = tpl.productIds.includes(item.id);
                            return (
                              <td key={tpl.id} className="px-2.5 py-2 text-center">
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={() =>
                                    toggleProductInTemplate(tpl.id, item.id)
                                  }
                                  aria-label={`${item.name} em ${tpl.name}`}
                                />
                              </td>
                            );
                          })}
                        </tr>
                      );
                    }),
                  ])
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Diálogo de configuração / criação de modelo */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingIsNew ? "Novo modelo de folha" : `Configurar modelo — ${editingDraft?.name ?? ""}`}
            </DialogTitle>
            <DialogDescription>
              Personalize o título impresso, o formato de páginas e o bloco do Relatório de Qualidade no rodapé.
            </DialogDescription>
          </DialogHeader>

          {editingDraft && (
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Nome do modelo</Label>
                  <Input
                    value={editingDraft.name}
                    onChange={(e) => setEditingDraft({ ...editingDraft, name: e.target.value })}
                    maxLength={70}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Etiqueta no topo do PDF</Label>
                  <Input
                    value={editingDraft.shortBadge}
                    onChange={(e) =>
                      setEditingDraft({ ...editingDraft, shortBadge: e.target.value })
                    }
                    maxLength={28}
                    placeholder="Ex.: CRECHE"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Formato de impressão</Label>
                  <Select
                    value={editingDraft.layoutMode}
                    onValueChange={(v) =>
                      setEditingDraft({ ...editingDraft, layoutMode: v as FolhaLayoutMode })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="frente_verso">
                        Frente e verso (Pág. 1 Fornecedores · Pág. 2 CD)
                      </SelectItem>
                      <SelectItem value="pagina_unica">
                        Folha única (tudo em 1 página, ex.: Padaria)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Nome fixo no campo Escola/Unidade (opcional)</Label>
                  <Input
                    value={editingDraft.fixedUnitLabel ?? ""}
                    onChange={(e) =>
                      setEditingDraft({
                        ...editingDraft,
                        fixedUnitLabel: e.target.value.trim() ? e.target.value : null,
                      })
                    }
                    disabled={Boolean(editingDraft.hideUnitField)}
                    placeholder="Deixe vazio para linha em branco"
                    maxLength={60}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
                  <Switch
                    checked={Boolean(editingDraft.hideUnitField)}
                    onCheckedChange={(v) =>
                      setEditingDraft({ ...editingDraft, hideUnitField: v })
                    }
                  />
                  <span>Ocultar campo Escola/Unidade (ex.: Padaria)</span>
                </label>

                <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
                  <Switch
                    checked={Boolean(editingDraft.bakerySchedule?.enabled)}
                    onCheckedChange={(v) =>
                      setEditingDraft({
                        ...editingDraft,
                        bakerySchedule: {
                          ...(editingDraft.bakerySchedule ?? DEFAULT_BAKERY_SCHEDULE),
                          enabled: v,
                        },
                      })
                    }
                  />
                  <span>Quadro de Lanche e Pães (Padaria)</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Título da Página 1</Label>
                  <Input
                    value={editingDraft.headerTitle}
                    onChange={(e) =>
                      setEditingDraft({ ...editingDraft, headerTitle: e.target.value })
                    }
                    maxLength={90}
                  />
                </div>
                {editingDraft.layoutMode === "frente_verso" && (
                  <div className="space-y-1.5">
                    <Label className="text-xs">Título da Página 2 (CD)</Label>
                    <Input
                      value={editingDraft.backHeaderTitle}
                      onChange={(e) =>
                        setEditingDraft({ ...editingDraft, backHeaderTitle: e.target.value })
                      }
                      maxLength={90}
                    />
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Descrição breve (visível apenas no painel)</Label>
                <Input
                  value={editingDraft.description}
                  onChange={(e) =>
                    setEditingDraft({ ...editingDraft, description: e.target.value })
                  }
                  maxLength={180}
                />
              </div>

              <div className="pt-2 border-t border-border space-y-2.5">
                <p className="text-xs font-semibold text-foreground">
                  Rodapé de qualidade — Página 1
                </p>
                <div className="space-y-1.5">
                  <Label className="text-xs">Pergunta principal</Label>
                  <Input
                    value={editingDraft.frontQuality.question}
                    onChange={(e) =>
                      setEditingDraft({
                        ...editingDraft,
                        frontQuality: { ...editingDraft.frontQuality, question: e.target.value },
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Opções de ocorrência (separadas por vírgula)</Label>
                  <Input
                    value={optionsFrontText}
                    onChange={(e) => setOptionsFrontText(e.target.value)}
                  />
                </div>
              </div>

              {editingDraft.layoutMode === "frente_verso" && (
                <div className="pt-2 border-t border-border space-y-2.5">
                  <p className="text-xs font-semibold text-foreground">
                    Rodapé de recebimento — Página 2 (Centro de Distribuição)
                  </p>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Pergunta principal</Label>
                    <Input
                      value={editingDraft.backQuality.question}
                      onChange={(e) =>
                        setEditingDraft({
                          ...editingDraft,
                          backQuality: { ...editingDraft.backQuality, question: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Opções de ocorrência (separadas por vírgula)</Label>
                    <Input
                      value={optionsBackText}
                      onChange={(e) => setOptionsBackText(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="flex-row items-center justify-between sm:justify-between gap-2">
            <div>
              {editingDraft && !editingIsNew && !editingDraft.builtin && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  onClick={() => deleteCustomTemplate(editingDraft.id)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Excluir modelo
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => setSettingsOpen(false)}>
                Cancelar
              </Button>
              <Button size="sm" onClick={applyTemplateModal}>
                Aplicar no rascunho
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
