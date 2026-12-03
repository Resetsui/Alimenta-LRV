import { cn } from "@/lib/utils";

// ─── v0.39 — cabeçalho padrão de página ──────────────────────────────────────
// Mesma anatomia em TODAS as views: ícone da seção num tile suave (o mesmo
// ícone da sidebar — reforça onde você está), título + descrição à esquerda,
// ações à direita. Substitui os h1 soltos que cada view desenhava do seu
// jeito; a página inteira ganha cara de "mesmo produto".
export function PageHeader({ icon: Icon, title, desc, children, className }: {
  icon: React.ElementType;
  title: string;
  desc?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-3.5", className)}>
      <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary grid place-items-center border border-primary/15 shrink-0 shadow-xs">
        <Icon className="w-5 h-5" />
      </div>
      <div className="flex-1 min-w-[220px]">
        <h1 className="text-2xl font-bold tracking-tight leading-tight text-balance">{title}</h1>
        {desc && <p className="text-sm text-muted-foreground mt-0.5 leading-snug">{desc}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
