import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: false,
  // D18 (v0.59) — sem X-Powered-By e com os cabeçalhos básicos de segurança em
  // toda resposta. CSP fica para depois (exige teste fino das fontes/scripts).
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
  // v0.17 — a dívida acabou: erros de tipo VOLTA A quebrar o build (a válvula
  // de escape que existia desde a v0.1 escondia regressão de tipo atrás de
  // build verde)
};

export default nextConfig;
