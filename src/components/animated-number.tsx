"use client";

import { useEffect, useRef, useState } from "react";
import { animate } from "framer-motion";

interface AnimatedNumberProps {
  value: number;
  format?: (n: number) => string;
  duration?: number;
  className?: string;
}

export function AnimatedNumber({
  value,
  format = (n) => Math.round(n).toLocaleString("pt-BR"),
  duration = 0.55,
  className,
}: AnimatedNumberProps) {
  const prevRef = useRef(0);
  const [display, setDisplay] = useState(() => format(value));

  useEffect(() => {
    const from = prevRef.current;
    prevRef.current = value;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced || Math.abs(value - from) < 0.001) {
      const id = requestAnimationFrame(() => setDisplay(format(value)));
      return () => cancelAnimationFrame(id);
    }

    const controls = animate(from, value, {
      duration,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (latest) => setDisplay(format(latest)),
      onComplete: () => setDisplay(format(value)),
    });

    return () => controls.stop();
  }, [value, duration, format]);

  return <span className={className}>{display}</span>;
}
