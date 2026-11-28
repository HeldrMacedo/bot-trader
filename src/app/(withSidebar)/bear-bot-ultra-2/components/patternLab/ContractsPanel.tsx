"use client";

import { useEffect, useState } from 'react';
import { MAX_ACTIVE_CONTRACTS, contractKey, validateContractList } from '../../../../services/patternLab/contracts';
import type { ContractSpec, LabConfig, LabKind } from '../../../../services/patternLab/types';
import { contractTone } from './labFormat';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
}

const KIND_OPTIONS: Array<{ v: LabKind; label: string }> = [
  { v: 'over', label: 'Over' }, { v: 'under', label: 'Under' }, { v: 'differ', label: 'Differ' },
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
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#8593aa]">Contratos analisados</h3>
        <span className="text-[10px] text-[#8593aa]">{activeCount}/{MAX_ACTIVE_CONTRACTS} ativos</span>
      </div>

      <div className="flex flex-col gap-2">
        {draft.map(c => {
          const key = contractKey(c);
          return (
            <div key={c.id} data-testid={`contract-row-${c.id}`} className="flex items-center gap-2 bg-[#0e131d] border border-[#222c3f] rounded-lg px-2 py-1.5">
              <input
                type="checkbox"
                aria-label="Ativo"
                checked={c.enabled}
                onChange={(e) => patch(c.id, { enabled: e.target.checked })}
              />
              <select
                aria-label="Tipo"
                value={c.kind}
                onChange={(e) => patch(c.id, { kind: e.target.value as LabKind })}
                className="bg-[#070b14] border border-[#2e3a52] rounded px-1.5 py-1 text-xs"
              >
                {KIND_OPTIONS.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}
              </select>
              <select
                aria-label="Dígito"
                value={c.digit}
                onChange={(e) => patch(c.id, { digit: Number(e.target.value) })}
                className="bg-[#070b14] border border-[#2e3a52] rounded px-1.5 py-1 text-xs"
              >
                {Array.from({ length: 10 }, (_, d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${contractTone(key)}`}>{key.replace(':', ' ')}</span>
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

      {error && <p role="alert" className="text-[11px] text-red-400">{error}</p>}

      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={() => commit([...draft, nextFree(draft)])}
          className="text-xs px-3 py-1.5 rounded-md bg-indigo-600/20 border border-indigo-500/40 text-indigo-300 hover:bg-indigo-600/30"
        >
          + Adicionar contrato
        </button>
        <label className="flex items-center gap-2 text-xs text-[#c3ccdb]">
          <input
            type="checkbox"
            aria-label="Differ: testar todos os dígitos"
            checked={config.differAll}
            onChange={(e) => updateConfig({ differAll: e.target.checked })}
          />
          Differ: testar todos os dígitos
        </label>
      </div>

      {config.differAll && (
        <p className="text-[11px] text-yellow-400 bg-yellow-500/10 border border-yellow-500/30 rounded px-2 py-1">
          Isso multiplica o número de testes por 10 e deixa a correção estatística mais rígida.
        </p>
      )}
      <p className="text-[10px] text-[#8593aa]">Over 9 e Under 0 não existem na Deriv. Combo não entra no laboratório.</p>
    </div>
  );
}
