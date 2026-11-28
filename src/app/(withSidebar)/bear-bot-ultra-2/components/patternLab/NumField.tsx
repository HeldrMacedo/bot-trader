"use client";

import { useEffect, useState } from 'react';

interface Props {
  label: string;
  value: number;
  /** Recebe o número já interpretado; a config aplica as faixas. */
  onCommit: (n: number) => void;
  step?: number;
  suffix?: string;
}

/** Campo numérico com rascunho: só grava no Enter ou ao sair do campo; valor inválido volta ao anterior. */
export default function NumField({ label, value, onCommit, step = 0.01, suffix }: Props) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);

  const commit = () => {
    const n = Number(draft.replace(',', '.'));
    if (!Number.isFinite(n) || draft.trim() === '') { setDraft(String(value)); return; }
    onCommit(n);
  };

  return (
    <label className="flex items-center justify-between gap-2 text-[11px] text-[#8593aa]">
      <span>{label}</span>
      <span className="flex items-center gap-1">
        <input
          aria-label={label}
          inputMode="decimal"
          step={step}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
          className="w-20 bg-[#0e131d] border border-[#222c3f] rounded px-1.5 py-1 text-right font-mono text-xs text-[#eef2f8]"
        />
        {suffix && <span className="w-4">{suffix}</span>}
      </span>
    </label>
  );
}
