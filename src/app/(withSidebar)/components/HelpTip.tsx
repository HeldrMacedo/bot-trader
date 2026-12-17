"use client";

import { useRef, useState } from 'react';

interface HelpTipProps {
  label: string;
  hint: string;
  /** Prefixo do id do tooltip: evita colisão quando dois painéis usam o mesmo rótulo. */
  idPrefix?: string;
  /** Texto longo (regra geral de uso) fica ilegível na largura padrão de um pilar. */
  wide?: boolean;
}

/** Gatilho "?" com tooltip revelado no hover ou no foco do teclado. */
export default function HelpTip({ label, hint, idPrefix = 'intel-hint', wide = false }: HelpTipProps) {
  const tipId = `${idPrefix}-${label.replace(/[^a-zA-Z0-9]/g, '-')}`;
  const tipRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  /** Perto da borda o balão desliza para caber na página (que corta o que passa dela) ou, sem ela, na tela. */
  const fit = () => {
    const tip = tipRef.current;
    if (!tip) return;
    const { left, width } = tip.getBoundingClientRect();
    const page = tip.closest('.overflow-x-clip')?.getBoundingClientRect() ?? { left: 0, right: document.documentElement.clientWidth };
    const x = left - shift;
    setShift(Math.max(page.left + 8 - x, Math.min(0, page.right - 8 - x - width)));
  };
  return (
    <span className="relative inline-flex group" onMouseEnter={fit} onFocus={fit}>
      <button
        type="button"
        aria-label={`Como funciona: ${label}`}
        aria-describedby={tipId}
        className="w-3.5 h-3.5 rounded-full bg-[#18202f] border border-[#2e3a52] text-[8px] font-bold text-[#8593aa] leading-none flex items-center justify-center hover:text-[#eef2f8] hover:border-[#3d4a66] focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-colors"
      >
        ?
      </button>
      <span
        ref={tipRef}
        id={tipId}
        role="tooltip"
        style={{ marginLeft: shift }}
        className={`pointer-events-none absolute left-1/2 bottom-full z-20 mb-1.5 ${wide ? 'w-80' : 'w-56'} -translate-x-1/2 rounded-md border border-[#2e3a52] bg-[#070b14] p-2 text-[10px] font-normal leading-snug text-[#c3ccdb] opacity-0 shadow-xl transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100`}
      >
        {hint}
      </span>
    </span>
  );
}
