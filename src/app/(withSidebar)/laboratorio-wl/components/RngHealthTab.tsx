"use client";

import { MARKETS } from '../../../services/bearbot2.types';
import { contractLabel } from '../../../services/patternLab/contracts';
import { RNG_MIN_SAMPLE, type RngHealth } from '../../../services/patternLab/rngHealth';
import HelpTip from '../../components/HelpTip';
import { LAB_HINTS } from './labHints';
import { fmtPct } from './labFormat';

interface Props {
  getRngHealth: (sym: string) => RngHealth | null;
  /** Para recalcular quando chegam ticks (a view muda a cada atualização). */
  version: unknown;
}

const comma = (n: number, d: number) => n.toFixed(d).replace('.', ',');

function pText(p: number): string {
  return p < 0.0001 ? 'p < 0,0001' : `p = ${comma(p, 4)}`;
}

export default function RngHealthTab({ getRngHealth }: Props) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] text-[#8593aa]">
        Isto mostra se existe algum viés real para explorar. O selo acusa desvio com p &lt; 0,01; com 7 volatilidades é esperado ~1 falso alarme a cada 100 cards.
      </p>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {MARKETS.map(m => {
          const h = getRngHealth(m.sym);
          return (
            <section key={m.sym} data-testid={`rng-card-${m.sym}`} className="bg-[#131925] border border-[#222c3f] rounded-xl p-4 flex flex-col gap-3">
              <header className="flex items-center justify-between">
                <h3 className="text-sm font-bold">{m.nm}</h3>
                {h && (
                  <span
                    data-testid="rng-seal"
                    className={`text-[10px] font-bold px-2 py-0.5 rounded border ${!h.ready
                      ? 'border-[#2e3a52] text-[#8593aa]'
                      : h.deviation ? 'border-red-500/50 bg-red-500/15 text-red-300' : 'border-green-500/40 bg-green-500/10 text-green-300'}`}
                  >
                    {!h.ready ? `amostra insuficiente (${h.n}/${RNG_MIN_SAMPLE})` : h.deviation ? 'Desvio detectado (p < 0,01)' : 'Sem desvio detectável'}
                  </span>
                )}
              </header>

              {!h ? (
                <p className="text-xs text-[#8593aa]">Sem dados.</p>
              ) : (
                <>
                  <div>
                    <div className="flex items-center gap-1 text-[11px] text-[#8593aa] mb-1">
                      Frequência por dígito ({h.n} ticks) <HelpTip label="Frequência" hint={LAB_HINTS.frequencia} idPrefix={`lab-rng-${m.sym}`} />
                    </div>
                    <div className="grid grid-cols-10 gap-1 items-end h-20">
                      {h.freq.map((f, d) => (
                        <div key={d} className="flex flex-col items-center justify-end h-full gap-0.5">
                          <div
                            data-testid="digit-bar"
                            title={`${d}: ${fmtPct(f)}`}
                            className="w-full rounded-t bg-indigo-500/70"
                            style={{ height: `${Math.min(100, (f / 0.2) * 100)}%` }}
                          />
                          <span className="text-[9px] text-[#8593aa] font-mono">{d}</span>
                        </div>
                      ))}
                    </div>
                    <div className="text-[9px] text-[#8593aa] mt-1">esperado: 10% por dígito</div>
                  </div>

                  <div className="text-[11px] text-[#c3ccdb] flex items-center gap-1">
                    <span>Teste qui-quadrado (9 g.l.): χ² = {comma(h.chi2, 2)} · {h.ready ? pText(h.chi2P) : '—'}</span>
                    <HelpTip label="Qui-quadrado" hint={LAB_HINTS.quiquadrado} idPrefix={`lab-rng-${m.sym}`} />
                  </div>

                  <div className="text-[11px] text-[#c3ccdb]">
                    <div className="flex items-center gap-1 text-[#8593aa] mb-1">
                      Autocorrelação lag 1 (W/L por contrato) <HelpTip label="Autocorrelação" hint={LAB_HINTS.autocorrelacao} idPrefix={`lab-rng-${m.sym}`} />
                    </div>
                    {Object.entries(h.autocorr).map(([key, a]) => (
                      <div key={key} className="font-mono flex gap-2">
                        <span className="w-16">{contractLabel(key)}</span>
                        <span>r = {comma(a.r, 3)}</span>
                        <span className="text-[#8593aa]">{h.ready ? pText(a.p) : '—'}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
