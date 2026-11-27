"use client";

import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

// v0.63 — seletor de produto COM BUSCA (seção 3 do relatório: o Select puro
// com ~230 itens só rolava; o componente de busca já existia em ui/command,
// sem uso). Mesma semântica do Select que substitui — value/onChange — para
// trocar um pelo outro sem tocar no resto do formulário.
export function ProductCombobox({ value, onChange, products, placeholder = "Escolher", disabled }: {
  value: string;
  onChange: (id: string) => void;
  products: { id: string; name: string; unit: string }[];
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const escolhido = products.find((p) => p.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button" variant="outline" role="combobox" aria-expanded={open}
          disabled={disabled}
          className="w-full justify-between h-10 font-normal"
        >
          <span className={cn("truncate", !escolhido && "text-muted-foreground font-normal")}>
            {escolhido ? `${escolhido.name} (${escolhido.unit})` : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command>
          {/* o filtro do cmdk olha o value + keywords: o value leva o nome
              (é o que se busca), as keywords reforçam nome e unidade. A
              escolha volta pelo id de verdade via closure do onChange —
              nomes repetidos (duplicatas reais) não confundem a seleção. */}
          <CommandInput placeholder="Buscar produto..." />
          <CommandList className="max-h-64">
            <CommandEmpty>Nada com esse nome</CommandEmpty>
            <CommandGroup>
              {products.map((p) => (
                <CommandItem
                  key={p.id}
                  value={`${p.name} (${p.unit})`}
                  keywords={[p.name, p.unit]}
                  onSelect={() => { onChange(p.id); setOpen(false); }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === p.id ? "opacity-100" : "opacity-0")} />
                  {p.name} ({p.unit})
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
