import type { Metadata, Viewport } from "next";
import { Inter, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { Providers } from "@/components/providers";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "LRV Alimenta — Controle de Pedidos",
  description:
    "Sistema de Controle de Pedidos de Insumos da Alimentação Escolar — Prefeitura de Lucas do Rio Verde · MT",
  applicationName: "LRV Alimenta",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#177245" },
    { media: "(prefers-color-scheme: dark)", color: "#111613" },
  ],
  width: "device-width",
  initialScale: 1,
  // v0.54 — maximumScale removido: travar o zoom em 1 é falha de
  // acessibilidade (WCAG 1.4.4 — o usuário com visão baixa precisa poder
  // ampliar a página no celular; iOS/Android ignoram o pinch quando há
  // maximum-scale=1). A UI já suporta texto ampliado (layout flexível).
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        {/* v0.50 — tema aplicado ANTES do primeiro paint: o localStorage só era
            lido no mount (main-app) e quem usa escuro via um flash claro */}
        <script dangerouslySetInnerHTML={{ __html: 'try{if(localStorage.getItem("lrv-theme")==="dark"){document.documentElement.classList.add("dark")}}catch(e){}' }} />
      </head>
      <body
        className={`${inter.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        <Providers>{children}</Providers>
        <Toaster position="bottom-right" richColors closeButton duration={2200} />
      </body>
    </html>
  );
}
