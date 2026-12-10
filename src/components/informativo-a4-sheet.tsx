"use client";

import { useMemo } from "react";
import {
  DEFAULT_KITCHEN_INSTRUCTION,
  fmtInformativoQty,
  groupInformativoItems,
  summarizeInformativo,
  type InformativoDocument,
  type InformativoGroup,
  type InformativoItem,
  type InformativoOptions,
} from "@/lib/informativo";
import { cn } from "@/lib/utils";

interface SheetRow {
  kind: "group" | "item";
  group: InformativoGroup;
  continuation?: boolean;
  item?: InformativoItem;
  idxInGroup?: number;
}

const FIRST_PAGE_CAPACITY = 23;
const NEXT_PAGE_CAPACITY = 28;

/**
 * Quebra os grupos em folhas A4 visuais seguindo a mesma regra do pdf-lib:
 * nunca deixa título de fornecedor órfão no fim da página e repete "(continuação)"
 * se um fornecedor atravessar a quebra de folha.
 */
function paginateForPreview(groups: InformativoGroup[]): SheetRow[][] {
  const pages: SheetRow[][] = [[]];
  let used = 0;
  let cap = FIRST_PAGE_CAPACITY;

  const startNextPage = () => {
    pages.push([]);
    used = 0;
    cap = NEXT_PAGE_CAPACITY;
  };

  for (const group of groups) {
    // Evita deixar o cabeçalho do fornecedor sozinho no rodapé da folha
    if (used + 2 > cap && pages[pages.length - 1].length > 0) {
      startNextPage();
    }
    pages[pages.length - 1].push({ kind: "group", group });
    used += 1.2;

    group.items.forEach((item, idx) => {
      if (used + 1 > cap) {
        startNextPage();
        pages[pages.length - 1].push({ kind: "group", group, continuation: true });
        used += 1.0;
      }
      pages[pages.length - 1].push({ kind: "item", group, item, idxInGroup: idx });
      used += 1;
    });
  }

  // Reserva espaço no fim da última folha para o bloco de assinaturas
  if (used > cap - 3) {
    pages.push([]);
  }

  return pages;
}

interface InformativoA4SheetProps {
  doc: InformativoDocument;
  options: InformativoOptions;
}

export function InformativoA4Sheet({ doc, options }: InformativoA4SheetProps) {
  const groups = useMemo(() => groupInformativoItems(doc.items), [doc.items]);
  const summary = useMemo(() => summarizeInformativo(doc), [doc]);
  const pages = useMemo(() => paginateForPreview(groups), [groups]);
  const instruction = options.instructionText.trim() || DEFAULT_KITCHEN_INSTRUCTION;
  const totalPages = pages.length;

  return (
    <div
      className={cn(
        "flex flex-col items-center gap-7 py-2 transition-[filter] duration-200",
        options.grayscalePreview && "grayscale contrast-110",
      )}
    >
      {pages.map((rows, pageIdx) => {
        const isFirst = pageIdx === 0;
        const isLast = pageIdx === totalPages - 1;

        return (
          <article
            key={pageIdx}
            aria-label={`Folha A4 — página ${pageIdx + 1} de ${totalPages}`}
            className="w-full max-w-[794px] min-h-[1080px] bg-white text-slate-900 rounded-md border border-slate-300/90 shadow-lg flex flex-col justify-between px-9 py-8"
          >
            <div>
              {/* Faixa superior institucional fina */}
              <div className="h-[3px] w-full bg-[#0f6b47] mb-3.5" />

              {isFirst ? (
                <>
                  {/* Cabeçalho institucional oficial */}
                  <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <img
                        src="/brasao-lrv.png"
                        alt="Brasão de Lucas do Rio Verde"
                        className="w-11 h-11 object-contain shrink-0"
                      />
                      <div className="min-w-0 leading-snug">
                        <div className="text-[9.5px] font-bold tracking-[0.05em] uppercase text-[#0f6b47]">
                          Prefeitura Municipal de Lucas do Rio Verde – MT
                        </div>
                        <h2 className="text-[16.5px] font-bold tracking-tight text-slate-900 leading-tight mt-0.5">
                          Guia de Conferência de Alimentação Escolar
                        </h2>
                        <div className="text-[10.5px] text-slate-500 mt-0.5">
                          Secretaria Municipal de Educação · Coordenação de Alimentação Escolar
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 rounded border border-slate-200 bg-slate-50/80 px-3 py-2 text-left min-w-[192px]">
                      <div className="text-[12px] font-bold uppercase tracking-wide text-[#0f6b47]">
                        {doc.weekLabel}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Período: {doc.monthLabel}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-800 mt-0.5">
                        Entrega: {doc.deliveryDateLabel}
                      </div>
                    </div>
                  </div>

                  {/* Faixa da Unidade Escolar */}
                  <div className="mt-3 rounded border border-slate-200 bg-[#f7f9f8] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[9.5px] font-bold uppercase tracking-[0.06em] text-slate-500">
                        Unidade escolar
                      </div>
                      <div className="text-[15px] font-bold text-slate-900 leading-tight mt-0.5">
                        {doc.schoolName}
                      </div>
                    </div>
                    <div className="text-[11.5px] font-semibold text-[#0f6b47] tabular-nums">
                      {summary.summaryLine}
                    </div>
                  </div>

                  {/* Instrução para a cozinha */}
                  <div className="mt-2.5 rounded border border-dashed border-slate-400 bg-[#fcfdfd] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-slate-600">
                    <span className="font-bold text-slate-900 block mb-0.5">
                      Instrução para a cozinha (conferência no recebimento):
                    </span>
                    {instruction}
                  </div>
                </>
              ) : (
                /* Cabeçalho compacto nas folhas seguintes */
                <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-200 mb-3">
                  <div className="flex items-center gap-2.5">
                    <img
                      src="/brasao-lrv.png"
                      alt="Brasão de Lucas do Rio Verde"
                      className="w-6 h-6 object-contain shrink-0"
                    />
                    <div className="leading-tight">
                      <div className="text-[12px] font-bold text-slate-900">
                        Guia de Conferência de Alimentação Escolar · {doc.schoolName}
                      </div>
                      <div className="text-[10.5px] text-slate-500">
                        {doc.weekLabel} ({doc.monthLabel}) · Entrega: {doc.deliveryDateLabel}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Tabela de conferência */}
              {rows.length > 0 && (
                <table className="w-full border-collapse mt-3.5 text-[12px]">
                  <thead>
                    <tr className="bg-slate-100 border border-slate-300 text-slate-700 text-[10px] uppercase tracking-[0.04em]">
                      {options.showCheckColumn && (
                        <th className="w-8 py-1.5 px-1.5 text-center border-r border-slate-300 font-bold">
                          OK
                        </th>
                      )}
                      <th className="py-1.5 px-2.5 text-left border-r border-slate-300 font-bold">
                        Produto
                      </th>
                      <th className="w-24 py-1.5 px-2.5 text-right border-r border-slate-300 font-bold">
                        Qtd
                      </th>
                      <th className="w-44 py-1.5 px-2.5 text-left border-r border-slate-300 font-bold">
                        Marca aprovada
                      </th>
                      {options.showObsColumn && (
                        <th className="w-28 py-1.5 px-2 text-left font-bold text-slate-500">
                          Obs. / Conf.
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, rIdx) => {
                      const colSpan =
                        3 + (options.showCheckColumn ? 1 : 0) + (options.showObsColumn ? 1 : 0);

                      if (r.kind === "group") {
                        return (
                          <tr
                            key={`g-${pageIdx}-${rIdx}`}
                            className={cn(
                              "border border-slate-300",
                              r.group.isEstoqueCentral
                                ? "bg-[#eef4fc] text-[#1e3a5f]"
                                : "bg-[#ecfaf3] text-[#0f6b47]",
                            )}
                          >
                            <td colSpan={colSpan} className="py-1.5 px-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold tracking-[0.02em] uppercase">
                                  {r.group.isEstoqueCentral
                                    ? "ESTOQUE CENTRAL (CD)"
                                    : `FORNECEDOR / ORIGEM: ${r.group.supplierName}`}
                                  {r.continuation ? " (continuação)" : ""}
                                </span>
                                {!r.continuation && (
                                  <span className="text-[10.5px] font-normal text-slate-600 tabular-nums">
                                    {r.group.items.length}{" "}
                                    {r.group.items.length === 1 ? "item" : "itens"}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      }

                      const it = r.item!;
                      const zebra = (r.idxInGroup ?? 0) % 2 === 1;
                      return (
                        <tr
                          key={`i-${pageIdx}-${rIdx}`}
                          className={cn(
                            "border border-slate-200",
                            zebra ? "bg-slate-50/80" : "bg-white",
                          )}
                        >
                          {options.showCheckColumn && (
                            <td className="py-1.5 px-1.5 border-r border-slate-200 text-center align-middle">
                              <span
                                aria-hidden="true"
                                className="inline-block w-3.5 h-3.5 rounded-[2px] border border-slate-400 bg-white align-middle"
                              />
                            </td>
                          )}
                          <td className="py-1.5 px-2.5 border-r border-slate-200 text-slate-900">
                            {it.productName}
                          </td>
                          <td className="py-1.5 px-2.5 border-r border-slate-200 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {fmtInformativoQty(it.quantity)}{" "}
                            <span className="font-sans font-normal text-[10.5px] text-slate-500">
                              {it.unit}
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 border-r border-slate-200 text-[11px] text-slate-600">
                            {it.approvedBrand?.trim() || (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                          {options.showObsColumn && (
                            <td className="py-1.5 px-2 text-[10px] text-slate-300" />
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}

              {/* Bloco de assinaturas no fim da última folha */}
              {isLast && (
                <div className="mt-10 pt-2 grid grid-cols-2 gap-10 px-2">
                  <div>
                    <div className="border-t border-slate-400 pt-1.5 text-[11px] font-bold text-slate-800">
                      Responsável pelo recebimento / Cozinha
                    </div>
                    <div className="text-[10.5px] text-slate-500 mt-0.5 tabular-nums">
                      Data da conferência: ____ / ____ / ________
                    </div>
                  </div>
                  <div>
                    <div className="border-t border-slate-400 pt-1.5 text-[11px] font-bold text-slate-800">
                      Coordenação de Alimentação Escolar
                    </div>
                    <div className="text-[10.5px] text-slate-500 mt-0.5">
                      Prefeitura de Lucas do Rio Verde – MT
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Rodapé em todas as folhas */}
            <footer className="mt-6 pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
              <span>
                LRV Alimenta · Documento automático para conferência de entrega · {doc.schoolName}
              </span>
              <span className="font-semibold text-slate-600 tabular-nums">
                Página {pageIdx + 1} de {totalPages}
              </span>
            </footer>
          </article>
        );
      })}
    </div>
  );
}
