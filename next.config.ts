import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: false,
  // v0.17 — a dívida acabou: erros de tipo VOLTA A quebrar o build (a válvula
  // de escape que existia desde a v0.1 escondia regressão de tipo atrás de
  // build verde)
};

export default nextConfig;
