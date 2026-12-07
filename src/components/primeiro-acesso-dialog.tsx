"use client";

import { useState } from "react";
import { signIn, signOut } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { regrasSenha } from "@/lib/senha";
import { cn } from "@/lib/utils";
import {
  Check, Eye, EyeOff, KeyRound, LoaderCircle, LogOut, ShieldCheck,
} from "lucide-react";

type Fase = "form" | "salva" | "bloqueada";

// v0.6.15 — tela de PRIMEIRO ACESSO. Abre sozinha para a conta criada pelo Adm
// só com e-mail: a pessoa entrou sem senha e precisa cadastrar a definitiva
// antes de ver qualquer coisa do sistema.
//
//   · não fecha com Esc nem com clique fora (é a única coisa a fazer aqui);
//     quem entrou por engano usa "Sair";
//   · as regras aparecem enquanto a pessoa digita e a mesma conferência roda
//     no servidor (/api/conta/senha) — contornar a tela não aceita senha ruim;
//   · depois de gravar, entra de novo com a senha nova: a sessão deixa de ser
//     "pendente" e o sistema abre normalmente.
export function PrimeiroAcessoDialog({
  nome,
  email,
  onConcluido,
}: {
  nome: string;
  email: string;
  /** chamado quando a senha foi gravada e o novo login já aconteceu */
  onConcluido: () => Promise<void> | void;
}) {
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [mostrar, setMostrar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [fase, setFase] = useState<Fase>("form");
  const [aviso, setAviso] = useState("");

  const regras = regrasSenha(senha, { email, name: nome });
  const regrasOk = regras.every((r) => r.ok);
  const divergem = confirmacao.length > 0 && confirmacao !== senha;
  const pronto = regrasOk && confirmacao.length > 0 && confirmacao === senha;

  const iniciais = nome.split(" ").map((p) => p[0]).slice(0, 2).join("");
  const FORM_ID = "primeiro-acesso-senha";

  const salvar = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/conta/senha", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: senha }),
      });
      const dados = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 409) {
        // a senha deste acesso já foi cadastrada (outra janela, ou a resposta
        // de uma tentativa anterior se perdeu) ou o convite venceu
        setAviso(dados.error || "A senha deste acesso já foi cadastrada. Entre com o seu e-mail e a sua senha.");
        setFase("bloqueada");
        return;
      }
      if (res.status === 401) {
        // a sessão deixou de valer (expirou, conta desativada ou acesso
        // redefinido pelo Adm enquanto a tela estava aberta)
        setAviso("Sua sessão não é mais válida. Entre novamente: digite só o seu e-mail e deixe a senha em branco.");
        setFase("bloqueada");
        return;
      }
      if (!res.ok) {
        setErr(dados.error || "Não foi possível salvar a senha. Tente novamente.");
        return;
      }
      // senha gravada — entra de novo com ela; a sessão deixa de ser pendente
      const r = await signIn("credentials", { email, password: senha, redirect: false });
      if (r?.ok) {
        await onConcluido();
        return;
      }
      setAviso("Senha cadastrada! Não foi possível entrar automaticamente. Entre com o seu e-mail e a senha que você acabou de criar.");
      setFase("salva");
    } catch {
      setErr("Falha de conexão. Verifique a internet e tente de novo — a senha ainda não foi salva.");
    } finally {
      setBusy(false);
    }
  };

  const irParaEntrada = () => {
    void signOut({ callbackUrl: "/" });
  };

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        className="sm:max-w-[min(26rem,calc(100%-2rem))] max-h-[90vh] flex flex-col p-0 overflow-hidden gap-0 rounded-2xl"
      >
        {/* Cabeçalho no padrão dos diálogos do sistema */}
        <div className="px-6 py-4 border-b border-border shrink-0 bg-gradient-to-br from-emerald-950/[0.05] via-transparent to-transparent dark:from-emerald-500/[0.09]">
          <DialogHeader className="space-y-1 text-left">
            <DialogTitle className="flex items-center gap-2.5 text-base font-bold tracking-tight">
              <span className="w-8 h-8 rounded-lg grid place-items-center shrink-0 bg-primary/12 text-primary">
                {fase === "form" ? <KeyRound className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
              </span>
              {fase === "form"
                ? "Cadastre sua senha"
                : fase === "salva"
                  ? "Senha cadastrada"
                  : "Entre novamente"}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {fase === "form"
                ? "Primeiro acesso: crie a senha que você vai usar para entrar no LRV Alimenta."
                : fase === "salva"
                  ? "A senha foi salva. Falta apenas entrar com ela."
                  : "A senha não foi alterada nesta janela."}
            </DialogDescription>
          </DialogHeader>
        </div>

        {fase === "form" ? (
          <>
            <form
              id={FORM_ID}
              onSubmit={(e) => { e.preventDefault(); if (pronto) void salvar(); }}
              className="flex-1 min-h-0 overflow-y-auto thin-scroll p-6 space-y-5"
            >
              {/* quem está cadastrando a senha */}
              <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-muted/25 px-3.5 py-2.5">
                <div className="w-9 h-9 rounded-full bg-primary/15 text-primary grid place-items-center text-xs font-bold font-mono shrink-0">
                  {iniciais}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">{nome}</div>
                  <div className="text-xs text-muted-foreground truncate">{email}</div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="primeiro-acesso-senha" className="text-xs font-semibold text-foreground/85">
                  Nova senha
                </Label>
                <div className="relative">
                  <Input
                    id="primeiro-acesso-senha"
                    type={mostrar ? "text" : "password"}
                    autoComplete="new-password"
                    autoFocus
                    value={senha}
                    onChange={(e) => setSenha(e.target.value)}
                    placeholder="Crie uma senha"
                    className="h-10 pr-11 bg-background/70"
                  />
                  <button
                    type="button"
                    onClick={() => setMostrar((v) => !v)}
                    aria-label={mostrar ? "Ocultar senha" : "Mostrar senha"}
                    title={mostrar ? "Ocultar senha" : "Mostrar senha"}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/60 transition-colors cursor-pointer"
                  >
                    {mostrar ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="primeiro-acesso-confirmar" className="text-xs font-semibold text-foreground/85">
                  Confirmar senha
                </Label>
                <Input
                  id="primeiro-acesso-confirmar"
                  type={mostrar ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmacao}
                  onChange={(e) => setConfirmacao(e.target.value)}
                  placeholder="Digite a senha de novo"
                  aria-invalid={divergem}
                  className="h-10 bg-background/70"
                />
                {divergem && (
                  <p className="text-xs text-destructive">As duas senhas não são iguais.</p>
                )}
              </div>

              {/* regras conferidas enquanto a pessoa digita */}
              <ul className="space-y-1.5 pt-1" aria-label="Regras da senha">
                {regras.map((r) => (
                  <li key={r.id} className="flex items-start gap-2 text-xs">
                    {r.ok ? (
                      <Check className="w-3.5 h-3.5 mt-px shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="w-3.5 h-3.5 mt-px rounded-full border border-border shrink-0"
                      />
                    )}
                    <span className={cn("leading-relaxed", r.ok ? "text-muted-foreground" : "text-foreground/80")}>
                      {r.rotulo}
                    </span>
                  </li>
                ))}
              </ul>

              {err && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive text-xs leading-relaxed px-3.5 py-2.5 font-medium"
                >
                  {err}
                </div>
              )}
            </form>

            <DialogFooter className="px-6 py-3.5 border-t border-border bg-muted/25 shrink-0">
              <Button
                type="button"
                variant="ghost"
                onClick={irParaEntrada}
                disabled={busy}
                className="sm:mr-auto gap-1.5 text-muted-foreground hover:text-foreground"
              >
                <LogOut className="w-4 h-4" />
                Sair
              </Button>
              <Button type="submit" form={FORM_ID} disabled={!pronto || busy} className="gap-1.5 min-w-40">
                {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
                {busy ? "Salvando…" : "Salvar e entrar"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-6">
              <div
                role="status"
                className={cn(
                  "rounded-xl border px-3.5 py-3 text-sm leading-relaxed",
                  fase === "salva"
                    ? "border-emerald-600/30 bg-emerald-600/[0.08] text-emerald-800 dark:text-emerald-300"
                    : "border-amber-500/35 bg-amber-500/[0.06] text-amber-800 dark:text-amber-300",
                )}
              >
                {aviso}
              </div>
            </div>
            <DialogFooter className="px-6 py-3.5 border-t border-border bg-muted/25 shrink-0">
              <Button type="button" onClick={irParaEntrada} className="gap-1.5">
                <LogOut className="w-4 h-4" />
                Ir para a tela de entrada
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
