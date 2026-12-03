"use client";

import { motion } from "framer-motion";
import {
  ArrowRight, CheckCircle2, ChevronRight, Clock, Lock,
  PencilLine, Printer, Split, Truck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnimatedNumber } from "@/components/animated-number";
import { computeCycleProgress, type PulseSummary } from "@/lib/dashboard-pulse";
import { dateOnly, fmtBR, fmtMoney } from "@/store/app-store";
import { cn } from "@/lib/utils";

export interface HeroWeekInfo {
  id: string;
  label: string;
  status: string;
  startDate: string;
  closeDue: string;
  closeLate: boolean;
  dispatchFrom: string | null;
  dispatchTo: string | null;
  deliveryDate: string | null;
  note: string | null;
  escolasCom?: number | null;
  progresso: { escolasCom: number; totalEscolas: number } | null;
  guiasPend: number | null;
}

export interface PipelineStage {
  key: string;
  step: string;
  label: string;
  icon: React.ElementType;
  state: "done" | "active" | "todo";
  meta: string;
  onClick?: () => void;
}

const STATUS_META: Record<string, { label: string; textCls: string; dotCls: string }> = {
  ABERTA: { label: "Em lançamento", textCls: "text-amber-700 dark:text-amber-400", dotCls: "bg-amber-500" },
  FECHADA: { label: "Fechada · em distribuição", textCls: "text-sky-700 dark:text-sky-400", dotCls: "bg-sky-500" },
  ENVIADA: { label: "Enviada · pedidos prontos", textCls: "text-emerald-700 dark:text-emerald-400", dotCls: "bg-emerald-600 dark:bg-emerald-400" },
};

export function HeroMissionControl({
  hero,
  countdownText,
  countdownLate,
  pulseSummary,
  valorEstimado,
  totalLinhas,
  steps,
  primaryAction,
  secondaryLabel,
  onPrimary,
  onDetails,
}: {
  hero: HeroWeekInfo;
  countdownText: string | null;
  countdownLate: boolean;
  pulseSummary: PulseSummary;
  valorEstimado: number;
  totalLinhas: number;
  steps: PipelineStage[];
  primaryAction: { label: string; icon: React.ElementType };
  secondaryLabel: string;
  onPrimary: () => void;
  onDetails: () => void;
}) {
  const st = STATUS_META[hero.status] ?? STATUS_META.ABERTA;
  const cyclePct = computeCycleProgress(hero.status, hero.guiasPend);
  const PrimaryIcon = primaryAction.icon;

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="surface-panel rounded-2xl overflow-hidden"
      aria-label="Semana em foco"
    >
      {/* Cabeçalho integrado ao mesmo padrão dos cards da página */}
      <div className="px-5 py-4 flex flex-col lg:flex-row lg:items-center gap-3.5 border-b border-border/80 bg-muted/20">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground/80">
              <span className={cn("w-2 h-2 rounded-full shrink-0", st.dotCls)} />
              Semana em foco
            </span>
            <span aria-hidden="true" className="text-muted-foreground/50">·</span>
            <span className={cn("font-semibold", st.textCls)}>{st.label}</span>
            {countdownText && (
              <>
                <span aria-hidden="true" className="text-muted-foreground/50">·</span>
                <span className={cn(
                  "font-mono tabular-nums",
                  countdownLate ? "text-destructive font-semibold" : "text-muted-foreground",
                )}>
                  {countdownText}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 className="text-xl sm:text-[22px] font-bold tracking-tight leading-tight">
              {hero.label}
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                <Clock className="w-3.5 h-3.5" /> Fecha {fmtBR(dateOnly(hero.closeDue))}
              </span>
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                <Truck className="w-3.5 h-3.5" /> Vans {hero.dispatchFrom ? `${fmtBR(dateOnly(hero.dispatchFrom))} e ${fmtBR(dateOnly(hero.dispatchTo ?? hero.dispatchFrom))}` : "—"}
              </span>
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                Consumo {hero.deliveryDate ? fmtBR(dateOnly(hero.deliveryDate)) : "a definir"}
              </span>
            </div>
          </div>

          {hero.note && (
            <p className="text-xs text-amber-700 dark:text-amber-400 pt-0.5">
              Observação: {hero.note}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onDetails}
            className="h-9 px-3.5 whitespace-nowrap shrink-0"
          >
            {secondaryLabel}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={onPrimary}
            className="h-9 px-4 gap-2 shadow-xs whitespace-nowrap shrink-0"
          >
            <PrimaryIcon className="w-4 h-4" />
            {primaryAction.label}
            <ArrowRight className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Faixa de 3 indicadores da semana com contadores animados */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-border/75 border-b border-border/80">
        <div className="p-4 sm:px-5 space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Escolas lançadas</div>
          <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
            <AnimatedNumber
              value={pulseSummary.lancadas}
              className="text-2xl font-bold tracking-tight text-foreground"
            />
            <span className="text-sm text-muted-foreground">/ {pulseSummary.total}</span>
          </div>
          <div className="text-xs text-muted-foreground tabular-nums">
            {pulseSummary.pctLancadas}% da rede
          </div>
        </div>

        <div className="p-4 sm:px-5 space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Conferência</div>
          <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
            <AnimatedNumber
              value={pulseSummary.conferidas}
              className="text-2xl font-bold tracking-tight text-foreground"
            />
            <span className="text-sm text-muted-foreground">/ {pulseSummary.lancadas}</span>
          </div>
          <div className={cn(
            "text-xs tabular-nums",
            pulseSummary.pendentesConf > 0 ? "text-amber-700 dark:text-amber-400 font-medium" : "text-muted-foreground",
          )}>
            {pulseSummary.pendentesConf > 0
              ? `${pulseSummary.pendentesConf} ${pulseSummary.pendentesConf === 1 ? "pendente" : "pendentes"}`
              : pulseSummary.lancadas > 0 ? "Tudo conferido" : "Sem lançamentos"}
          </div>
        </div>

        <div className="p-4 sm:px-5 space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Estimativa da semana</div>
          <div className="font-mono tabular-nums text-2xl font-bold tracking-tight text-foreground truncate">
            <AnimatedNumber
              value={valorEstimado}
              format={(n) => fmtMoney(Math.round(n * 100) / 100)}
            />
          </div>
          <div className="text-xs text-muted-foreground tabular-nums">
            {totalLinhas.toLocaleString("pt-BR")} {totalLinhas === 1 ? "linha" : "linhas"}
          </div>
        </div>
      </div>

      {/* Trilho interativo das 4 etapas do ciclo semanal */}
      <div className="p-4 sm:px-6 sm:py-5 space-y-3">
        <div className="relative h-1.5 rounded-full bg-muted overflow-hidden">
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: cyclePct / 100 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            style={{ transformOrigin: "left" }}
            className="h-full w-full rounded-full bg-primary"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {steps.map((s) => {
            const clickable = !!s.onClick;
            const Icon = s.icon;
            const content = (
              <div className="flex items-center gap-3 w-full">
                <span className={cn(
                  "w-8 h-8 rounded-lg grid place-items-center shrink-0 transition-colors",
                  s.state === "done" && "bg-emerald-600/12 text-emerald-700 dark:text-emerald-400",
                  s.state === "active" && "bg-primary text-primary-foreground shadow-xs",
                  s.state === "todo" && "bg-muted text-muted-foreground",
                )}>
                  <Icon className="w-4 h-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold leading-tight">
                    <span className="font-mono text-[11px] text-muted-foreground">{s.step}</span>
                    <span className="truncate">{s.label}</span>
                  </div>
                  <div className="text-xs text-muted-foreground truncate mt-0.5 tabular-nums">
                    {s.meta}
                  </div>
                </div>
                <span className="shrink-0">
                  {s.state === "done" && <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                  {s.state === "active" && clickable && <ArrowRight className="w-4 h-4 text-primary" />}
                  {s.state === "todo" && clickable && <ChevronRight className="w-4 h-4 text-muted-foreground/70" />}
                </span>
              </div>
            );

            const cls = cn(
              "rounded-xl border px-3 py-2.5 text-left transition-all duration-150 w-full flex items-center",
              s.state === "done" && "border-emerald-600/20 bg-emerald-600/[0.04]",
              s.state === "active" && "border-primary/40 bg-primary/[0.06] ring-1 ring-primary/15",
              s.state === "todo" && "border-border/75 bg-background/50 opacity-80",
              clickable && "hover:-translate-y-0.5 hover:border-primary/45 hover:bg-accent/40 cursor-pointer",
            );

            return clickable ? (
              <button key={s.key} type="button" onClick={s.onClick} className={cls}>
                {content}
              </button>
            ) : (
              <div key={s.key} className={cls}>
                {content}
              </div>
            );
          })}
        </div>
      </div>
    </motion.section>
  );
}

export function getHeroPrimaryAction(status: string, isGestorUser: boolean, semLanc: boolean): {
  label: string;
  icon: React.ElementType;
  target: "lancamento" | "distribuicao" | "impressos";
} {
  if (status === "FECHADA" && isGestorUser) {
    return { label: "Distribuir semana", icon: Split, target: "distribuicao" };
  }
  if (status === "ENVIADA") {
    return { label: "Guias e pedidos", icon: Printer, target: "impressos" };
  }
  return {
    label: semLanc ? "Iniciar lançamento" : "Abrir lançamento",
    icon: PencilLine,
    target: "lancamento",
  };
}

export { Lock };
