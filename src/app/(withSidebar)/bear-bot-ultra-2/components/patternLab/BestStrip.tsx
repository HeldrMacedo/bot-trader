"use client";

import { MARKETS } from '../../../../services/bearbot2.types';
import type { LabView } from '../../../../services/patternLab/PatternLabEngine';

/**
 * Faixa "MELHORES PADRÕES AGORA · TOP 1 de cada volatilidade".
 * Fase 1: ainda não existe padrão validado fora da amostra, então a faixa diz isso
 * (e mostra a coleta) em vez de promover o ranking exploratório da janela.
 */
export default function BestStrip({ view }: { view: LabView }) {
  return (
    <section data-testid="best-strip" className="flex flex-col gap-2">
      <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#eef2f8]">
        Melhores padrões agora <span className="font-normal normal-case tracking-normal text-[#8593aa]">· TOP 1 de cada volatilidade</span>
      </h3>
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2">
        {MARKETS.map(m => {
          const v = view.syms[m.sym];
          return (
            <div key={m.sym} data-testid={`best-${m.sym}`} className="bg-[#131925] border border-[#222c3f] rounded-lg px-3 py-2 flex flex-col gap-1 min-h-[52px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#eef2f8]">{m.sym}</span>
                {v?.collecting && (
                  <span className="text-[10px] text-[#8593aa] font-mono">{`Coletando ${v.collecting.have}/${v.collecting.need}`}</span>
                )}
              </div>
              <span className="text-[10px] text-[#8593aa]">{v?.collecting ? '—' : 'Nenhum padrão validado'}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
