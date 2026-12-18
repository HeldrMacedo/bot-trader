"use client";

import { useEffect, useRef, useState } from 'react';
import type { LabAccount } from '../../../hooks/useLabMarketFeed';
import type { LabRuntimeStatus } from '../../../services/patternLab/labRuntime';
import type { LabConfig } from '../../../services/patternLab/types';
import HelpTip from '../../components/HelpTip';
import { LAB_HINTS } from './labHints';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
  status: LabRuntimeStatus;
  hasAccount: boolean;
  account?: LabAccount | null;
  /** Modo do laboratório (próprio, efêmero: toda carga volta para PAPEL). */
  mode?: 'PAPEL' | 'REAL';
}

export default function LabHeader({ config, updateConfig, status, hasAccount, account = null, mode = 'PAPEL' }: Props) {
  const [draft, setDraft] = useState(String(config.windowSize));
  const editing = useRef(false);
  // Só sincroniza com a config quando o usuário não está digitando (não atropela o rascunho).
  useEffect(() => { if (!editing.current) setDraft(String(config.windowSize)); }, [config.windowSize]);

  /** Grava a janela (limitada a 120–500) só ao confirmar: Enter ou sair do campo. */
  const commitWindow = () => {
    editing.current = false;
    const n = Number(draft);
    if (!draft.trim() || !Number.isFinite(n)) { setDraft(String(config.windowSize)); return; }
    const w = Math.min(500, Math.max(120, Math.round(n)));
    setDraft(String(w));
    if (w !== config.windowSize) updateConfig({ windowSize: w });
  };

  return (
    <div className="bg-[#131925] border border-[#222c3f] rounded-xl px-4 py-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-bold tracking-wider ${mode === 'REAL'
            ? 'bg-red-500/10 text-red-200 border-red-500/50' : 'bg-indigo-500/10 text-indigo-200 border-indigo-500/50'}`}
          title={mode === 'REAL' ? `Ordens enviadas à Deriv com dinheiro ${account?.virtual ? 'virtual' : 'real'}, pelo executor do próprio laboratório.` : undefined}
        >
          <span aria-hidden="true">●</span>
          <span>{mode === 'REAL' ? 'MODO REAL' : 'MODO PAPEL'}</span>
        </span>
        {account && (
          <span
            data-testid="account-badge"
            title="Conta Deriv ativa nesta aba"
            className={`px-3 py-1.5 rounded-md border text-xs font-bold tracking-wider ${account.virtual
              ? 'bg-teal-500/10 text-teal-200 border-teal-500/50' : 'bg-red-500/10 text-red-200 border-red-500/50'}`}
          >
            {account.virtual ? 'CONTA VIRTUAL' : 'CONTA REAL'}
          </span>
        )}

        <label className="flex items-center gap-2 text-xs text-[#c3ccdb]">
          <span>Janela:</span>
          <input
            aria-label="Janela"
            type="number"
            min={120}
            max={500}
            value={draft}
            onChange={(e) => { editing.current = true; setDraft(e.target.value); }}
            onKeyDown={(e) => { if (e.key === 'Enter') commitWindow(); }}
            onBlur={commitWindow}
            className="w-16 bg-[#0e131d] border border-[#222c3f] rounded px-1 py-1 text-center text-[#eef2f8] font-mono font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <span>dígitos</span>
          <HelpTip label="Janela" hint={LAB_HINTS.janela} idPrefix="lab-win" />
        </label>

        <span className="text-[10px] px-1.5 py-0.5 rounded border border-[#2e3a52] text-[#8593aa]">{mode === 'REAL' ? (account?.virtual ? 'dinheiro virtual' : 'dinheiro real') : 'papel · sem risco'}</span>

        <button
          type="button"
          onClick={() => updateConfig({ labOn: false })}
          className="ml-auto text-xs px-3 py-1.5 rounded-md border border-[#2e3a52] text-[#8593aa] hover:text-[#eef2f8] hover:border-[#3d4a66]"
        >
          Desativar laboratório
        </button>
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
