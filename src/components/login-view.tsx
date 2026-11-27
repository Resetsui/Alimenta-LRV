"use client";

// v0.29 — login repaginado: foco no essencial (email, senha, entrar), sem
// contas de demonstração (não existem mais) e sem texto de venda no painel
// lateral. Mostrar/ocultar senha incluído.

import { useState, useSyncExternalStore } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Leaf, LoaderCircle, AlertCircle, Info, Eye, EyeOff } from "lucide-react";

export function LoginView() {
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  // v0.16 — quando a sessão expira (ou a conta é desativada no meio do uso),
  // o app volta para cá com ?sessao=expirada — explica em vez de só “sumir”.
  // v0.44 — lido SEM efeito (o set-state-in-effect do ESLint/React 19): a
  // URL é um estado externo, o useSyncExternalStore lê o snapshot do cliente
  // DEPOIS da hidratação (o servidor vê false — sem mismatch); não há
  // assinatura porque a URL não muda sem navegação.
  const sessaoExpirou = useSyncExternalStore(
    () => () => {},
    () => new URLSearchParams(window.location.search).get("sessao") === "expirada",
    () => false,
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setLoading(true);
    try {
      const r = await signIn("credentials", { email, password: pass, redirect: false });
      // v0.44 — o marcador vem do authorize (auth.ts): banco fora não é
      // "senha errada". Qualquer outro erro de credencial segue o aviso usual.
      if (r?.error === "SERVICO_INDISPONIVEL") {
        setErr("Falha de conexão com o servidor — tente novamente em instantes");
      } else if (r?.error) {
        setErr("Email ou senha inválidos");
      }
    } catch {
      // v0.44 — signIn que REJEITA (rede fora do navegador): mensagem
      // honesta, não botão mudo
      setErr("Falha de conexão com o servidor — tente novamente em instantes");
    } finally {
      // v0.43 — o finally sempre solta o loading: se o signIn REJEITA (rede
      // fora, servidor fora do ar), o botão ficava "Entrando…" para sempre
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2">
      {/* painel institucional — v0.39: brasão real da prefeitura no lugar do
          Leaf genérico; institucional de verdade na primeira impressão */}
      <div className="hidden lg:flex relative overflow-hidden flex-col justify-between p-10 bg-primary text-primary-foreground">
        <div className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-white/10 blur-2xl" />
        <div className="absolute -bottom-32 -left-20 w-80 h-80 rounded-full bg-black/10 blur-2xl" />
        <div className="absolute inset-0 opacity-[0.05]" style={{ backgroundImage: "radial-gradient(circle at 1px 1px, white 1px, transparent 0)", backgroundSize: "22px 22px" }} />
        <div className="relative flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-white/95 grid place-items-center shrink-0 shadow-md">
            <img src="/brasao-lrv.png" alt="Brasão de Lucas do Rio Verde" className="w-8 h-8 object-contain" />
          </div>
          <div>
            <div className="font-bold tracking-tight text-lg leading-tight">LRV Alimenta</div>
            <div className="text-xs opacity-80">Prefeitura de Lucas do Rio Verde · MT</div>
          </div>
        </div>
        <div className="relative">
          <h1 className="text-3xl font-bold leading-tight">
            O controle de pedidos<br />da alimentação escolar
          </h1>
          <p className="mt-3 opacity-80">
            Da digitação da semana até a entrega na escola — um fluxo só.
          </p>
        </div>
        <div className="relative text-xs opacity-70">Alimentação Escolar — Coordenação</div>
      </div>

      {/* formulário */}
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-2xl border bg-card shadow-sm p-8 space-y-6">
          <div className="lg:hidden flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary grid place-items-center text-primary-foreground">
              <Leaf className="w-5 h-5" />
            </div>
            <div className="font-bold text-lg leading-tight">
              LRV Alimenta
              <div className="text-xs text-muted-foreground font-normal">Lucas do Rio Verde · MT</div>
            </div>
          </div>

          <h2 className="text-xl font-semibold tracking-tight">Entrar</h2>

          {sessaoExpirou && (
            <div className="flex items-start gap-2 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 text-sky-800 dark:text-sky-300 text-sm px-3 py-2">
              <Info className="w-4 h-4 shrink-0" /> Sua sessão terminou. Entre novamente.
            </div>
          )}
          {err && (
            <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 shrink-0" /> {err}
            </div>
          )}

          <form onSubmit={submit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email" type="email" required autoComplete="username"
                // D11 (v0.59): teclado de celular não capitaliza o e-mail
                autoCapitalize="none"
                value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@lrv.mt.gov.br" className="h-11"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pass">Senha</Label>
              <div className="relative">
                <Input
                  id="pass" type={showPass ? "text" : "password"} required autoComplete="current-password"
                  value={pass} onChange={(e) => setPass(e.target.value)}
                  placeholder="••••••••" className="h-11 pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 grid place-items-center rounded-md text-muted-foreground hover:text-foreground transition-colors"
                  tabIndex={-1}
                  aria-label={showPass ? "Ocultar senha" : "Mostrar senha"}
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <Button type="submit" disabled={loading} className="w-full h-11 text-base font-semibold">
              {loading ? <LoaderCircle className="w-5 h-5 animate-spin" /> : "Entrar"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
