"use client";

import { formatPattern } from '../../../../services/patternLab/patternMath';

/** Padrão W/L com cores (W verde, L vermelho). */
export default function LabPatternText({ pattern }: { pattern: string }) {
  return (
    <span className="font-mono font-bold tracking-wider" aria-label={formatPattern(pattern)}>
      {pattern.split('').map((c, i) => (
        <span key={i} className={c === 'W' ? 'text-green-400' : 'text-red-400'}>{c}</span>
      ))}
    </span>
  );
}
