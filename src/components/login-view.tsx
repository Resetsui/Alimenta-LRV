"use client";

import { useState, useEffect } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Leaf, LoaderCircle, AlertCircle, Info } from "lucide-react";

export function LoginView() {
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);

  // v0.16 — quando a sessão expira (ou a conta é desativada no meio do uso),
  // o app volta para cá com ?sessao=expirada — explica em vez de só “sumir”
  useEffect(() => {
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("sessao") === "expirada") {
      setInfo("Sua sessão terminou (ou a conta foi desativada). Entre novamente.");
    }
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setLoading(true);
    const r = await signIn("credentials", { email, password: pass, redirect: false });
    setLoading(false);
    if (r?.error) setErr("Email ou senha inválidos");
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2">
      <div className="hidden lg:flex flex-col justify-between p-10 bg-primary text-primary-foreground">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white/10 grid place-items-center">
            <Leaf className="w-5 h-5" />
          </div>
          <div>
            <div className="font-bold tracking-tight text-lg leading-tight">LRV Alimenta</div>
            <div className="text-xs opacity-80">Prefeitura de Lucas do Rio Verde · MT</div>
          </div>
        </div>
        <div>
          <h1 className="text-3xl font-bold leading-tight">
            O controle de pedidos<br />da alimentação escolar
          </h1>
          <p className="mt-3 opacity-90 max-w-md leading-relaxed">
            Uma digitação só. A semana como centro de tudo: lançamento fluido,
            distribuição com rodízio entre fornecedores, guias prontas para imprimir
            e estoque que nunca mente.
          </p>
        </div>
        <div className="text-xs opacity-70">Alimentação Escolar — Coordenação</div>
      </div>

      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-5">
          <div className="lg:hidden flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-primary grid place-items-center text-primary-foreground">
              <Leaf className="w-5 h-5" />
            </div>
            <div className="font-bold text-lg leading-tight">
              LRV Alimenta
              <div className="text-xs text-muted-foreground font-normal">Lucas do Rio Verde · MT</div>
            </div>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-xl font-semibold tracking-tight">Entrar</h2>
            <p className="text-sm text-muted-foreground">Use as credenciais criadas pelo administrador.</p>
          </div>

          {info && (
            <div className="flex items-start gap-2 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 text-sky-800 dark:text-sky-300 text-sm px-3 py-2">
              <Info className="w-4 h-4 shrink-0" /> {info}
            </div>
          )}
          {err && (
            <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 shrink-0" /> {err}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email" type="email" required autoComplete="username"
              value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@lrv.mt.gov.br" className="h-11"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pass">Senha</Label>
            <Input
              id="pass" type="password" required autoComplete="current-password"
              value={pass} onChange={(e) => setPass(e.target.value)}
              placeholder="••••••••" className="h-11"
            />
          </div>

          <Button type="submit" disabled={loading} className="w-full h-11 text-base font-semibold">
            {loading ? <LoaderCircle className="w-5 h-5 animate-spin" /> : "Entrar"}
          </Button>

          <details className="text-xs text-muted-foreground border rounded-lg px-3 py-2.5">
            <summary className="cursor-pointer select-none font-medium">
              Contas de demonstração (seed v0.1)
            </summary>
            <ul className="mt-2 space-y-1 leading-relaxed">
              <li><span className="font-mono">admin@lrv.mt.gov.br</span> · <span className="font-mono">Admin@2026</span> (adm)</li>
              <li><span className="font-mono">nutri1@lrv.mt.gov.br</span> · <span className="font-mono">Nutri@2026</span> (nutrição)</li>
              <li><span className="font-mono">cd@lrv.mt.gov.br</span> · <span className="font-mono">Cd@2026</span> (estoquista)</li>
            </ul>
          </details>
        </form>
      </div>
    </div>
  );
}
