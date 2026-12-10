"use client";

import type { PaperView } from '../../../services/patternLab/PatternLabEngine';
import HelpTip from '../../components/HelpTip';
import { fmtPct, fmtUsdSigned as unit } from './labFormat';

/** Padrões operados × entradas aleatórias na mesma frequência: mostra quanto do resultado é só sorte. */
export default function ControlTab({ paper }: { paper: PaperView }) {
  const op = paper.operated;
  const ct = paper.control;
  const all = paper.controlAll;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] text-[#8593aa]">
        O controle entra em ticks aleatórios, com a mesma frequência dos padrões e o mesmo gale, usando $1 virtual.
        Se o padrão não ganha do controle, o resultado dele não vem do padrão. Valores em $ por $1 de stake base. A comparação usa só as volatilidades × contratos que o papel operou.
        <span className="ml-1 inline-flex align-middle"><HelpTip label="Grupo de controle" hint="Sem padrão operado, o controle entra com probabilidade 1/16 por tick. Com padrão operado, usa a taxa real de entradas dele nos últimos 500 ticks. Nunca envia ordem." idPrefix="lab-control" /></span>
      </p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section data-testid="control-operated" className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-1">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#8593aa]">Padrões operados (papel)</h3>
          <p className="font-mono text-2xl font-bold text-[#eef2f8] tabular-nums">{`${fmtPct(op.hitRate)} / ${unit(op.unitPnl)}`}</p>
          <p className="text-[11px] text-[#8593aa]">{`${op.entries} entradas · ${op.wins} W`}</p>
        </section>
        <section data-testid="control-random" className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-1">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#8593aa]">Controle aleatório <span className="normal-case font-normal tracking-normal">· mesmos pares</span></h3>
          <p className="font-mono text-2xl font-bold text-[#eef2f8] tabular-nums">{`${fmtPct(ct.hitRate)} / ${unit(ct.unitPnl)}`}</p>
          <p className="text-[11px] text-[#8593aa]">
            {`${ct.entries} entradas · ${ct.wins} W · ${ct.busts} estouros`}
            {ct.discardedNoPayout > 0 && ` · ${ct.discardedNoPayout} descartadas sem payout`}
          </p>
        </section>
      </div>
      <p data-testid="control-all" className="text-[11px] text-[#8593aa]">
        {`Controle em todos os pares ativos: ${fmtPct(all.hitRate)} / ${unit(all.unitPnl)} · ${all.entries} entradas. `}
        Não compare com os padrões operados: cada contrato tem uma taxa natural diferente.
      </p>
    </div>
  );
}
