"use client";

import { contractLabel } from '../../../../services/patternLab/contracts';
import { formatPattern } from '../../../../services/patternLab/patternMath';
import { compareWindowRows, type SymView } from '../../../../services/patternLab/PatternLabEngine';
import type { LabConfig } from '../../../../services/patternLab/types';
import HelpTip from '../HelpTip';
import LabPatternText from './LabPatternText';
import { LAB_HINTS, type LabHintKey } from './labHints';
import { contractTone, fmtCents, fmtEntries, fmtPct, fmtPts } from './labFormat';

interface Props {
  sym: string;
  name: string;
  view: SymView;
  config: LabConfig;
}

const COLUMNS: Array<{ label: string; hint: LabHintKey | null; tipLabel?: string }> = [
  { label: '#', hint: null },
  { label: 'Contrato', hint: null },
  { label: 'Padrão', hint: 'formando', tipLabel: 'Padrão' },
  { label: 'Tam.', hint: null },
  { label: 'Origem', hint: null },
  { label: 'Ocorr.', hint: 'ocorrencias', tipLabel: 'Ocorrências' },
  { label: 'Bruta', hint: 'bruta' },
  { label: 'Segura', hint: 'segura' },
  { label: 'Vantagem', hint: 'vantagem' },
  { label: 'Margem', hint: 'margem' },
  { label: 'Expectativa/$1', hint: 'expectativa', tipLabel: 'Expectativa por $1' },
  { label: 'Loss máx.', hint: 'lossMax', tipLabel: 'Loss máximo' },
  { label: 'Estouros', hint: 'estouros' },
  { label: 'Entradas p/ provar', hint: 'entradas', tipLabel: 'Entradas necessárias' },
];

export default function VolatilityCard({ sym, name, view, config }: Props) {
  const rows = [...view.windowPatterns].sort(compareWindowRows).slice(0, config.topN);
  const forming = view.windowPatterns.some(r => r.forming);

  return (
    <section data-testid={`vol-card-${sym}`} className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
      <header className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-[#eef2f8]">{name}</h3>
        <div className="flex items-center gap-2">
          {forming && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded border border-amber-500/50 bg-amber-500/15 text-amber-300 animate-pulse">PADRÃO FORMANDO</span>
          )}
          <span className="text-[10px] text-[#8593aa] font-mono">{view.historyCount} ticks</span>
        </div>
      </header>

      {view.collecting ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-[#8593aa]">{`Coletando ${view.collecting.have}/${view.collecting.need}`}</p>
          <div className="h-1.5 rounded bg-[#0e131d] overflow-hidden">
            <div className="h-full bg-indigo-500" style={{ width: `${Math.min(100, (view.collecting.have / view.collecting.need) * 100)}%` }} />
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {view.contracts.map(c => (
              <div key={c.key} data-testid={`contract-line-${c.key}`} className="bg-[#0e131d] border border-[#222c3f] rounded-lg px-3 py-2 flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#c3ccdb]">
                  <span className={`px-1.5 py-0.5 rounded border font-bold ${contractTone(c.key)}`}>{contractLabel(c.key)}</span>
                  <span className="flex items-center gap-1">Natural {fmtPct(c.naturalRate)} <HelpTip label="Taxa natural" hint={LAB_HINTS.taxaNatural} idPrefix={`lab-${sym}-${c.key}`} /></span>
                  <span className="flex items-center gap-1">
                    {c.payout === null ? <span className="text-yellow-400">payout indisponível</span> : <>Payout {fmtPct(c.payout)}</>}
                    <HelpTip label="Payout" hint={LAB_HINTS.payout} idPrefix={`lab-${sym}-${c.key}`} />
                  </span>
                  <span className="flex items-center gap-1">Empate {fmtPct(c.breakEven)} <HelpTip label="Empate" hint={LAB_HINTS.empate} idPrefix={`lab-${sym}-${c.key}`} /></span>
                  <span className="text-[#8593aa]">maior L cru: {c.maxRawLossRun}</span>
                </div>
                <div className="flex items-center gap-1">
                  <span data-testid="tape" className="font-mono text-[11px] tracking-[0.15em] break-all">
                    {c.tape.split('').map((ch, i) => (
                      <span key={i} className={ch === 'W' ? 'text-green-400' : 'text-red-400'}>{ch}</span>
                    ))}
                  </span>
                  <HelpTip label="Fita W/L" hint={LAB_HINTS.fita} idPrefix={`lab-${sym}-${c.key}`} />
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8593aa]">
            <span className="px-1.5 py-0.5 rounded border border-[#2e3a52] bg-[#0e131d]">
              {`Exploratório · janela de ${config.windowSize} dígitos — margem estimada (não validada)`}
            </span>
            <span className="flex items-center gap-1">
              <HelpTip label="Dentro × fora da amostra" hint={LAB_HINTS.amostra} idPrefix={`lab-${sym}`} wide />
            </span>
          </div>

          {rows.length === 0 ? (
            <p className="text-xs text-[#8593aa]">Nenhum padrão com ocorrências suficientes na janela.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] text-right border-collapse">
                <thead>
                  <tr className="text-[#8593aa] border-b border-[#222c3f]">
                    {COLUMNS.map(col => (
                      <th key={col.label} className="px-2 py-1 font-semibold whitespace-nowrap text-right first:text-left">
                        <span className="inline-flex items-center gap-1">
                          {col.label}
                          {col.hint && <HelpTip label={col.tipLabel ?? col.label} hint={LAB_HINTS[col.hint]} idPrefix={`lab-${sym}-col`} />}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={`${r.key}-${r.pattern}`} data-testid="pattern-row" className="border-b border-[#1a2232] text-[#c3ccdb]">
                      <td className="px-2 py-1 text-left text-[#8593aa]">{i + 1}</td>
                      <td className="px-2 py-1"><span className={`px-1.5 py-0.5 rounded border ${contractTone(r.key)}`}>{contractLabel(r.key)}</span></td>
                      <td className="px-2 py-1" title={formatPattern(r.pattern)}>
                        <LabPatternText pattern={r.pattern} />{r.forming && <span className="ml-1 text-amber-300">●</span>}
                      </td>
                      <td className="px-2 py-1">{r.pattern.length}</td>
                      <td className="px-2 py-1 text-[#8593aa]">[janela]</td>
                      <td className="px-2 py-1">{r.stats.occurrences}</td>
                      <td className="px-2 py-1">{fmtPct(r.stats.rawAccuracy)}</td>
                      <td className="px-2 py-1">{fmtPct(r.stats.wilson)}</td>
                      <td className="px-2 py-1">{fmtPts(r.stats.advantagePts)}</td>
                      <td data-testid="cell-margin" className="px-2 py-1 text-[#8593aa]">{r.stats.margin === null ? '—' : fmtPts(r.stats.margin * 100)}</td>
                      <td className="px-2 py-1 text-[#8593aa]">{fmtCents(r.stats.expectationPer1)}</td>
                      <td className="px-2 py-1">{r.stats.maxLossStreak}</td>
                      <td className="px-2 py-1">{r.stats.galeBusts}</td>
                      <td className="px-2 py-1 text-[#8593aa]">{fmtEntries(r.stats.requiredEntries)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
