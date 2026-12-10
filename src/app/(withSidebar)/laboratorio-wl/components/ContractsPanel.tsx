"use client";

import { useEffect, useState } from 'react';
import { MAX_ACTIVE_CONTRACTS, contractKey, validateContract, validateContractList } from '../../../services/patternLab/contracts';
import type { ContractSpec, LabConfig, LabKind } from '../../../services/patternLab/types';
import HelpTip from '../../components/HelpTip';
import { kindTextTone } from './labFormat';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
}

const KIND_OPTIONS: Array<{ v: LabKind; label: string }> = [
  { v: 'over', label: 'OVER' }, { v: 'under', label: 'UNDER' }, { v: 'differ', label: 'DIFFER' },
];

/** Primeiro contrato válido ainda não usado, para o botão "Adicionar". */
function nextFree(list: ContractSpec[]): ContractSpec {
  const used = new Set(list.map(contractKey));
  const ranges: Array<[LabKind, number, number]> = [['over', 0, 8], ['under', 1, 9], ['differ', 0, 9]];
  for (const [kind, lo, hi] of ranges) {
    for (let d = lo; d <= hi; d++) {
      if (!used.has(`${kind}:${d}`)) return { id: `c${Date.now()}${d}`, kind, digit: d, enabled: true };
    }
  }
  return { id: `c${Date.now()}`, kind: 'over', digit: 1, enabled: true };
}

export default function ContractsPanel({ config, updateConfig }: Props) {
  const [draft, setDraft] = useState<ContractSpec[]>(config.contracts);
  const [error, setError] = useState<string | null>(null);
  const external = JSON.stringify(config.contracts);
  useEffect(() => { setDraft(config.contracts); setError(null); }, [external]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = (next: ContractSpec[]) => {
    setDraft(next);
    const err = validateContractList(next);
    setError(err);
    if (!err) updateConfig({ contracts: next });
  };
  const patch = (id: string, p: Partial<ContractSpec>) => commit(draft.map(c => (c.id === id ? { ...c, ...p } : c)));

  const activeCount = draft.filter(c => c.enabled).length;

  return (
    <div className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#eef2f8]">Contratos analisados</h3>
        <HelpTip
          label="Contratos analisados"
          hint="Cada contrato transforma o dígito do tick em W (ganharia) ou L (perderia). Até 6 ativos; Over 9 e Under 0 não existem na Deriv; Combo não entra no laboratório."
          idPrefix="lab-contracts"
        />
      </div>

      <div className="flex flex-col gap-2">
        {draft.map(c => {
          // Linha inválida fica marcada mesmo desmarcada (ex.: Over 9 desligado).
          const invalid = validateContract(c) !== null;
          return (
            <div
              key={c.id}
              data-testid={`contract-row-${c.id}`}
              className={`flex items-center gap-2 bg-[#0e131d] border rounded-lg px-2 py-1.5 ${invalid ? 'border-red-500/50' : 'border-[#222c3f]'}`}
            >
              <input
                type="checkbox"
                aria-label="Ativo"
                checked={c.enabled}
                onChange={(e) => patch(c.id, { enabled: e.target.checked })}
                className="accent-indigo-500"
              />
              <select
                aria-label="Tipo"
                value={c.kind}
                onChange={(e) => patch(c.id, { kind: e.target.value as LabKind })}
                className={`bg-[#070b14] border rounded px-1.5 py-1 text-xs font-bold ${kindTextTone(c.kind)}`}
              >
                {KIND_OPTIONS.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}
              </select>
              <span className="text-[11px] text-[#8593aa]">dígito</span>
              <select
                aria-label="Dígito"
                value={c.digit}
                onChange={(e) => patch(c.id, { digit: Number(e.target.value) })}
                className={`w-10 appearance-none text-center bg-[#070b14] border rounded py-1 text-xs font-mono font-bold text-[#eef2f8] ${invalid ? 'border-red-500' : 'border-[#2e3a52]'}`}
              >
                {Array.from({ length: 10 }, (_, d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <button
                type="button"
                aria-label="Remover contrato"
                onClick={() => commit(draft.filter(x => x.id !== c.id))}
                className="ml-auto text-[#8593aa] hover:text-red-400 text-xs"
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">
          <span aria-hidden="true">▲ </span><span>{error}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => commit([...draft, nextFree(draft)])}
          className="text-[11px] px-2.5 py-1 rounded-md border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60 hover:text-[#eef2f8]"
        >
          + Adicionar contrato
        </button>
        <label className="flex items-center gap-2 text-[11px] text-[#c3ccdb] cursor-pointer">
          Differ: testar todos os dígitos
          <button
            type="button"
            role="switch"
            aria-checked={config.differAll}
            aria-label="Differ: testar todos os dígitos"
            onClick={() => updateConfig({ differAll: !config.differAll })}
            className={`relative w-8 h-4 rounded-full transition-colors ${config.differAll ? 'bg-indigo-500' : 'bg-[#2e3a52]'}`}
          >
            <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${config.differAll ? 'left-4' : 'left-0.5'}`} />
          </button>
        </label>
      </div>

      {config.differAll && (
        <p className="text-[11px] text-yellow-400 bg-yellow-500/10 border border-yellow-500/30 rounded px-2 py-1">
          Isso multiplica o número de testes por 10 e deixa a correção estatística mais rígida.
        </p>
      )}
      <p className="text-[10px] text-[#8593aa]">{`${activeCount} de ${MAX_ACTIVE_CONTRACTS} contratos ativos · salvo automaticamente`}</p>
    </div>
  );
}
