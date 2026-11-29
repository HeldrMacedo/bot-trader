"use client";

import { fmtLlr } from './labFormat';

interface Props { llr: number; A: number; B: number; entries: number }

/** Placar do SPRT: do limite de reprovação B (vermelho) ao de aprovação A (verde), com o ponto atual. */
export default function SprtBar({ llr, A, B, entries }: Props) {
  const span = A - B;
  const pos = span > 0 ? Math.min(1, Math.max(0, (llr - B) / span)) : 0;
  const zero = span > 0 ? Math.min(1, Math.max(0, (0 - B) / span)) : 0;
  const label = `LLR ${fmtLlr(llr)} · ${entries} ${entries === 1 ? 'entrada' : 'entradas'}`;
  return (
    <div data-testid="sprt-bar" role="img" aria-label={label} className="flex flex-col gap-0.5 min-w-[130px]">
      <div className="relative h-2 rounded-full overflow-hidden" style={{ background: 'linear-gradient(90deg, #7f1d1d 0%, #3b4560 50%, #14532d 100%)' }}>
        <span className="absolute top-0 bottom-0 w-px bg-[#8593aa]" style={{ left: `${zero * 100}%` }} aria-hidden="true" />
        <span className="absolute -top-0.5 w-1.5 h-3 rounded-sm bg-white shadow" style={{ left: `calc(${pos * 100}% - 3px)` }} aria-hidden="true" />
      </div>
      <div className="flex justify-between text-[9px] font-mono text-[#8593aa]">
        <span className="text-red-400">{fmtLlr(B)}</span>
        <span className="text-[#c3ccdb]">{label}</span>
        <span className="text-green-400">{fmtLlr(A)}</span>
      </div>
    </div>
  );
}
