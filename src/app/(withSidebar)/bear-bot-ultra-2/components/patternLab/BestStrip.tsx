"use client";

import { MARKETS } from '../../../../services/bearbot2.types';
import { contractLabel } from '../../../../services/patternLab/contracts';
import { formatCents } from '../../../../services/patternLab/cost';
import LabPatternText from './LabPatternText';
import { fmtPts } from './labFormat';
import type { LabView } from '../../../../services/patternLab/PatternLabEngine';

/**
 * Faixa "MELHORES PADRÕES AGORA · TOP 1 de cada volatilidade".
 * Só promove padrão APROVADO (validado fora da amostra), pela maior margem validada. Sem aprovado,
 * diz isso (e mostra a coleta) em vez de promover o ranking exploratório da janela.
 */
export default function BestStrip({ view }: { view: LabView }) {
  const bestCost = view.cost.find(r => r.costPer1 !== null) ?? null;
  return (
    <section data-testid="best-strip" className="flex flex-col gap-2">
      <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#eef2f8]">
        Melhores padrões agora <span className="font-normal normal-case tracking-normal text-[#8593aa]">· TOP 1 de cada volatilidade</span>
      </h3>
      {bestCost && (
        <p data-testid="best-cost" className="text-[11px] text-[#c3ccdb]">
          <span className="uppercase tracking-wider text-green-300 font-bold">Menor custo agora</span>
          {` ${bestCost.sym} · ${contractLabel(bestCost.key)} · ${formatCents(bestCost.costPer1)} por $1`}
        </p>
      )}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2">
        {MARKETS.map(m => {
          const v = view.syms[m.sym];
          const best = view.generated.patterns
            .filter(p => p.sym === m.sym && p.status === 'aprovado')
            .sort((a, b) => (b.validatedMargin ?? -Infinity) - (a.validatedMargin ?? -Infinity))[0] ?? null;
          return (
            <div key={m.sym} data-testid={`best-${m.sym}`} className="bg-[#131925] border border-[#222c3f] rounded-lg px-3 py-2 flex flex-col gap-1 min-h-[52px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#eef2f8]">{m.sym}</span>
                {v?.collecting && (
                  <span className="text-[10px] text-[#8593aa] font-mono">{`Coletando ${v.collecting.have}/${v.collecting.need}`}</span>
                )}
              </div>
              {best ? (
                <span className="flex flex-wrap items-center gap-1 text-[10px] text-[#c3ccdb]">
                  <LabPatternText pattern={best.pattern} />
                  <span>{contractLabel(best.key)}</span>
                  {best.validatedMargin !== null && (
                    <span className={best.validatedMargin > 0 ? 'text-green-400' : 'text-red-400'}>{`${fmtPts(best.validatedMargin * 100)} validada`}</span>
                  )}
                </span>
              ) : (
                <span className="text-[10px] text-[#8593aa]">{v?.collecting ? '—' : 'Nenhum padrão validado'}</span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
