"use client";

import { useEffect, useState } from 'react';
import type { LabRuntimeStatus } from '../../../../services/patternLab/labRuntime';
import type { LabConfig } from '../../../../services/patternLab/types';
import HelpTip from '../HelpTip';
import { LAB_HINTS } from './labHints';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
  status: LabRuntimeStatus;
  paperMode: boolean;
  hasAccount: boolean;
}

export default function LabHeader({ config, updateConfig, status, paperMode, hasAccount }: Props) {
  const [draft, setDraft] = useState(String(config.windowSize));
  useEffect(() => { setDraft(String(config.windowSize)); }, [config.windowSize]);

  const onWindow = (raw: string) => {
    setDraft(raw);
    const n = Number(raw);
    if (!raw.trim() || !Number.isFinite(n)) return;
    updateConfig({ windowSize: Math.min(500, Math.max(120, Math.round(n))) });
  };

  return (
    <div className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <div className="flex items-center gap-3">
          <span
            className={`px-3 py-1 rounded-md text-xs font-extrabold tracking-wider border ${paperMode
              ? 'bg-slate-500/15 text-sky-300 border-sky-500/40'
              : 'bg-red-600/20 text-red-300 border-red-500/60'}`}
          >
            {paperMode ? 'MODO PAPEL' : 'MODO REAL'}
          </span>
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#8593aa]">Laboratório de Padrões W/L</h2>
          <span className="text-[10px] px-1.5 py-0.5 rounded border border-[#2e3a52] text-[#8593aa]">fase 1 · só leitura, não opera</span>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[#8593aa]">
            <span className="flex items-center gap-1">
              Janela: {config.windowSize} dígitos <HelpTip label="Janela" hint={LAB_HINTS.janela} idPrefix="lab-win" />
            </span>
            <input
              aria-label="Janela"
              type="number"
              min={120}
              max={500}
              value={draft}
              onChange={(e) => onWindow(e.target.value)}
              onBlur={() => setDraft(String(config.windowSize))}
              className="w-20 bg-[#0e131d] border border-[#222c3f] rounded px-2 py-1 text-[#eef2f8] font-mono"
            />
          </label>
          <button
            type="button"
            onClick={() => updateConfig({ labOn: false })}
            className="text-xs px-3 py-1.5 rounded-md border border-[#2e3a52] text-[#8593aa] hover:text-[#eef2f8] hover:border-[#3d4a66]"
          >
            Desativar laboratório
          </button>
        </div>
      </div>

      {status.storeFallback && (
        <p className="text-[11px] text-yellow-400 bg-yellow-500/10 border border-yellow-500/30 rounded px-2 py-1">
          IndexedDB indisponível: o histórico fica guardado só em memória nesta sessão.
        </p>
      )}
      {!hasAccount && (
        <p className="text-[11px] text-yellow-400 bg-yellow-500/10 border border-yellow-500/30 rounded px-2 py-1">
          Conecte uma conta para coletar o payout real. Sem ele, ponto de empate e margem ficam indisponíveis.
        </p>
      )}
    </div>
  );
}
