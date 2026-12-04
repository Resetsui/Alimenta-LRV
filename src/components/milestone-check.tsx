"use client";

import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

interface MilestoneCheckProps {
  size?: number;
  className?: string;
}

/**
 * Selo de conclusão animado em esmeralda — traça o check suavemente ao concluir
 * marcos importantes do ciclo (100% conferido na conferência cega, semana
 * fechada ou distribuição confirmada), sem exageros visuais.
 */
export function MilestoneCheck({ size = 48, className }: MilestoneCheckProps) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      initial={reduceMotion ? false : { scale: 0.82, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className={cn("shrink-0", className)}
    >
      {/* Halo esmeralda suave */}
      <motion.circle
        cx="24"
        cy="24"
        r="22"
        fill="#10B981"
        fillOpacity="0.14"
        initial={reduceMotion ? false : { scale: 0.7, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
        style={{ transformOrigin: "24px 24px" }}
      />
      {/* Disco principal esmeralda LRV */}
      <circle cx="24" cy="24" r="17" fill="#0F6B3E" />
      <circle cx="24" cy="24" r="16.25" stroke="#34D399" strokeOpacity="0.35" strokeWidth="1.5" />
      {/* Traço animado do check */}
      <motion.path
        d="M16.5 24.4L21.7 29.4L32 18.8"
        stroke="#FFFFFF"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={reduceMotion ? { pathLength: 1 } : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.38, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
      />
    </motion.svg>
  );
}
