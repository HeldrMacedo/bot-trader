"use client";

import { useState } from 'react';
import { MARKETS } from '../../../../../services/bearbot2.types';
import { contractLabel } from '../../../../../services/patternLab/contracts';
import type { DigitLabView } from '../../../../../services/digitLab/DigitLabAnalyzer';
import type { DigitRankRow } from '../../../../../services/digitLab/types';
import type { LabConfig } from '../../../../../services/patternLab/types';
import { fmtPct, fmtUsdSigned } from '../labFormat';
import NumField from '../NumField';

interface Props {
  config: LabConfig;
  updateConfig: (partial: Partial<LabConfig>) => void;
  getDigitView: (sym: string, force?: boolean) => DigitLabView | null;
}

const SELECT = 'bg-[#0e131d] border border-[#222c3f] rounded-md px-2 py-1 text-xs font-semibold text-[#eef2f8]';
const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const money = (v: number | null | undefined) => (v === null || v === undefined ? '—' : fmtUsdSigned(v));
const tone = (v: number | null | undefined) => (v === null || v === undefined ? 'text-[#8593aa]' : v >= 0 ? 'text-emerald-300' : 'text-red-300');
const rid = (r: DigitRankRow) => `${r.seq}-${r.key}`;

function Tags({ r }: { r: DigitRankRow }) {
  return (
    <span className="flex gap-1">
      {r.consistent && <span className="text-[10px] px-1.5 py-0.5 rounded border border-emerald-500/40 text-emerald-200">consistente</span>}
      {r.fellInValidation && <span className="text-[10px] px-1.5 py-0.5 rounded border border-red-500/40 text-red-200">caiu na validação</span>}
    </span>
  );
}

function SeqCard({ r }: { r: DigitRankRow }) {
  return (
    <div data-testid={`digit-card-${rid(r)}`} className="flex flex-col gap-2 border-b border-[#222c3f] pb-3 last:border-b-0">
      <div className="flex items-center gap-2">
        {r.seq.split('').map((d, i) => (
          <span key={i} data-testid="digit-chip" className="w-9 h-9 flex items-center justify-center rounded-lg bg-teal-700 text-white text-lg font-bold">{d}</span>
        ))}
        <span aria-hidden="true" className="text-[#8593aa]">→</span>
        <span className="text-sm font-bold text-[#eef2f8]">{contractLabel(r.key)}</span>
        <span className="ml-auto"><Tags r={r} /></span>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div>
          <div className="text-[#8593aa]">Assertividade por ciclo</div>
          <div className="text-lg font-bold text-[#eef2f8]">{fmtPct(r.total.accuracy, 2)}</div>
          <div className="text-[11px] text-[#8593aa]">{`${thousands(r.total.cycles)} ciclos analisados · Wilson ${fmtPct(r.total.wilson, 1)}`}</div>
        </div>
        <div>
          <div className="text-[#8593aa]">Lucro histórico simulado</div>
          <div className={`text-lg font-bold ${tone(r.total.profit)}`}>{money(r.total.profit)}</div>
          <div className="text-[11px] text-[#8593aa]">{`Validação: ${money(r.validation?.profit)}`}</div>
        </div>
      </div>
    </div>
  );
}

const PERIODS: Array<{ id: 'descoberta' | 'selecao' | 'validacao'; label: string; pick: (r: DigitRankRow) => number | null; color: string }> = [
  { id: 'descoberta', label: 'Descoberta', pick: r => r.discovery?.profit ?? null, color: 'bg-sky-500' },
  { id: 'selecao', label: 'Seleção', pick: r => r.selection?.profit ?? null, color: 'bg-blue-300' },
  { id: 'validacao', label: 'Validação', pick: r => r.validation?.profit ?? null, color: 'bg-emerald-400' },
];

function Consistency({ rows }: { rows: DigitRankRow[] }) {
  const max = Math.max(1e-9, ...rows.flatMap(r => PERIODS.map(p => Math.abs(p.pick(r) ?? 0))));
  return (
    <div className="flex flex-col gap-4">
      {rows.map(r => (
        <div key={rid(r)} data-testid={`digit-consistency-${rid(r)}`} className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#eef2f8]">
            {`${r.seq} → ${contractLabel(r.key)}`} <Tags r={r} />
          </div>
          {PERIODS.map(p => {
            const v = p.pick(r);
            const w = (Math.abs(v ?? 0) / max) * 50;
            const neg = (v ?? 0) < 0;
            return (
              <div key={p.id} className="grid grid-cols-[90px_1fr_80px] items-center gap-2 text-[11px] text-[#c3ccdb]">
                <span>{p.label}</span>
                <span className="relative h-2 rounded bg-[#222c3f]">
                  <span
                    data-testid={`bar-${rid(r)}-${p.id}`}
                    data-negative={String(neg)}
                    className={`absolute top-0 h-2 rounded ${neg ? 'bg-red-400' : p.color}`}
                    style={neg ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }}
                  />
                </span>
                <span className={`text-right font-mono ${tone(v)}`}>{money(v)}</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Modo de análise por dígitos (plano 2026-12-10): sequências de 3 dígitos → contrato, só análise. */
export default function DigitModePanel({ config, updateConfig, getDigitView }: Props) {
  const [sym, setSym] = useState(MARKETS[0].sym);
  const [, setNonce] = useState(0);
  const v = getDigitView(sym);

  return (
    <div data-testid="digit-mode" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs text-[#8593aa]">
          Volatilidade
          <select aria-label="Volatilidade" value={sym} onChange={(e) => setSym(e.target.value)} className={SELECT}>
            {MARKETS.map(m => <option key={m.sym} value={m.sym}>{m.nm}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => { getDigitView(sym, true); setNonce(n => n + 1); }} className="ml-auto px-3 py-1.5 rounded-md border border-indigo-500/60 text-xs font-semibold text-[#eef2f8]">
          Analisar agora
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 bg-[#131925] border border-[#222c3f] rounded-xl p-3">
        <NumField label="Ciclos mínimos" value={config.digitMinCycles} step={1} onCommit={(n) => updateConfig({ digitMinCycles: n })} />
        <NumField label="Recalcular a cada (ticks)" value={config.digitRecalcEvery} step={50} onCommit={(n) => updateConfig({ digitRecalcEvery: n })} />
        <NumField label="Multiplicador da recuperação" value={config.digitRecoveryMult} step={0.1} onCommit={(n) => updateConfig({ digitRecoveryMult: n })} />
        <NumField label="Payout fixo % (0 = real)" value={config.digitPayout === null ? 0 : +(config.digitPayout * 100).toFixed(2)} step={1} onCommit={(n) => updateConfig({ digitPayout: n > 0 ? n / 100 : null })} />
      </div>

      {!v ? (
        <p className="text-sm text-[#8593aa]">Carregando o histórico…</p>
      ) : (
        <>
          <p data-testid="digit-sample" className="text-[11px] text-yellow-200 bg-yellow-500/10 border border-yellow-500/30 rounded px-3 py-2">
            {`Amostra: ${thousands(v.ticks)} ticks. Cada sequência de 3 dígitos aparece cerca de uma vez a cada 1.000 ticks: perto de ${v.expectedCyclesPerSeq} ciclos por sequência. Amostra pequena favorece resultado de sorte; o que vale é a Validação, fora da amostra. O histórico é dividido em três partes iguais (Descoberta, Seleção, Validação).`}
          </p>
          {v.reason && <p data-testid="digit-reason" className="text-sm text-red-300">{v.reason}</p>}

          <section className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
            <h3 className="text-sm font-bold text-[#eef2f8]">Padrões que apresentaram resultados interessantes</h3>
            {v.interesting.length ? v.interesting.map(r => <SeqCard key={rid(r)} r={r} />)
              : <p className="text-xs text-[#8593aa]">Nenhuma sequência com lucro na Validação.</p>}
          </section>

          <section className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-2">
            <h3 className="text-sm font-bold text-[#eef2f8]">Outros padrões lucrativos na amostra</h3>
            <table data-testid="digit-others" className="w-full text-xs">
              <thead className="text-[#8593aa]">
                <tr><th className="text-left py-1">Padrão</th><th className="text-left">Contrato</th><th className="text-right">Assertividade por ciclo</th><th className="text-right">Lucro simulado</th></tr>
              </thead>
              <tbody>
                {v.others.map(r => (
                  <tr key={rid(r)} className="border-t border-[#222c3f] text-[#c3ccdb]">
                    <td className="py-1 font-mono">{r.seq}</td>
                    <td>{contractLabel(r.key)}</td>
                    <td className="text-right font-mono">{fmtPct(r.total.accuracy, 2)}</td>
                    <td className={`text-right font-mono ${tone(r.total.profit)}`}>{money(r.total.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-2">
            <h3 className="text-sm font-bold text-[#eef2f8]">Consistência financeira</h3>
            <Consistency rows={v.rows.slice(0, 5)} />
            <p className="text-[11px] text-[#8593aa]">A ordem é a da Seleção. Uma sequência bem colocada antes da Validação pode dar prejuízo nela: não escolha só pela assertividade histórica.</p>
          </section>

          <p data-testid="digit-footer" className="text-[11px] text-[#8593aa]">
            {`Simulação com entrada inicial de US$ 1 e recuperação de US$ ${v.recoveryMult.toFixed(1).replace('.', ',')} (multiplicador ${String(v.recoveryMult).replace('.', ',')}); `
              + (v.payoutSource === 'fixo'
                ? `pagamento líquido fixo de ${String(+((Object.values(v.payouts)[0] ?? 0) * 100).toFixed(2)).replace('.', ',')}%.`
                : `pagamento líquido real de cada contrato (${Object.entries(v.payouts).map(([k, p]) => `${contractLabel(k)} ${p === null ? 'sem payout' : fmtPct(p, 1)}`).join(', ')}).`)}
          </p>
        </>
      )}
    </div>
  );
}
