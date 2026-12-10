"use client";

import { useState } from 'react';
import { activeContractKeys, contractLabel } from '../../../services/patternLab/contracts';
import { normalizePattern, validatePattern } from '../../../services/patternLab/patternMath';
import type { LabConfig } from '../../../services/patternLab/types';
import HelpTip from '../../components/HelpTip';
import LabPatternText from './LabPatternText';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
}

/** Padrões digitados pelo usuário: entram no ranking com a etiqueta [manual]. */
export default function ManualPatternsPanel({ config, updateConfig }: Props) {
  const [text, setText] = useState('');
  const [contract, setContract] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);
  const [validate, setValidate] = useState(false);
  const keys = activeContractKeys(config);

  const add = () => {
    const err = validatePattern(text, config.minLen, config.maxLen);
    if (err) { setError(err); return; }
    const pattern = normalizePattern(text);
    const key = contract === 'all' || keys.includes(contract) ? contract : 'all';
    if (config.manualPatterns.some(m => m.pattern === pattern && m.contractKey === key)) {
      setError('Esse padrão já foi adicionado para esse contrato.');
      return;
    }
    setError(null);
    setText('');
    updateConfig({ manualPatterns: [...config.manualPatterns, { id: `m${Date.now()}`, pattern, contractKey: key, validate }] });
  };

  return (
    <div data-testid="manual-patterns" className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#eef2f8]">Padrões manuais</h3>
        <HelpTip
          label="Padrões manuais"
          hint="Digite uma sequência de W e L (ex.: WWWL). Ela entra no ranking com a etiqueta manual, com as mesmas métricas dos outros padrões. Com 'validar' marcado, o padrão passa pela prova fora da amostra (SPRT) em cada volatilidade e só ganha status de aprovado se provar vantagem. Cada prova tem 5% de chance de aprovar por sorte, então muitas provas somam risco."
          idPrefix="lab-manual"
        />
      </div>
      <div className="flex items-center gap-2">
        <input
          aria-label="Padrão manual"
          value={text}
          placeholder="WWWL"
          onChange={(e) => { setText(e.target.value.toUpperCase()); setError(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
          className="min-w-0 flex-1 bg-[#0e131d] border border-[#222c3f] rounded px-2 py-1 font-mono text-xs tracking-widest text-[#eef2f8]"
        />
        <select
          aria-label="Contrato do padrão manual"
          value={contract}
          onChange={(e) => setContract(e.target.value)}
          className="bg-[#0e131d] border border-[#222c3f] rounded px-1.5 py-1 text-xs text-[#eef2f8]"
        >
          <option value="all">Todos</option>
          {keys.map(k => <option key={k} value={k}>{contractLabel(k)}</option>)}
        </select>
        <button type="button" onClick={add} className="text-[11px] px-2.5 py-1 rounded-md border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60">
          Adicionar
        </button>
      </div>
      <label className="flex items-center gap-2 text-[11px] text-[#8593aa]">
        <input type="checkbox" aria-label="Validar este padrão" checked={validate} onChange={(e) => setValidate(e.target.checked)} />
        validar fora da amostra (uma prova por volatilidade × contrato)
      </label>
      {error && (
        <p role="alert" className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">
          <span aria-hidden="true">▲ </span><span>{error}</span>
        </p>
      )}
      {config.manualPatterns.length > 0 && (
        <ul className="flex flex-col gap-1">
          {config.manualPatterns.map(m => (
            <li key={m.id} data-testid="manual-item" className="flex items-center justify-between gap-2 bg-[#0e131d] border border-[#222c3f] rounded px-2 py-1 text-xs">
              <span className="flex items-center gap-2 min-w-0">
                <LabPatternText pattern={m.pattern} />
                <span className="text-[10px] text-[#8593aa]">{m.contractKey === 'all' ? 'todos' : contractLabel(m.contractKey)}</span>
                <label className="flex items-center gap-1 text-[10px] text-[#8593aa]">
                  <input
                    type="checkbox"
                    aria-label={`Validar ${m.pattern}`}
                    checked={m.validate}
                    onChange={(e) => updateConfig({ manualPatterns: config.manualPatterns.map(x => (x.id === m.id ? { ...x, validate: e.target.checked } : x)) })}
                  />
                  validar
                </label>
              </span>
              <button
                type="button"
                aria-label={`Remover padrão ${m.pattern}`}
                onClick={() => updateConfig({ manualPatterns: config.manualPatterns.filter(x => x.id !== m.id) })}
                className="text-[#8593aa] hover:text-red-400"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
