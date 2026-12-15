'use client';

import { contractLabel } from '../../../../services/patternLab/contracts';
import { DIGIT_REAL_NEEDS_APPROVED, type DigitSymView, type PaperView, type VirtualLossItem } from '../../../../services/patternLab/PatternLabEngine';
import HelpTip from '../../../components/HelpTip';
import { LAB_HINTS } from '../labHints';
import { STATUS, contractTone, fmtPct, fmtUsdSigned } from '../labFormat';

interface Props {
  sym: string;
  digit: DigitSymView;
  paper: PaperView;
  vlItems: VirtualLossItem[];
  vlOn: boolean;
  /** Modo vigente: o texto do botão diz onde a próxima formação vai operar. */
  mode: 'PAPEL' | 'REAL';
  /** Ids que podem operar no REAL (APROVADO com margem validada > 0). */
  approved: Set<string>;
  onOperate(key: string, pattern: string): void;
}

const money = (n: number | null) => (n === null ? '—' : fmtUsdSigned(n));
const tone = (n: number | null) => (n === null ? 'text-[#8593aa]' : n > 0 ? 'text-green-400' : 'text-red-400');

/** Padrões de dígito do livro de uma volatilidade (spec dígitos 6). */
export default function DigitPatternTable({ sym, digit, paper, vlItems, vlOn, mode, approved, onOperate }: Props) {
  if (!digit.patterns.length) return <p className="text-xs text-[#8593aa]">{digit.reason}</p>;
  const sel = paper.selection;
  const verb = mode === 'REAL' ? 'Operar em real' : 'Operar em papel';
  const paperBy = new Map(paper.byPattern.filter(p => p.sym === sym).map(p => [`${p.key}|${p.pattern}`, p]));
  const vlBy = new Map(vlItems.filter(v => v.sym === sym).map(v => [`${v.key}|${v.pattern}`, v]));
  const th = 'px-2 py-1.5 text-[9px] uppercase tracking-wider font-semibold whitespace-nowrap';
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px] border-collapse">
        <thead>
          <tr className="text-[#8593aa] border-b border-[#222c3f]">
            <th className={`${th} text-left`}>Ação</th>
            <th className={`${th} text-left`}>Contrato</th>
            <th className={`${th} text-left`}><span className="inline-flex items-center gap-1">Sequência<HelpTip label="Sequência" hint={LAB_HINTS.sequenciaDigito} idPrefix={`lab-${sym}-dig`} /></span></th>
            <th className={`${th} text-left`}>Status</th>
            <th className={`${th} text-right`}>Ciclos</th>
            <th className={`${th} text-right`}><span className="inline-flex items-center gap-1">Lucro D / S / V<HelpTip label="Lucro D / S / V" hint={LAB_HINTS.lucroPeriodos} idPrefix={`lab-${sym}-dig`} /></span></th>
            <th className={`${th} text-right`}>Validação</th>
            {vlOn && <th className={`${th} text-right`}>Loss virtual</th>}
            <th className={`${th} text-right`}>Resultado papel</th>
          </tr>
        </thead>
        <tbody>
          {digit.patterns.map(r => {
            const operating = sel && sel.sym === sym && sel.key === r.key && sel.pattern === r.seq;
            const p = paperBy.get(`${r.key}|${r.seq}`);
            const vl = vlBy.get(`${r.key}|${r.seq}`);
            const barred = mode === 'REAL' && !approved.has(r.id);
            return (
              <tr key={r.id} data-testid="digit-row" className="border-b border-[#1a2232] text-[#c3ccdb]">
                <td className="px-2 py-1.5 text-left whitespace-nowrap">
                  {operating ? <span className="text-[10px] font-bold text-green-300">● operando</span> : (
                    <button type="button" aria-label={`${barred ? 'Não aprovada para o real:' : verb} ${contractLabel(r.key)} ${r.seq}`}
                      disabled={barred} title={barred ? DIGIT_REAL_NEEDS_APPROVED : undefined} onClick={() => onOperate(r.key, r.seq)}
                      className="text-[10px] px-2 py-0.5 rounded border border-[#2e3a52] text-[#c3ccdb] enabled:hover:border-indigo-500/60 enabled:hover:text-[#eef2f8] disabled:opacity-50">
                      {barred ? 'Não aprovada' : verb}
                    </button>
                  )}
                </td>
                <td className="px-2 py-1.5 text-left"><span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${contractTone(r.key)}`}>{contractLabel(r.key)}</span></td>
                <td className="px-2 py-1.5 text-left font-mono font-bold tracking-widest">{r.seq}{r.forming && <span className="ml-1 text-amber-300">●</span>}</td>
                <td className="px-2 py-1.5 text-left"><span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span></td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.cycles ?? '—'}</td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                  {r.profit.map((x, i) => <span key={i} className={tone(x)}>{i ? ' / ' : ''}{money(x)}</span>)}
                </td>
                <td className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{`${r.validationEntries} · ${fmtPct(r.validatedAccuracy)}`}</td>
                {vlOn && <td className="px-2 py-1.5 text-right font-mono tabular-nums">{vl ? `${vl.count}/${vl.need}` : '—'}</td>}
                <td className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${!p ? 'text-[#8593aa]' : p.pnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                  {p ? `${p.entries} · ${fmtUsdSigned(p.pnl)}` : '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
