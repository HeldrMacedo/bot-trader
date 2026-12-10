"use client";

import { contractLabel } from '../../../services/patternLab/contracts';
import { formatCents } from '../../../services/patternLab/cost';
import type { LabView } from '../../../services/patternLab/PatternLabEngine';
import HelpTip from '../../components/HelpTip';
import { contractTone, fmtPct, fmtPts, fmtRatio } from './labFormat';

const comma = (n: number, d: number) => n.toFixed(d).replace('.', ',');

/** Ranking de menor custo (9B): onde a casa cobra menos por $1, independentemente de padrões. */
export default function CostTab({ view, maxGales }: { view: LabView; maxGales: number }) {
  const rows = view.cost;
  const best = rows.find(r => r.costPer1 !== null) ?? null;

  return (
    <div className="flex flex-col gap-3">
      <div data-testid="cost-best" className="bg-[#131925] border border-green-500/30 rounded-xl px-4 py-3 text-sm text-[#eef2f8]">
        {best
          ? <>
              <span className="text-[11px] uppercase tracking-wider text-green-300 font-bold">Menor custo agora</span>
              {` ${best.sym} · ${contractLabel(best.key)} · ${formatCents(best.costPer1)} por $1`}
            </>
          : <span className="text-[#8593aa]">Sem payout disponível: conecte a conta Deriv para calcular o custo de cada contrato.</span>}
      </div>
      <p className="text-[11px] text-[#8593aa]">
        Custo por $1 = taxa teórica × payout − (1 − taxa teórica). É o quanto a casa cobra, em média, a cada $1 apostado,
        e vale para qualquer padrão. Padrão nenhum muda esse custo.
      </p>
      <div className="overflow-x-auto bg-[#131925] border border-[#222c3f] rounded-xl">
        <table data-testid="cost-table" className="w-full text-[11px] border-collapse">
          <thead>
            <tr className="text-[#8593aa] border-b border-[#222c3f] text-[9px] uppercase tracking-wider">
              <th className="px-2 py-1.5 text-left">#</th>
              <th className="px-2 py-1.5 text-left">Volatilidade</th>
              <th className="px-2 py-1.5 text-left">Contrato</th>
              <th className="px-2 py-1.5 text-right">Teórica</th>
              <th className="px-2 py-1.5 text-right">Medida</th>
              <th className="px-2 py-1.5 text-right">Payout</th>
              <th className="px-2 py-1.5 text-right">Empate</th>
              <th className="px-2 py-1.5 text-right"><span className="inline-flex items-center gap-1">Custo por $1<HelpTip label="Custo por $1" hint="Quanto se perde, em média, por $1 apostado com a taxa teórica do contrato. Quanto mais perto de zero, menos a casa cobra." idPrefix="lab-cost" /></span></th>
              <th className="px-2 py-1.5 text-right">Margem da casa</th>
              <th className="px-2 py-1.5 text-right">{`Ciclo de gale (${maxGales})`}</th>
              <th className="px-2 py-1.5 text-left">Taxa medida</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.sym}-${r.key}`} data-testid="cost-row" data-top3={r.top3 ? 'true' : 'false'}
                className={`border-b border-[#1a2232] text-[#c3ccdb] ${r.top3 ? 'bg-green-500/5 border-l-2 border-l-green-500' : ''}`}>
                <td className="px-2 py-1.5 text-left text-[#8593aa] font-bold">{r.costPer1 === null ? '—' : i + 1}</td>
                <td className="px-2 py-1.5 text-left font-bold">{r.sym}</td>
                <td className="px-2 py-1.5 text-left"><span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${contractTone(r.key)}`}>{contractLabel(r.key)}</span></td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{fmtPct(r.theoretical)}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{fmtPct(r.measured, 2)}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{fmtRatio(r.payout)}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{fmtPct(r.breakEven)}</td>
                <td data-testid="cost-cell" className="px-2 py-1.5 text-right font-mono tabular-nums font-bold">{formatCents(r.costPer1)}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.houseMarginPts === null ? '—' : fmtPts(r.houseMarginPts)}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.galeCycleCost === null ? '—' : `${r.galeCycleCost < 0 ? '−' : '+'}$${comma(Math.abs(r.galeCycleCost), 3)}`}</td>
                <td className="px-2 py-1.5 text-left">
                  {r.diverges
                    ? <span data-testid="cost-diverges" className="text-[10px] text-amber-300 border border-amber-500/40 rounded px-1">fora do esperado</span>
                    : <span className="text-[#8593aa]">{r.n > 0 ? `n=${r.n}` : '—'}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
