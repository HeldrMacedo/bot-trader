import { outcomeOf } from '../patternLab/contracts';
import { wilsonLowerBound } from '../patternLab/stats';
import type { DigitSeqStats, ScanOptions } from './types';

/** Ticks novos depois do resultado antes de a sequência poder disparar de novo (regra do operador, L = 3). */
const GAP = 3;

/**
 * Varre um trecho de dígitos para as 1.000 sequências de 3 dígitos × contratos com o gale do W/L
 * (spec dígitos 4.1). A sequência forma no tick `i`; a entrada sai nessa formação e o resultado é o
 * dígito de `i+1`. WIN fecha o ciclo; LOSS sobe um nível e espera a próxima formação; LOSS no
 * `maxGales` é estouro. Depois do resultado a sequência precisa de 3 ticks novos (formação em
 * `i ≥ resultado + 3`). Ciclo aberto no fim do trecho não conta. O(ticks × contratos).
 */
export function scanDigitSequences(digits: number[], keys: string[], opts: ScanOptions): DigitSeqStats[] {
  const n = digits.length;
  const z = opts.z ?? 1.96;
  const out: DigitSeqStats[] = [];
  for (const key of keys) {
    const cycles = new Int32Array(1000), entries = new Int32Array(1000), wins = new Int32Array(1000), busts = new Int32Array(1000);
    const profit = new Float64Array(1000);
    // ciclo aberto: só entra nos totais quando fecha
    const level = new Int32Array(1000), oEntries = new Int32Array(1000), oWins = new Int32Array(1000);
    const oProfit = new Float64Array(1000);
    const nextOk = new Int32Array(1000);
    const win = Array.from({ length: 10 }, (_, d) => outcomeOf(d, key));
    const payout = opts.payoutFor(key);
    const valid = payout !== null && Number.isFinite(payout) && payout > 0;
    // stake e lucro de cada nível em centavos, como o papel: fração de centavo não pode virar "lucro > 0"
    const stakes = Array.from({ length: opts.maxGales + 1 }, (_, k) => +Math.pow(opts.galeMult, k).toFixed(2));
    const gains = stakes.map(s => (valid ? +(s * payout!).toFixed(2) : 0));
    for (let i = 2; i + 1 < n; i++) {
      const s = digits[i - 2] * 100 + digits[i - 1] * 10 + digits[i];
      if (i < nextOk[s]) continue;
      const k = level[s];
      const w = win[digits[i + 1]];
      oEntries[s]++;
      if (w) { oWins[s]++; oProfit[s] += gains[k]; } else oProfit[s] -= stakes[k];
      nextOk[s] = i + 1 + GAP;
      if (w || k >= opts.maxGales) {
        cycles[s]++;
        if (!w) busts[s]++;
        entries[s] += oEntries[s]; wins[s] += oWins[s];
        profit[s] += oProfit[s];
        level[s] = 0; oEntries[s] = 0; oWins[s] = 0; oProfit[s] = 0;
      } else {
        level[s] = k + 1;
      }
    }
    for (let s = 0; s < 1000; s++) {
      if (!cycles[s]) continue;
      const e = entries[s];
      out.push({
        seq: String(s).padStart(3, '0'), key, cycles: cycles[s], entries: e, wins: wins[s], busts: busts[s],
        accuracy: e ? wins[s] / e : null,
        wilson: e ? wilsonLowerBound(wins[s], e, z) : null,
        // a soma volta a centavos: tira o ruído de ponto flutuante (e o -0)
        profit: valid ? Math.round(profit[s] * 100) / 100 || 0 : null,
      });
    }
  }
  return out;
}
