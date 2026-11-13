"use client";

import { SessionProvider } from "next-auth/react";
import { ThemeProvider } from "next-themes";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider refetchOnWindowFocus={false}>
      {/* v0.52 — storageKey alinhado ao "lrv-theme" que o app grava: com a
          chave padrão ("theme") o next-themes aplicava "light" depois do
          script pré-paint, REMOVENDO o dark do usuário no reload, e os
          toasts (useTheme) ficavam sempre claros. */}
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="lrv-theme">
        {children}
      </ThemeProvider>
    </SessionProvider>
  );
}
