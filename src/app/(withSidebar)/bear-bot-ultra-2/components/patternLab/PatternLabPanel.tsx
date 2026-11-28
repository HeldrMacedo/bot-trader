"use client";

import { useState } from 'react';
import { MARKETS } from '../../../../services/bearbot2.types';
import type { LabRuntimeStatus } from '../../../../services/patternLab/labRuntime';
import type { LabView } from '../../../../services/patternLab/PatternLabEngine';
import type { RngHealth } from '../../../../services/patternLab/rngHealth';
import type { LabConfig } from '../../../../services/patternLab/types';
import ContractsPanel from './ContractsPanel';
import LabHeader from './LabHeader';
import RngHealthTab from './RngHealthTab';
import VolatilityCard from './VolatilityCard';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
  view: LabView | null;
  status: LabRuntimeStatus;
  getRngHealth: (sym: string) => RngHealth | null;
  paperMode: boolean;
  hasAccount: boolean;
}

type Tab = 'ranking' | 'rng';

export default function PatternLabPanel({ config, updateConfig, view, status, getRngHealth, paperMode, hasAccount }: Props) {
  const [tab, setTab] = useState<Tab>('ranking');

  if (!config.labOn) {
    return (
      <div className="w-full p-4">
        <div className="bg-[#131925] border border-[#222c3f] rounded-xl p-6 max-w-2xl flex flex-col gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#8593aa]">Laboratório de Padrões W/L por Volatilidade</h2>
          <p className="text-sm text-[#c3ccdb]">
            Converte os dígitos de cada volatilidade em W/L por contrato, mede padrões de 4 a 8 resultados e mostra a saúde do gerador de números.
            Um padrão só será considerado bom depois de provar resultado em ticks que o bot nunca viu.
          </p>
          <p className="text-[11px] text-[#8593aa]">
            Ao ativar, o laboratório baixa o histórico das volatilidades e guarda os ticks neste navegador (IndexedDB). Desativado, nada disso acontece.
            Esta fase só lê e mede: não faz entradas.
          </p>
          <div>
            <button
              type="button"
              onClick={() => updateConfig({ labOn: true })}
              className="text-xs font-bold px-4 py-2 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Ativar laboratório
            </button>
          </div>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'ranking', label: 'Ranking' },
    { id: 'rng', label: 'Saúde do RNG' },
  ];

  return (
    <div className="w-full p-4 flex flex-col gap-4">
      <LabHeader config={config} updateConfig={updateConfig} status={status} paperMode={paperMode} hasAccount={hasAccount} />
      <ContractsPanel config={config} updateConfig={updateConfig} />

      <div role="tablist" aria-label="Laboratório" className="flex gap-1 border-b border-[#222c3f]">
        {tabs.map(t => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-xs font-bold -mb-px border-b-2 ${tab === t.id
              ? 'border-indigo-500 text-[#eef2f8]'
              : 'border-transparent text-[#8593aa] hover:text-[#eef2f8]'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {!view ? (
        <p className="text-sm text-[#8593aa]">{status.phase === 'loading' ? 'Inicializando o laboratório e carregando o histórico…' : 'Inicializando…'}</p>
      ) : tab === 'ranking' ? (
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
          {MARKETS.map(m => (
            <VolatilityCard key={m.sym} sym={m.sym} name={m.nm} view={view.syms[m.sym]} config={config} />
          ))}
        </div>
      ) : (
        <RngHealthTab getRngHealth={getRngHealth} version={view} />
      )}
    </div>
  );
}
