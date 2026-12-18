'use client';

import type { LabConfig } from '../../../../services/patternLab/types';
import type { DigitSymView } from '../../../../services/patternLab/PatternLabEngine';
import type { LabActions } from '../../../../hooks/useBearPatternLab';
import HelpTip from '../../../components/HelpTip';
import NumField from '../NumField';
import { LAB_HINTS } from '../labHints';

interface Props {
  config: LabConfig;
  updateConfig(partial: Partial<LabConfig>): void;
  digits: Record<string, DigitSymView>;
  actions: LabActions;
}

/** Topo do modo Dígitos: parâmetros, "Analisar agora" e avisos (spec dígitos 6). */
export default function DigitToolbar({ config, updateConfig, digits, actions }: Props) {
  const short = Object.values(digits).filter(d => d.historySize > 0 && d.historySize < d.neededTicks);
  return (
    <div className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <NumField label="Ciclos mínimos" value={config.digitMinCycles} step={1} onCommit={(n) => updateConfig({ digitMinCycles: n })} />
        <NumField label="Recalcular a cada (ticks)" value={config.digitRecalcEvery} step={50} onCommit={(n) => updateConfig({ digitRecalcEvery: n })} />
        <NumField label="Payout fixo % (0 = real)" value={config.digitPayout === null ? 0 : +(config.digitPayout * 100).toFixed(2)} step={1} onCommit={(n) => updateConfig({ digitPayout: n > 0 ? n / 100 : null })} />
        <span className="inline-flex items-end gap-1">
          <NumField label="Máx. padrões de dígito no livro" value={config.digitMaxActive} step={5} onCommit={(n) => updateConfig({ digitMaxActive: n })} />
          <HelpTip label="Máx. padrões de dígito no livro" hint={LAB_HINTS.cotaDigitos} idPrefix="lab-dig" />
        </span>
        <button type="button" onClick={() => actions.analyzeDigitsNow()} className="ml-auto px-3 py-1.5 rounded-md border border-teal-500/60 text-xs font-bold text-[#eef2f8]">
          Analisar agora
        </button>
      </div>
      {config.digitPayout !== null && <p className="text-[11px] text-amber-200">Payout fixo: indicação desligada.</p>}
      {short.map(d => (
        <p key={d.sym} className="text-[11px] text-amber-200">{`${d.sym}: ${d.historySize} ticks; para ${config.digitMinCycles} ciclos por sequência são precisos cerca de ${d.neededTicks}.`}</p>
      ))}
    </div>
  );
}
