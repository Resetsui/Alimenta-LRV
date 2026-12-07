"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { AnimatePresence, motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandLogo } from "@/components/brand-logo";
import {
  AlertCircle, ArrowRight, Eye, EyeOff, Info, LoaderCircle,
  Lock, Mail, Moon, Sun,
} from "lucide-react";

const CYCLE_STEPS = [
  { num: "01.", title: "Lançamento", desc: "Grade por escola e conferência cega" },
  { num: "02.", title: "Distribuição", desc: "Divisão por fornecedor e saldo licitado" },
  { num: "03.", title: "Impressos", desc: "Pedidos oficiais e guias de rota" },
  { num: "04.", title: "Estoque CD", desc: "Reservas, recebimentos e despacho" },
] as const;

export function LoginView() {
  const router = useRouter();
  const { update: updateSession } = useSession();
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [dark, setDark] = useState(false);

  // Sincroniza o tema salvo no navegador (mesma chave do sistema principal)
  useEffect(() => {
    const isDark = localStorage.getItem("lrv-theme") === "dark";
    document.documentElement.classList.toggle("dark", isDark);
    const id = requestAnimationFrame(() => setDark(isDark));
    return () => cancelAnimationFrame(id);
  }, []);

  const toggleDark = useCallback(() => {
    setDark((prev) => {
      const next = !prev;
      localStorage.setItem("lrv-theme", next ? "dark" : "light");
      document.documentElement.classList.toggle("dark", next);
      return next;
    });
  }, []);

  // Detecta ?sessao=expirada sem chamar setState em efeito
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
      if (r?.error === "SERVICO_INDISPONIVEL") {
        setErr("Falha de conexão com o servidor — tente novamente em instantes.");
      } else if (r?.error) {
        // v0.6.15 — senha em branco só entra para conta que ainda aguarda o
        // primeiro acesso (e com o convite no prazo); fora disso é credencial inválida
        setErr(
          pass === ""
            ? "Este e-mail não está aguardando primeiro acesso, ou o convite expirou. Digite a sua senha — ou peça ao Adm para renovar o convite."
            : "Email ou senha inválidos.",
        );
      } else if (r?.ok) {
        await updateSession();
        router.push("/");
        router.refresh();
      }
    } catch {
      setErr("Falha de conexão com o servidor — tente novamente em instantes.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh grid lg:grid-cols-[1.12fr_0.88fr] bg-background text-foreground">
      {/* ─── Painel institucional (desktop) ──────────────────────────────── */}
      <aside className="hidden lg:flex relative overflow-hidden flex-col justify-between p-11 xl:p-14 bg-[#062316] dark:bg-[#051810] text-emerald-50 border-r border-emerald-950/60">
        {/* Camada atmosférica sutil (esmeralda + brilho dourado da marca) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: [
              "radial-gradient(64% 58% at 14% 12%, rgba(52, 211, 153, 0.20) 0%, transparent 72%)",
              "radial-gradient(50% 48% at 92% 94%, rgba(245, 185, 66, 0.12) 0%, transparent 70%)",
              "linear-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px)",
              "linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px)",
            ].join(", "),
            backgroundSize: "100% 100%, 100% 100%, 40px 40px, 40px 40px",
          }}
        />

        {/* Topo: Marca LRV Alimenta + Brasão da Prefeitura */}
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          className="relative flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3.5">
            <BrandLogo className="w-11 h-11 drop-shadow-md" />
            <div className="leading-tight">
              <div className="font-bold tracking-tight text-lg text-white">LRV Alimenta</div>
              <div className="text-xs text-emerald-200/75">Prefeitura de Lucas do Rio Verde · MT</div>
            </div>
          </div>

          <div
            className="w-10 h-10 rounded-xl bg-white/95 grid place-items-center shrink-0 shadow-sm ring-1 ring-white/20"
            title="Prefeitura Municipal de Lucas do Rio Verde"
          >
            <img
              src="/brasao-lrv.png"
              alt="Brasão de Lucas do Rio Verde"
              className="w-7 h-7 object-contain"
              referrerPolicy="no-referrer"
            />
          </div>
        </motion.div>

        {/* Centro: Título editorial + trilha real do ciclo */}
        <div className="relative space-y-10 max-w-xl">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.36, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <h1 className="text-4xl xl:text-[2.6rem] font-bold tracking-tight leading-[1.12] text-white text-balance">
              Alimentação escolar sob controle, da grade à entrega.
            </h1>
            <p className="text-[15px] leading-relaxed text-emerald-100/75 max-w-lg">
              Lançamento semanal por unidade, conferência cega, divisão por fornecedor e controle do depósito central em um fluxo contínuo.
            </p>
          </motion.div>

          {/* 4 etapas do ciclo semanal — linhas divisórias limpas */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.14, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-2 gap-x-8 gap-y-5 pt-7 border-t border-white/12"
          >
            {CYCLE_STEPS.map((step) => (
              <div key={step.num} className="space-y-1">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                    {step.num}
                  </span>
                  <span className="text-sm font-semibold text-white tracking-tight">
                    {step.title}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-emerald-100/65 pl-7">
                  {step.desc}
                </p>
              </div>
            ))}
          </motion.div>
        </div>

        {/* Rodapé institucional discreto */}
        <div className="relative flex items-center justify-between text-xs text-emerald-200/60 pt-4 border-t border-white/10">
          <span>Secretaria Municipal de Educação</span>
          <span>Coordenação de Alimentação Escolar</span>
        </div>
      </aside>

      {/* ─── Área do formulário ──────────────────────────────────────────── */}
      <main className="relative flex flex-col justify-between p-6 sm:p-10">
        {/* Topo direito: troca de tema */}
        <div className="flex items-center justify-between lg:justify-end">
          <div className="lg:hidden flex items-center gap-2.5">
            <BrandLogo className="w-9 h-9 drop-shadow-xs" />
            <div className="leading-tight">
              <div className="font-bold tracking-tight text-base">LRV Alimenta</div>
              <div className="text-[11px] text-muted-foreground">Lucas do Rio Verde · MT</div>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleDark}
            aria-label={dark ? "Ativar tema claro" : "Ativar tema escuro"}
            title={dark ? "Tema claro" : "Tema escuro"}
            className="w-9 h-9 grid place-items-center rounded-xl border border-border/80 bg-card/80 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors shrink-0"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={dark ? "sun" : "moon"}
                initial={{ opacity: 0, rotate: -45, scale: 0.7 }}
                animate={{ opacity: 1, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, rotate: 45, scale: 0.7 }}
                transition={{ duration: 0.16 }}
                className="grid place-items-center"
              >
                {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              </motion.span>
            </AnimatePresence>
          </button>
        </div>

        {/* Cartão central de autenticação */}
        <div className="flex-1 grid place-items-center py-8">
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-[400px] surface-panel rounded-2xl p-7 sm:p-9 space-y-6"
          >
            <div className="space-y-1.5">
              <h2 className="text-2xl font-bold tracking-tight">Entrar</h2>
              <p className="text-sm text-muted-foreground">
                Use seu email e senha institucionais para acessar.
              </p>
            </div>

            <AnimatePresence initial={false}>
              {sessaoExpirou && (
                <motion.div
                  key="expired"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  role="status"
                  className="flex items-start gap-2.5 rounded-xl bg-sky-500/10 border border-sky-500/25 text-sky-800 dark:text-sky-300 text-xs leading-relaxed px-3.5 py-2.5"
                >
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Sua sessão terminou. Entre novamente para continuar.</span>
                </motion.div>
              )}

              {err && (
                <motion.div
                  key="error"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive text-xs leading-relaxed px-3.5 py-2.5 font-medium"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{err}</span>
                </motion.div>
              )}
            </AnimatePresence>

            <form onSubmit={submit} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-xs font-semibold text-foreground/85">
                  Email
                </Label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    id="email"
                    type="email"
                    required
                    autoComplete="username"
                    autoCapitalize="none"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="voce@lrv.mt.gov.br"
                    className="h-11 pl-10 bg-background/70"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="pass" className="text-xs font-semibold text-foreground/85">
                  Senha
                </Label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    id="pass"
                    type={showPass ? "text" : "password"}
                    autoComplete="current-password"
                    value={pass}
                    onChange={(e) => setPass(e.target.value)}
                    placeholder="••••••••"
                    className="h-11 pl-10 pr-11 bg-background/70"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/60 transition-colors"
                    aria-label={showPass ? "Ocultar senha" : "Mostrar senha"}
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {/* v0.6.15 — conta criada pelo Adm só com e-mail: o primeiro
                    login é sem senha e cadastra a senha definitiva em seguida */}
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Primeiro acesso? Digite só o seu email e deixe a senha em branco — você vai cadastrar a sua senha na tela seguinte.
                </p>
              </div>

              <Button
                type="submit"
                disabled={loading}
                className="w-full h-11 text-sm font-semibold rounded-xl gap-2 transition-transform active:scale-[0.99]"
              >
                {loading ? (
                  <>
                    <LoaderCircle className="w-4 h-4 animate-spin" />
                    Entrando…
                  </>
                ) : (
                  <>
                    Entrar
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </Button>
            </form>
          </motion.div>
        </div>

        {/* Rodapé discreto no mobile */}
        <div className="lg:hidden text-center text-[11px] text-muted-foreground">
          Prefeitura de Lucas do Rio Verde · Alimentação Escolar
        </div>
        <div className="hidden lg:block h-5" aria-hidden="true" />
      </main>
    </div>
  );
}
