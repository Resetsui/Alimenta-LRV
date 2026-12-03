"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";

interface BrandLogoProps {
  className?: string;
  title?: string;
}

/**
 * Marca exclusiva do LRV Alimenta (Prefeitura de Lucas do Rio Verde · MT):
 * tigela da alimentação escolar atravessada pela curva do Rio Verde,
 * encimada por duas folhas em "V" (Verde) que abraçam o grão dourado.
 */
export function BrandLogo({ className, title }: BrandLogoProps) {
  const uid = useId().replace(/:/g, "");
  const bgId = `lrv-bg-${uid}`;
  const glowId = `lrv-glow-${uid}`;
  const goldId = `lrv-gold-${uid}`;
  const leafId = `lrv-leaf-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0 select-none", className)}
      role="img"
      aria-label={title ?? "LRV Alimenta"}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={bgId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0A5430" />
          <stop offset="52%" stopColor="#107342" />
          <stop offset="100%" stopColor="#199457" />
        </linearGradient>
        <radialGradient id={glowId} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(20 14) rotate(52) scale(36)">
          <stop offset="0%" stopColor="#6EE7B7" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#6EE7B7" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={goldId} x1="28" y1="12" x2="36" y2="23" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="55%" stopColor="#F5B942" />
          <stop offset="100%" stopColor="#D98A14" />
        </linearGradient>
        <linearGradient id={leafId} x1="16" y1="21" x2="31" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#D1FAE5" />
          <stop offset="100%" stopColor="#6EE7B7" />
        </linearGradient>
      </defs>

      {/* Base escultural em esmeralda */}
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${bgId})`} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${glowId})`} />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="15.25" stroke="#FFFFFF" strokeOpacity="0.16" strokeWidth="1.5" />

      {/* Sol / grão dourado da colheita */}
      <circle cx="32" cy="17.2" r="4.6" fill={`url(#${goldId})`} />

      {/* Folha esquerda (broto em verde-menta, formando o braço esquerdo do V) */}
      <path
        d="M30.5 34.4C22.2 34.4 16.8 29.3 15.8 21.8C23.5 21.4 29.2 26.2 30.5 34.4Z"
        fill={`url(#${leafId})`}
      />

      {/* Folha direita (branco luminoso, braço direito ascendente) */}
      <path
        d="M33.2 34.4C34.5 25.4 40.8 19.6 49.2 19.2C48.1 28.1 42.3 34.4 33.2 34.4Z"
        fill="#FFFFFF"
      />

      {/* Tigela da alimentação escolar */}
      <path
        d="M14.5 38.2H49.5C48.6 47.4 41.3 53.6 32 53.6C22.7 53.6 15.4 47.4 14.5 38.2Z"
        fill="#FFFFFF"
      />

      {/* Curva fluida do Rio Verde atravessando a tigela */}
      <path
        d="M17.2 44.3C21.8 41.2 26.4 41.5 31.6 44.2C36.8 46.9 41.8 46.7 46.7 43.3"
        stroke={`url(#${bgId})`}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
