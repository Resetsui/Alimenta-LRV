import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { Providers } from "@/components/providers";

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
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
    { media: "(prefers-color-scheme: light)", color: "#0f6b3e" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0f0c" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        {/* Tema aplicado antes do primeiro paint para evitar flash */}
        <script dangerouslySetInnerHTML={{ __html: 'try{if(localStorage.getItem("lrv-theme")==="dark"){document.documentElement.classList.add("dark")}}catch(e){}' }} />
      </head>
      <body
        className={`${jakarta.variable} ${jetbrainsMono.variable} font-sans antialiased bg-background text-foreground selection:bg-primary/20`}
      >
        <Providers>{children}</Providers>
        <Toaster position="bottom-right" richColors closeButton duration={2400} />
      </body>
    </html>
  );
}
