"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";

export type EmptyIllustrationVariant = "clipboard" | "search" | "done";

interface EmptyIllustrationProps {
  variant?: EmptyIllustrationVariant;
  className?: string;
}

/**
 * Mini-ilustrações editoriais no mesmo traço da nutricionista do LRV Alimenta
 * para estados vazios (sem lançamentos, busca sem resultados ou tudo em dia).
 */
export function EmptyIllustration({
  variant = "clipboard",
  className,
}: EmptyIllustrationProps) {
  const uid = useId().replace(/:/g, "");

  return (
    <svg
      viewBox="0 0 96 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn("w-20 h-20 mx-auto select-none", className)}
    >
      <defs>
        <radialGradient id={`${uid}-bg`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#0F6B3E" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-wood`} x1="22" y1="16" x2="72" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C98A4B" />
          <stop offset="100%" stopColor="#9A5F2A" />
        </linearGradient>
      </defs>

      <circle cx="48" cy="48" r="42" fill={`url(#${uid}-bg)`} />

      {variant === "clipboard" && (
        <g>
          {/* Prancheta limpa aguardando lançamentos */}
          <rect x="23" y="18" width="46" height="60" rx="7" fill={`url(#${uid}-wood)`} stroke="#875121" strokeWidth="1.2" />
          <rect x="27.5" y="23" width="37" height="50" rx="3" fill="#FFFFFF" stroke="#E2E9E4" strokeWidth="1" />
          <rect x="36" y="13" width="20" height="9" rx="3.5" fill="#475569" />
          <rect x="40" y="15.5" width="12" height="3.2" rx="1.6" fill="#94A3B8" />
          {/* Cabeçalho da planilha */}
          <rect x="31" y="28" width="30" height="5.5" rx="1.8" fill="#0F6B3E" opacity="0.85" />
          {/* Linhas pontilhadas aguardando preenchimento */}
          <line x1="31" y1="40" x2="61" y2="40" stroke="#D5E2DA" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 4" />
          <line x1="31" y1="49" x2="56" y2="49" stroke="#D5E2DA" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 4" />
          <line x1="31" y1="58" x2="52" y2="58" stroke="#D5E2DA" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 4" />
          {/* Caneta esmeralda apoiada ao lado */}
          <g transform="translate(65 62) rotate(-32)">
            <path d="M0 -2.2L-6 0L0 2.2Z" fill="#E2E8F0" />
            <circle cx="-6" cy="0" r="1" fill="#0F6B3E" />
            <rect x="0" y="-2.7" width="24" height="5.4" rx="2.7" fill="#107342" />
            <rect x="14" y="-3.8" width="7" height="1.5" rx="0.75" fill="#F5B942" />
          </g>
        </g>
      )}

      {variant === "search" && (
        <g>
          {/* Folha de planilha ao fundo */}
          <rect x="20" y="18" width="44" height="54" rx="6" fill="#FFFFFF" stroke="#CAD8CF" strokeWidth="1.4" />
          <rect x="25" y="24" width="34" height="6" rx="2" fill="#0F6B3E" opacity="0.18" />
          <rect x="25" y="35" width="24" height="3.5" rx="1.7" fill="#CBD5E1" />
          <rect x="25" y="43" width="28" height="3.5" rx="1.7" fill="#E2E8F0" />
          <rect x="25" y="51" width="19" height="3.5" rx="1.7" fill="#E2E8F0" />
          <rect x="25" y="59" width="22" height="3.5" rx="1.7" fill="#E2E8F0" />
          {/* Lupa editorial esmeralda */}
          <circle cx="57" cy="54" r="14.5" fill="#FFFFFF" fillOpacity="0.92" stroke="#0F6B3E" strokeWidth="2.8" />
          <circle cx="57" cy="54" r="10" fill="#10B981" fillOpacity="0.10" />
          <path d="M52 50C54 47.8 57.5 47.4 60 48.8" stroke="#10B981" strokeWidth="2" strokeLinecap="round" opacity="0.7" />
          <line x1="67.5" y1="64.5" x2="76.5" y2="73.5" stroke="#0F6B3E" strokeWidth="4.2" strokeLinecap="round" />
        </g>
      )}

      {variant === "done" && (
        <g>
          {/* Prancheta conferida */}
          <rect x="21" y="18" width="44" height="58" rx="7" fill={`url(#${uid}-wood)`} stroke="#875121" strokeWidth="1.2" />
          <rect x="25.5" y="23" width="35" height="48" rx="3" fill="#FFFFFF" stroke="#E2E9E4" strokeWidth="1" />
          <rect x="34" y="13" width="18" height="8.5" rx="3" fill="#475569" />
          <rect x="29" y="28" width="28" height="5" rx="1.6" fill="#0F6B3E" />
          <rect x="29" y="38" width="18" height="3" rx="1.5" fill="#CBD5E1" />
          <rect x="29" y="46" width="16" height="3" rx="1.5" fill="#CBD5E1" />
          <rect x="29" y="54" width="20" height="3" rx="1.5" fill="#CBD5E1" />
          {/* Selo de tudo em dia */}
          <circle cx="63" cy="61" r="14.5" fill="#0F6B3E" stroke="#FFFFFF" strokeWidth="2.5" />
          <path d="M56.8 61.2L61 65.3L69.5 56.8" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
    </svg>
  );
}
