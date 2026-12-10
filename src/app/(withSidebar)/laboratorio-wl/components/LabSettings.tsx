"use client";

import { DEFAULT_LAB_CONFIG, type LabConfig } from '../../../services/patternLab/types';
import HelpTip from '../../components/HelpTip';
import NumField from './NumField';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
}

/** Parâmetros desta tela: "Restaurar padrões" volta só eles (stake, contratos etc. ficam). */
const KEYS = [
  'minLen', 'maxLen', 'rankMinOcc', 'z', 'historyMax', 'maxActivePatterns',
  'sprtDelta', 'sprtAlpha', 'sprtBeta', 'sprtMinEntries', 'sprtMaxEntries', 'approveMaxBusts',
  'rollingWindow', 'reevalEvery', 'fallingToSuspend', 'suspendMinEntries', 'suspendDropPts',
] as const satisfies ReadonlyArray<keyof LabConfig>;

/** Fração da config exibida em pontos/%: arredonda para não mostrar 2.9999999999999996. */
const pct = (x: number) => Math.round(x * 1000) / 10;

/**
 * Parâmetros que a spec chama de configuráveis e não têm lugar nos outros painéis (#39).
 * As faixas são as do `clampLabConfig`: valor fora delas é limitado ao gravar.
 */
export default function LabSettings({ config, updateConfig }: Props) {
  const restore = () => {
    const d: Partial<LabConfig> = {};
    for (const k of KEYS) (d as Record<string, unknown>)[k] = DEFAULT_LAB_CONFIG[k];
    updateConfig(d);
  };

  return (
    <details className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 group">
      <summary className="flex items-center justify-between cursor-pointer list-none">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#eef2f8]">Configurações avançadas</h3>
        <HelpTip
          label="Configurações avançadas"
          hint="Parâmetros da descoberta, da prova (SPRT) e da reavaliação. Os padrões já servem para a maioria dos casos; mudar α, β ou δ muda o quanto um padrão precisa provar antes de ir para o real."
          idPrefix="lab-settings"
        />
      </summary>

      <div className="flex flex-col gap-3 mt-3">
        <section className="flex flex-col gap-1.5">
          <h4 className="text-[10px] font-bold uppercase tracking-wider text-[#8593aa]">Padrões e ranking</h4>
          <label className="flex items-center justify-between gap-2 text-[11px] text-[#8593aa]">
            <span>Tamanho mínimo</span>
            <select
              aria-label="Tamanho mínimo"
              value={config.minLen}
              onChange={(e) => updateConfig({ minLen: Number(e.target.value) as LabConfig['minLen'] })}
              className="w-20 bg-[#0e131d] border border-[#222c3f] rounded px-1.5 py-1 text-right font-mono text-xs text-[#eef2f8]"
            >
              <option value={4}>4</option>
              <option value={5}>5</option>
            </select>
          </label>
          <NumField label="Tamanho máximo" value={config.maxLen} step={1} onCommit={(n) => updateConfig({ maxLen: n })} />
          <NumField label="Ocorrências mínimas no ranking" value={config.rankMinOcc} step={1} onCommit={(n) => updateConfig({ rankMinOcc: n })} />
          <NumField label="z (confiança)" value={config.z} step={0.01} onCommit={(n) => updateConfig({ z: n })} />
          <NumField label="Histórico por volatilidade (ticks)" value={config.historyMax} step={500} onCommit={(n) => updateConfig({ historyMax: n })} />
          <NumField label="Padrões ativos (máximo)" value={config.maxActivePatterns} step={10} onCommit={(n) => updateConfig({ maxActivePatterns: n })} />
          <p className="text-[10px] text-[#8593aa]">Aumentar o histórico só baixa os ticks extras na próxima vez que o laboratório for ativado.</p>
        </section>

        <section className="flex flex-col gap-1.5">
          <h4 className="text-[10px] font-bold uppercase tracking-wider text-[#8593aa]">Prova (SPRT)</h4>
          <NumField label="SPRT: vantagem δ (pts)" value={pct(config.sprtDelta)} step={0.5} onCommit={(n) => updateConfig({ sprtDelta: n / 100 })} />
          <NumField label="SPRT: α (%)" value={pct(config.sprtAlpha)} step={1} onCommit={(n) => updateConfig({ sprtAlpha: n / 100 })} />
          <NumField label="SPRT: β (%)" value={pct(config.sprtBeta)} step={1} onCommit={(n) => updateConfig({ sprtBeta: n / 100 })} />
          <NumField label="SPRT: entradas mínimas" value={config.sprtMinEntries} step={10} onCommit={(n) => updateConfig({ sprtMinEntries: n })} />
          <NumField label="SPRT: entradas máximas" value={config.sprtMaxEntries} step={100} onCommit={(n) => updateConfig({ sprtMaxEntries: n })} />
          <NumField label="Estouros para reprovar" value={config.approveMaxBusts} step={1} onCommit={(n) => updateConfig({ approveMaxBusts: n })} />
        </section>

        <section className="flex flex-col gap-1.5">
          <h4 className="text-[10px] font-bold uppercase tracking-wider text-[#8593aa]">Reavaliação e suspensão</h4>
          <NumField label="Janela móvel (entradas)" value={config.rollingWindow} step={10} onCommit={(n) => updateConfig({ rollingWindow: n })} />
          <NumField label="Reavaliar a cada (entradas)" value={config.reevalEvery} step={5} onCommit={(n) => updateConfig({ reevalEvery: n })} />
          <NumField label="Quedas para suspender" value={config.fallingToSuspend} step={1} onCommit={(n) => updateConfig({ fallingToSuspend: n })} />
          <NumField label="Suspensão: entradas mínimas" value={config.suspendMinEntries} step={5} onCommit={(n) => updateConfig({ suspendMinEntries: n })} />
          <NumField label="Suspensão: queda (pts)" value={config.suspendDropPts} step={1} onCommit={(n) => updateConfig({ suspendDropPts: n })} />
        </section>

        <button
          type="button"
          onClick={restore}
          className="self-start text-[11px] px-2.5 py-1 rounded-md border border-[#2e3a52] text-[#c3ccdb] hover:border-indigo-500/60 hover:text-[#eef2f8]"
        >
          Restaurar padrões
        </button>
      </div>
    </details>
  );
}
