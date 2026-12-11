"use client";

import { OFFICIAL_PREFEITURA, type FolhaColumnRow, type FolhaPagePlan } from "@/lib/folha-pedido";
import { cn } from "@/lib/utils";

interface Props {
  plan: FolhaPagePlan;
  bwMode?: boolean;
  className?: string;
}

function SheetColumn({
  rows,
  isCd,
  compact,
}: {
  rows: FolhaColumnRow[];
  isCd: boolean;
  compact: boolean;
}) {
  const decorated = rows.reduce<{ row: FolhaColumnRow; striped: boolean; catIdx: number }[]>(
    (acc, row) => {
      const prev = acc[acc.length - 1];
      if (row.type === "category") {
        acc.push({ row, striped: false, catIdx: 0 });
      } else {
        const nextIdx = prev && prev.row.type === "item" ? prev.catIdx + 1 : 0;
        acc.push({ row, striped: nextIdx % 2 === 1, catIdx: nextIdx });
      }
      return acc;
    },
    [],
  );

  return (
    <table className="w-full border-collapse border border-slate-700 table-fixed">
      <thead>
        <tr className="bg-slate-200/80 text-slate-950">
          <th className="w-[46px] border border-slate-700 py-1.5 text-center text-[8.5px] font-bold tracking-wide">
            PEDIDO
          </th>
          <th className="border border-slate-700 py-1.5 px-1.5 text-center text-[8.5px] font-bold tracking-wide">
            PRODUTO
          </th>
          <th className="w-[54px] border border-slate-700 py-1.5 text-center text-[8.5px] font-bold tracking-wide">
            ESTOQUE
          </th>
        </tr>
      </thead>
      <tbody>
        {decorated.map(({ row, striped }, idx) => {
          if (row.type === "category") {
            return (
              <tr
                key={`cat-${idx}-${row.label}`}
                className={cn(
                  isCd
                    ? "bg-[#dee8f5] text-[#193458]"
                    : "bg-[#dcece3] text-[#0c442c]",
                )}
              >
                <td
                  colSpan={3}
                  className={cn(
                    "border border-slate-700 text-center font-bold tracking-[0.03em] uppercase truncate",
                    compact
                      ? "py-[3px] text-[9.5px] leading-tight"
                      : "py-[4px] text-[10px] leading-tight",
                  )}
                >
                  {row.continuation ? `${row.label} (CONTINUAÇÃO)` : row.label}
                </td>
              </tr>
            );
          }

          return (
            <tr
              key={`item-${row.id}`}
              className={striped ? "bg-[#f1f3f5]" : "bg-white"}
            >
              <td className="border border-slate-500 border-r-slate-700" />
              <td
                className={cn(
                  "border border-slate-500 border-x-slate-700 px-1.5 text-slate-950 font-normal truncate",
                  compact
                    ? "py-[3px] text-[10.5px] leading-[1.25]"
                    : "py-[4px] text-[11px] leading-[1.3]",
                )}
                title={row.label}
              >
                {row.label}
              </td>
              <td className="border border-slate-500 border-l-slate-700" />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function FooterCheckLabel({ text }: { text: string }) {
  if (!text.includes("☐")) {
    return (
      <div className="flex items-end gap-1.5">
        <span className="font-semibold text-slate-950 whitespace-nowrap">{text}</span>
        <span className="flex-1 border-b border-slate-600 mb-[2px]" />
      </div>
    );
  }
  const parts = text.split("☐");
  return (
    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5">
      {parts.map((part, i) => (
        <span key={i} className="inline-flex items-center gap-1 font-semibold text-slate-950">
          {i > 0 && (
            <span
              aria-hidden="true"
              className="inline-block w-[10px] h-[10px] border-[1.2px] border-slate-900 bg-white shrink-0"
            />
          )}
          <span>{part.trim()}</span>
        </span>
      ))}
      <span className="flex-1 min-w-[80px] border-b border-slate-600 self-end mb-[2px]" />
    </div>
  );
}

export function FolhaPedidoA4Sheet({ plan, bwMode = false, className }: Props) {
  const isCd = plan.side === "back";
  const maxRows = Math.max(plan.leftRows.length, plan.rightRows.length);
  const compact = maxRows > 33;

  return (
    <div
      className={cn(
        "bg-white text-slate-950 rounded-md border border-slate-300 shadow-sm mx-auto w-full max-w-[760px] select-none",
        bwMode && "grayscale contrast-[1.15]",
        className,
      )}
    >
      <div className="p-4 sm:p-5 space-y-2.5">
        {/* Filete institucional superior */}
        <div
          className={cn(
            "h-[3px] w-full rounded-[1px]",
            isCd ? "bg-[#193458]" : "bg-[#0f6b47]",
          )}
        />

        {isCd ? (
          /* Verso (Centro de Distribuição): título direto em 1 linha, dando mais espaço para letras maiores */
          <div className="text-center pt-0.5 pb-0.5">
            <h2 className="text-[13.5px] font-bold uppercase tracking-[0.02em] text-slate-950">
              {plan.title}
            </h2>
          </div>
        ) : (
          <>
            {/* Frente: cabeçalho limpo sem caixas técnicas extras */}
            <div className="flex items-center gap-3 pt-0.5">
              <img
                src="/brasao-lrv.png"
                alt="Brasão de Lucas do Rio Verde"
                className="w-10 h-10 object-contain shrink-0"
                referrerPolicy="no-referrer"
              />
              <div className="min-w-0 flex-1">
                <p className="text-[9px] font-bold tracking-[0.04em] text-[#0f6b47] truncate">
                  {OFFICIAL_PREFEITURA}
                </p>
                <h2 className="text-[16px] font-bold text-slate-950 leading-tight truncate">
                  {plan.title}
                </h2>
                <p className="text-[9.5px] text-slate-700 truncate">{plan.subtitle}</p>
              </div>
            </div>

            {/* Faixa de identificação em branco (na Padaria sem "Unidade:", só Semana e Responsável) */}
            <div className="flex items-center gap-3 rounded-[2px] border border-slate-600 bg-slate-50 px-3 py-1.5 text-[10.5px]">
              {plan.hideUnitField ? (
                <>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-bold text-slate-950">Semana:</span>
                    <span className="text-slate-900 font-mono text-[10px]">
                      _____/_____ a _____/_____
                    </span>
                  </div>
                  <div className="flex items-end gap-1.5 flex-1 min-w-0">
                    <span className="font-bold text-slate-950 shrink-0">Responsável:</span>
                    <span className="flex-1 border-b border-slate-600 mb-[2px]" />
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-end gap-1.5 flex-1 min-w-0">
                    <span className="font-bold text-slate-950 shrink-0">
                      {plan.fixedUnitLabel ? "Unidade:" : "Escola:"}
                    </span>
                    {plan.fixedUnitLabel ? (
                      <span className="font-bold text-[#0f6b47] truncate">
                        {plan.fixedUnitLabel}
                      </span>
                    ) : (
                      <span className="flex-1 border-b border-slate-600 mb-[2px]" />
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="font-bold text-slate-950">Semana:</span>
                    <span className="text-slate-900 font-mono text-[10px]">
                      ____/____ a ____/____
                    </span>
                  </div>
                  <div className="flex items-end gap-1 w-[155px] shrink-0">
                    <span className="font-bold text-slate-950 shrink-0">Resp.:</span>
                    <span className="flex-1 border-b border-slate-600 mb-[2px]" />
                  </div>
                </>
              )}
            </div>

            {/* Quadro exclusivo da Padaria: Lanche da semana + Pão Francês + Pão de Cachorro-Quente */}
            {plan.bakerySchedule?.enabled && (
              <div className="rounded-[2px] border border-slate-700 overflow-hidden text-[10.5px]">
                <div className="bg-[#dcece3] text-[#0c442c] border-b border-slate-700 px-2.5 py-1 text-center font-bold tracking-[0.03em] text-[9.5px] uppercase">
                  PROGRAMAÇÃO DA SEMANA — LANCHE E PÃES
                </div>
                <div className="divide-y divide-slate-400 bg-white">
                  <div className="px-2.5 py-1.5 flex items-end gap-2">
                    <span className="font-bold text-slate-950 shrink-0">Lanche da semana:</span>
                    {plan.bakerySchedule.lanche.trim() ? (
                      <span className="font-bold text-[#0c442c] truncate">
                        {plan.bakerySchedule.lanche}
                      </span>
                    ) : (
                      <span className="flex-1 border-b border-slate-600 mb-[2px]" />
                    )}
                  </div>
                  <div className="grid grid-cols-2 divide-x divide-slate-400">
                    <div className="px-2.5 py-1.5 flex items-end gap-2">
                      <span className="font-bold text-slate-950 shrink-0">Qtd. Pão Francês:</span>
                      {plan.bakerySchedule.paoFrances.trim() ? (
                        <span className="font-bold text-[#0c442c] truncate">
                          {plan.bakerySchedule.paoFrances}
                        </span>
                      ) : (
                        <span className="flex-1 border-b border-slate-600 mb-[2px]" />
                      )}
                    </div>
                    <div className="px-2.5 py-1.5 flex items-end gap-2">
                      <span className="font-bold text-slate-950 shrink-0">
                        Qtd. Pão de Cachorro-Quente:
                      </span>
                      {plan.bakerySchedule.paoCachorroQuente.trim() ? (
                        <span className="font-bold text-[#0c442c] truncate">
                          {plan.bakerySchedule.paoCachorroQuente}
                        </span>
                      ) : (
                        <span className="flex-1 border-b border-slate-600 mb-[2px]" />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* Grade de duas colunas equilibradas */}
        {plan.leftRows.length === 0 && plan.rightRows.length === 0 ? (
          <div className="rounded border border-dashed border-slate-400 py-10 text-center text-[11px] text-slate-600">
            Nenhum item selecionado para esta página com os filtros atuais.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 items-start">
            <SheetColumn rows={plan.leftRows} isCd={isCd} compact={compact} />
            {plan.rightRows.length > 0 ? (
              <SheetColumn rows={plan.rightRows} isCd={isCd} compact={compact} />
            ) : (
              <div className="rounded border border-dashed border-slate-300 py-8 text-center text-[10px] text-slate-500">
                Coluna direita vazia (poucos itens marcados)
              </div>
            )}
          </div>
        )}

        {/* Bloco de Relatório de Qualidade e Recebimento */}
        <div className="rounded-[2px] border border-slate-700 overflow-hidden text-[10px]">
          <div
            className={cn(
              "px-2.5 py-1 text-center font-bold tracking-[0.03em] border-b border-slate-700 text-[9.5px]",
              isCd
                ? "bg-[#dee8f5] text-[#193458]"
                : "bg-[#dcece3] text-[#0c442c]",
            )}
          >
            {plan.quality.title}
          </div>
          <div className="divide-y divide-slate-400 bg-white">
            <div className="px-2.5 py-1.5 flex items-center flex-wrap gap-x-3 gap-y-0.5">
              <span className="text-slate-950">{plan.quality.question}</span>
              <span className="inline-flex items-center gap-1 font-semibold">
                <span className="inline-block w-[10px] h-[10px] border-[1.2px] border-slate-900 bg-white" />
                Sim
              </span>
              <span className="inline-flex items-center gap-1 font-semibold">
                <span className="inline-block w-[10px] h-[10px] border-[1.2px] border-slate-900 bg-white" />
                Não
              </span>
            </div>
            <div className="px-2.5 py-1.5 flex items-center flex-wrap gap-x-3 gap-y-0.5">
              <span className="font-bold text-slate-950">Qual?</span>
              {plan.quality.options.map((opt, idx) => (
                <span key={idx} className="inline-flex items-center gap-1 text-slate-950">
                  <span className="inline-block w-[10px] h-[10px] border-[1.2px] border-slate-900 bg-white shrink-0" />
                  {opt}
                </span>
              ))}
            </div>
            <div className="px-2.5 py-1.5 flex items-end gap-1.5">
              <span className="text-slate-950 shrink-0">{plan.quality.detailLabel}</span>
              <span className="flex-1 border-b border-slate-600 mb-[2px]" />
            </div>
            <div className="px-2.5 py-1.5">
              <FooterCheckLabel text={plan.quality.footerLabel} />
            </div>
          </div>
        </div>

        {/* Paginação discreta apenas quando há frente e verso (sem texto técnico) */}
        {plan.totalPages > 1 && (
          <div className="flex justify-end text-[8.5px] text-slate-600 tabular-nums pt-0.5">
            <span>
              Página {plan.pageIndex} de {plan.totalPages}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
