"use client";

import { useEffect, useId, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

interface IllustrationProps {
  className?: string;
}

/**
 * Ilustração vetorial animada de uma nutricionista escolar de jaleco branco
 * (com túnica verde esmeralda e emblema LRV no bolso) segurando uma prancheta
 * com planilha e conferindo linha por linha com caneta na mão.
 */
export function NutritionistIllustration({ className }: IllustrationProps) {
  const uid = useId().replace(/:/g, "");
  const reduceMotion = useReducedMotion();

  // Ciclo contínuo de 4.0s — caneta percorre as 3 linhas da planilha marcando os checks
  const cycle = 4.0;

  return (
    <svg
      viewBox="0 0 230 220"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Nutricionista conferindo planilha na prancheta"
      className={cn("w-44 h-44 select-none", className)}
    >
      <defs>
        {/* Halo suave institucional */}
        <radialGradient id={`${uid}-halo`} cx="50%" cy="48%" r="50%">
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.16" />
          <stop offset="68%" stopColor="#0F6B3E" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#0F6B3E" stopOpacity="0" />
        </radialGradient>

        {/* Jaleco branco com sombreamento editorial */}
        <linearGradient id={`${uid}-coat`} x1="48" y1="98" x2="144" y2="188" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="72%" stopColor="#F4F8F5" />
          <stop offset="100%" stopColor="#E1EBE4" />
        </linearGradient>

        {/* Túnica interna esmeralda LRV */}
        <linearGradient id={`${uid}-tunic`} x1="80" y1="100" x2="104" y2="178" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#15844C" />
          <stop offset="100%" stopColor="#0A522E" />
        </linearGradient>

        {/* Prancheta madeira/âmbar quente */}
        <linearGradient id={`${uid}-board`} x1="0" y1="8" x2="68" y2="90" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C98A4B" />
          <stop offset="100%" stopColor="#9A5F2A" />
        </linearGradient>

        {/* Caneta esmeralda com clipe dourado */}
        <linearGradient id={`${uid}-pen`} x1="0" y1="0" x2="34" y2="8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0D663B" />
          <stop offset="100%" stopColor="#1FA362" />
        </linearGradient>

        {/* Sombra macia da prancheta */}
        <filter id={`${uid}-shadow`} x="-15%" y="-15%" width="135%" height="135%">
          <feDropShadow dx="0" dy="5" stdDeviation="5" floodColor="#062316" floodOpacity="0.14" />
        </filter>
      </defs>

      {/* Halo de fundo sutil */}
      <circle cx="114" cy="110" r="88" fill={`url(#${uid}-halo)`} />

      {/* Sombra de apoio no chão */}
      <motion.ellipse
        cx="106"
        cy="196"
        rx="62"
        ry="8.5"
        fill="currentColor"
        className="text-emerald-950/10 dark:text-black/40"
        animate={
          reduceMotion
            ? undefined
            : { scaleX: [1, 0.94, 1], opacity: [0.85, 0.65, 0.85] }
        }
        transition={{ duration: 2.8, repeat: Infinity, ease: "easeInOut" }}
        style={{ transformOrigin: "106px 196px" }}
      />

      {/* ─── Grupo principal do personagem (respiração suave) ──────────── */}
      <motion.g
        animate={reduceMotion ? undefined : { y: [0, -2.2, 0] }}
        transition={{ duration: 2.8, repeat: Infinity, ease: "easeInOut" }}
      >
        {/* Coque de cabelo (trás da cabeça) */}
        <circle cx="64" cy="44" r="14" fill="#3B251A" />
        <path
          d="M56 41C60 35 68 35 72 40"
          stroke="#593B2B"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
        {/* Prendedor esmeralda no coque */}
        <path
          d="M70 39C74 42 76 48 74 53"
          stroke="#15804A"
          strokeWidth="3.5"
          strokeLinecap="round"
        />

        {/* ─── Tronco + Jaleco Branco ──────────────────────────────────── */}
        <path
          d="M44 184C44 136 54 108 74 103H106C125 108 134 134 135 184C135 188 131.5 191 127 191H52C47.5 191 44 188 44 184Z"
          fill={`url(#${uid}-coat)`}
          stroke="#CBD8D0"
          strokeWidth="1.6"
        />

        {/* Túnica interna verde esmeralda em V */}
        <path
          d="M76 103H104L95 144C93.5 149 87.5 149 86 144L76 103Z"
          fill={`url(#${uid}-tunic)`}
        />

        {/* Linha central dos botões do jaleco */}
        <line x1="90.5" y1="146" x2="90.5" y2="190" stroke="#D1DDD5" strokeWidth="1.5" />
        <circle cx="90.5" cy="158" r="2.1" fill="#A7BDB0" />
        <circle cx="90.5" cy="172" r="2.1" fill="#A7BDB0" />

        {/* Lapelas dobradas do jaleco */}
        <path
          d="M76 103L65 114L74 124L69 132L87 147L76 103Z"
          fill="#FFFFFF"
          stroke="#CAD8CF"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path
          d="M104 103L115 114L106 124L111 132L94 147L104 103Z"
          fill="#FFFFFF"
          stroke="#CAD8CF"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />

        {/* Bolso no peito + emblema miniatura LRV Alimenta */}
        <rect
          x="55"
          y="138"
          width="21"
          height="19"
          rx="4"
          fill="#F9FBF9"
          stroke="#C7D6CD"
          strokeWidth="1.2"
        />
        <line x1="55" y1="143" x2="76" y2="143" stroke="#D6E2DA" strokeWidth="1.2" />
        <circle cx="65.5" cy="147.2" r="1.7" fill="#EAB308" />
        <path
          d="M60.5 151.5H70.5C70 154.2 68 155.5 65.5 155.5C63 155.5 61 154.2 60.5 151.5Z"
          fill="#107342"
        />

        {/* Crachá institucional pendurado */}
        <path d="M82 110L97 146" stroke="#0F6B3E" strokeWidth="1.7" strokeLinecap="round" opacity="0.65" />
        <g transform="translate(94 145) rotate(-5)">
          <rect x="0" y="0" width="15" height="19" rx="2.5" fill="#FFFFFF" stroke="#B9CBC0" strokeWidth="1.1" />
          <rect x="0" y="0" width="15" height="4.5" rx="1.5" fill="#107342" />
          <circle cx="7.5" cy="9.5" r="2.2" fill="#D1E4D8" />
          <line x1="3.5" y1="14.5" x2="11.5" y2="14.5" stroke="#9BB4A5" strokeWidth="1.2" strokeLinecap="round" />
        </g>

        {/* Pescoço */}
        <rect x="83" y="90" width="14" height="16" rx="6" fill="#F1C39F" />
        <path d="M83 96C87 100 93 100 97 96" fill="#E2AE88" opacity="0.55" />

        {/* ─── Cabeça (inclina suavemente olhando a planilha) ──────────── */}
        <motion.g
          animate={
            reduceMotion
              ? undefined
              : { rotate: [0, 3.5, 4.6, 2.4, 0] }
          }
          transition={{
            duration: cycle,
            times: [0, 0.22, 0.56, 0.84, 1],
            repeat: Infinity,
            ease: "easeInOut",
          }}
          style={{ transformOrigin: "90px 94px" }}
        >
          {/* Orelha esquerda */}
          <circle cx="63" cy="69" r="5.5" fill="#F1C39F" />
          <circle cx="63" cy="69" r="2.2" fill="#DDA680" opacity="0.6" />

          {/* Rosto */}
          <rect x="65" y="40" width="50" height="54" rx="24" fill="#F7CEAE" />

          {/* Cabelo frontal / franja macia */}
          <path
            d="M64 64C63 46 74 34 91 34C108 34 118 45 117 60C111 52 102 49 93 49C82 49 73 55 64 64Z"
            fill="#3B251A"
          />
          <path
            d="M76 41C84 37 96 37 104 42"
            stroke="#5D3E2E"
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.7"
          />

          {/* Bochechas rosadas suaves */}
          <ellipse cx="76.5" cy="76.5" rx="4.2" ry="2.4" fill="#F29B8E" opacity="0.35" />
          <ellipse cx="106.5" cy="76.5" rx="4.2" ry="2.4" fill="#F29B8E" opacity="0.35" />

          {/* Sobrancelhas expressivas */}
          <path d="M76.5 58.5C79 56.8 82.5 56.8 85 58.2" stroke="#3B251A" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M97.5 58.2C100 56.8 103.5 56.8 106 58.5" stroke="#3B251A" strokeWidth="1.9" strokeLinecap="round" />

          {/* Olhos (acompanham a conferência e piscam naturalmente) */}
          <motion.g
            animate={
              reduceMotion
                ? undefined
                : {
                    x: [1.6, 2.3, 2.5, 1.9, 1.6],
                    y: [0.6, 1.5, 2.2, 1.1, 0.6],
                    scaleY: [1, 1, 0.12, 1, 1],
                  }
            }
            transition={{
              duration: cycle,
              times: [0, 0.35, 0.4, 0.44, 1],
              repeat: Infinity,
              ease: "easeInOut",
            }}
            style={{ transformOrigin: "91px 67px" }}
          >
            <circle cx="81" cy="67" r="2.7" fill="#231812" />
            <circle cx="81.9" cy="66" r="0.9" fill="#FFFFFF" />
            <circle cx="101" cy="67" r="2.7" fill="#231812" />
            <circle cx="101.9" cy="66" r="0.9" fill="#FFFFFF" />
          </motion.g>

          {/* Óculos redondos modernos */}
          <g stroke="#1E3A2C" strokeWidth="1.8" fill="#FFFFFF" fillOpacity="0.16">
            <circle cx="81" cy="67.5" r="8.2" />
            <circle cx="101.5" cy="67.5" r="8.2" />
            <path d="M89.2 67.2H93.3" fill="none" />
            <path d="M66 66L72.8 67" fill="none" strokeLinecap="round" />
          </g>

          {/* Sorriso simpático e concentrado */}
          <path
            d="M85.5 80.5C88.2 83.2 94.2 83.2 97 80.5"
            stroke="#9E573F"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </motion.g>

        {/* ─── Braço esquerdo sustentando a prancheta por baixo ────────── */}
        <path
          d="M51 118C39 134 40 155 56 165C68 172 90 172 110 166"
          stroke={`url(#${uid}-coat)`}
          strokeWidth="17"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M51 118C39 134 40 155 56 165C68 172 90 172 110 166"
          stroke="#CAD8CF"
          strokeWidth="1.5"
          strokeLinecap="round"
          fill="none"
          opacity="0.7"
        />

        {/* ─── Manga direita (por trás da prancheta, saindo à direita) ──── */}
        <path
          d="M123 116C146 122 178 134 186 154"
          stroke={`url(#${uid}-coat)`}
          strokeWidth="16"
          strokeLinecap="round"
        />
        <path
          d="M123 116C146 122 178 134 186 154"
          stroke="#CAD8CF"
          strokeWidth="1.4"
          strokeLinecap="round"
          fill="none"
          opacity="0.65"
        />

        {/* ─── Prancheta + Planilha Animada (100% desobstruída!) ──────── */}
        <g filter={`url(#${uid}-shadow)`} transform="translate(110 96) rotate(3)">
          {/* Base de madeira da prancheta */}
          <rect
            x="0"
            y="8"
            width="68"
            height="84"
            rx="8"
            fill={`url(#${uid}-board)`}
            stroke="#875121"
            strokeWidth="1.3"
          />
          {/* Folha de papel da planilha */}
          <rect
            x="5.5"
            y="14"
            width="57"
            height="72"
            rx="3.5"
            fill="#FFFFFF"
            stroke="#E2E9E4"
            strokeWidth="1"
          />
          {/* Prendedor metálico superior */}
          <rect x="20" y="2" width="28" height="12" rx="4" fill="#475569" />
          <rect x="25" y="5" width="18" height="4.5" rx="2" fill="#94A3B8" />
          <circle cx="34" cy="2.5" r="2.8" fill="#64748B" />

          {/* Cabeçalho da planilha (verde esmeralda LRV) */}
          <rect x="9.5" y="20" width="49" height="8" rx="2" fill="#0F6B3E" />

          {/* Destaque suave na linha em conferência */}
          {!reduceMotion && (
            <motion.rect
              x="9.5"
              y="29.5"
              width="49"
              height="12"
              rx="2"
              fill="#10B981"
              animate={{
                y: [29.5, 29.5, 42.5, 42.5, 55.5, 55.5, 29.5],
                opacity: [0.12, 0.14, 0.12, 0.14, 0.12, 0.14, 0],
              }}
              transition={{
                duration: cycle,
                times: [0.02, 0.22, 0.30, 0.50, 0.58, 0.80, 0.94],
                repeat: Infinity,
                ease: "easeInOut",
              }}
            />
          )}

          {/* Grade tabular */}
          <line x1="26" y1="20" x2="26" y2="81" stroke="#E5EEE8" strokeWidth="1" />
          <line x1="45" y1="20" x2="45" y2="81" stroke="#E5EEE8" strokeWidth="1" />
          <line x1="9.5" y1="42" x2="58.5" y2="42" stroke="#E8F0EB" strokeWidth="1" />
          <line x1="9.5" y1="55" x2="58.5" y2="55" stroke="#E8F0EB" strokeWidth="1" />
          <line x1="9.5" y1="68" x2="58.5" y2="68" stroke="#E8F0EB" strokeWidth="1" />

          {/* Linha 1 da planilha + check animado */}
          <rect x="11.5" y="34" width="11.5" height="3.2" rx="1.5" fill="#94A3B8" />
          <rect x="29" y="34" width="13" height="3.2" rx="1.5" fill="#CBD5E1" />
          <motion.path
            d="M48.5 35.8L50.8 38L55.2 33.2"
            stroke="#10B981"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduceMotion ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0 }}
            animate={
              reduceMotion
                ? { pathLength: 1, opacity: 1 }
                : { pathLength: [0, 1, 1, 1, 0], opacity: [0, 1, 1, 1, 0] }
            }
            transition={{
              duration: cycle,
              times: [0.06, 0.18, 0.85, 0.93, 0.99],
              repeat: Infinity,
              ease: "easeOut",
            }}
          />

          {/* Linha 2 da planilha + check animado */}
          <rect x="11.5" y="47" width="10.5" height="3.2" rx="1.5" fill="#94A3B8" />
          <rect x="29" y="47" width="11.5" height="3.2" rx="1.5" fill="#CBD5E1" />
          <motion.path
            d="M48.5 48.8L50.8 51L55.2 46.2"
            stroke="#10B981"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduceMotion ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0 }}
            animate={
              reduceMotion
                ? { pathLength: 1, opacity: 1 }
                : { pathLength: [0, 0, 1, 1, 0], opacity: [0, 0, 1, 1, 0] }
            }
            transition={{
              duration: cycle,
              times: [0, 0.34, 0.46, 0.93, 0.99],
              repeat: Infinity,
              ease: "easeOut",
            }}
          />

          {/* Linha 3 da planilha + check animado */}
          <rect x="11.5" y="60" width="12.5" height="3.2" rx="1.5" fill="#94A3B8" />
          <rect x="29" y="60" width="12.5" height="3.2" rx="1.5" fill="#CBD5E1" />
          <motion.path
            d="M48.5 61.8L50.8 64L55.2 59.2"
            stroke="#10B981"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduceMotion ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0 }}
            animate={
              reduceMotion
                ? { pathLength: 1, opacity: 1 }
                : { pathLength: [0, 0, 1, 1, 0], opacity: [0, 0, 1, 1, 0] }
            }
            transition={{
              duration: cycle,
              times: [0, 0.62, 0.74, 0.93, 0.99],
              repeat: Infinity,
              ease: "easeOut",
            }}
          />

          {/* Linha de total (destaque sutil) */}
          <rect x="11.5" y="73" width="27" height="3.5" rx="1.7" fill="#0F6B3E" opacity="0.22" />
          <rect x="47.5" y="73" width="9" height="3.5" rx="1.7" fill="#0F6B3E" opacity="0.5" />
        </g>

        {/* Mão esquerda segurando firmemente a borda esquerda da prancheta */}
        <rect x="103" y="155" width="13" height="9.5" rx="4.75" fill="#F7CEAE" stroke="#DFB18D" strokeWidth="1" />

        {/* ─── Mão direita + Caneta vindo da direita tocando os checks ─── */}
        <motion.g
          animate={
            reduceMotion
              ? undefined
              : {
                  x: [0, -2.5, 1.5, -2.5, 1.5, -2.5, 1, 0],
                  y: [0, 1.5, 13, 14.5, 26, 27.5, 8, 0],
                  rotate: [0, -6, 1, -6, 1, -6, 0, 0],
                }
          }
          transition={{
            duration: cycle,
            times: [0.04, 0.16, 0.32, 0.44, 0.6, 0.72, 0.88, 1],
            repeat: Infinity,
            ease: "easeInOut",
          }}
          style={{ transformOrigin: "184px 142px" }}
        >
          {/* Caneta esmeralda + clipe dourado com a ponta encostando na coluna de ✓ */}
          <g transform="translate(169 131) rotate(-32)">
            {/* Ponta cônica apontando para baixo-esquerda (x = -7.5) */}
            <path d="M0 -2.6L-7.5 0L0 2.6Z" fill="#E2E8F0" />
            <circle cx="-7.5" cy="0" r="1.2" fill="#0F6B3E" />
            {/* Corpo da caneta */}
            <rect x="0" y="-3.2" width="34" height="6.4" rx="3.2" fill={`url(#${uid}-pen)`} />
            {/* Clipe dourado (harmonia com o sol da marca LRV) */}
            <rect x="20" y="-4.6" width="10" height="1.9" rx="0.95" fill="#F5B942" />
          </g>

          {/* Mão direita segurando a caneta pelo lado externo da prancheta */}
          <circle cx="182" cy="127" r="7.2" fill="#F7CEAE" stroke="#DFB18D" strokeWidth="1" />
          <path d="M177 125.5C179.5 123.5 183.5 123.5 186 125.5" stroke="#DFB18D" strokeWidth="1.1" strokeLinecap="round" />
        </motion.g>
      </motion.g>
    </svg>
  );
}

interface NutritionistLoaderProps {
  /** Mensagem principal exibida abaixo da ilustração. */
  label?: string;
  /** Subtítulo opcional e discreto. */
  hint?: string;
  /** "inline" preenche a área de conteúdo; "fullscreen" ocupa toda a tela (splash inicial). */
  variant?: "inline" | "fullscreen";
  /** Atraso em ms antes de aparecer (evita piscar em carregamentos muito rápidos). Padrão: 0ms. */
  delayMs?: number;
  className?: string;
}

/**
 * Tela/bloco de carregamento personalizado exibido diretamente na área de conteúdo
 * enquanto os dados chegam — sem popup, sem atrasar a exibição quando a resposta termina.
 */
export function NutritionistLoader({
  label = "Conferindo as informações…",
  hint,
  variant = "inline",
  delayMs = 0,
  className,
}: NutritionistLoaderProps) {
  const [delayedReady, setDelayedReady] = useState(false);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (delayMs <= 0) return;
    const id = setTimeout(() => setDelayedReady(true), delayMs);
    return () => clearTimeout(id);
  }, [delayMs]);

  const ready = delayMs <= 0 || delayedReady;

  if (!ready) {
    return (
      <div
        className={cn(
          variant === "fullscreen" ? "min-h-dvh" : "h-full min-h-[380px]",
          className,
        )}
        aria-hidden="true"
      />
    );
  }

  return (
    <motion.div
      role="status"
      aria-live="polite"
      aria-busy="true"
      initial={reduceMotion ? false : { opacity: 0.01 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.12, ease: "easeOut" }}
      className={cn(
        "flex flex-col items-center justify-center text-center px-6",
        variant === "fullscreen"
          ? "min-h-dvh bg-background"
          : "h-full min-h-[420px] py-12",
        className,
      )}
    >
      <div className="relative flex flex-col items-center">
        <NutritionistIllustration className={variant === "fullscreen" ? "w-52 h-52" : "w-44 h-44"} />

        <div className="mt-2 space-y-1.5 max-w-sm">
          <p className="text-[15px] font-semibold tracking-tight text-foreground text-balance">
            {label}
          </p>
          {hint && (
            <p className="text-xs text-muted-foreground leading-relaxed text-balance">
              {hint}
            </p>
          )}
        </div>

        {/* Barra de progresso indeterminada minimalista */}
        <div className="mt-4 w-44 h-1 rounded-full bg-primary/12 overflow-hidden">
          {reduceMotion ? (
            <div className="h-full w-1/2 mx-auto rounded-full bg-primary/60" />
          ) : (
            <motion.div
              className="h-full w-1/2 rounded-full bg-gradient-to-r from-primary/40 via-primary to-emerald-500"
              animate={{ x: ["-100%", "220%"] }}
              transition={{ duration: 1.45, repeat: Infinity, ease: [0.4, 0, 0.2, 1] }}
            />
          )}
        </div>
      </div>
    </motion.div>
  );
}
