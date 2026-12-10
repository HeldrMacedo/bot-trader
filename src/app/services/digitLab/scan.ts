import { outcomeOf } from '../patternLab/contracts';
import { wilsonLowerBound } from '../patternLab/stats';
import type { DigitSeqStats, ScanOptions } from './types';

/**
 * Varre um trecho de dígitos para todas as sequências de 3 dígitos × contratos (plano 2026-12-10).
 * Ciclo: a sequência fecha no tick `t`, a entrada sai em `t+1`; LOSS leva a uma recuperação em `t+2`
 * (DG3). WIN em `t+1` = win direto; WIN em `t+2` = recuperação; LOSS nos dois = loss duplo.
 * Por sequência × contrato os ciclos não se sobrepõem: a sequência que fecha dentro de um ciclo
 * aberto não abre outro. Ciclo sem os ticks de que precisa (fim do trecho) não conta.
 * Devolve só os pares com pelo menos um ciclo. O(ticks × contratos).
 */
export function scanDigitSequences(digits: number[], keys: string[], opts: ScanOptions): DigitSeqStats[] {
  const n = digits.length;
  const z = opts.z ?? 1.96;
  const out: DigitSeqStats[] = [];
  for (const key of keys) {
    const cycles = new Int32Array(1000);
    const direct = new Int32Array(1000);
    const rec = new Int32Array(1000);
    const dbl = new Int32Array(1000);
    const end = new Int32Array(1000).fill(-1);
    // W/L de cada dígito para este contrato, calculado uma vez (o laço roda por tick)
    const win = Array.from({ length: 10 }, (_, d) => outcomeOf(d, key));
    for (let i = 2; i < n; i++) {
      const s = digits[i - 2] * 100 + digits[i - 1] * 10 + digits[i];
      if (i <= end[s]) continue;
      if (i + 1 >= n) break;
      if (win[digits[i + 1]]) {
        cycles[s]++; direct[s]++; end[s] = i + 1;
        continue;
      }
      if (i + 2 >= n) continue; // recuperação fora do trecho: ciclo incompleto
      cycles[s]++;
      if (win[digits[i + 2]]) rec[s]++; else dbl[s]++;
      end[s] = i + 2;
    }
    const payout = opts.payoutFor(key);
    const valid = payout !== null && Number.isFinite(payout) && payout > 0;
    for (let s = 0; s < 1000; s++) {
      const c = cycles[s];
      if (!c) continue;
      const wins = direct[s] + rec[s];
      out.push({
        seq: String(s).padStart(3, '0'), key, cycles: c,
        directWins: direct[s], recoveries: rec[s], doubleLosses: dbl[s],
        accuracy: wins / c,
        wilson: wilsonLowerBound(wins, c, z),
        profit: valid
          ? direct[s] * payout! + rec[s] * (opts.recoveryMult * payout! - 1) - dbl[s] * (1 + opts.recoveryMult)
          : null,
      });
    }
  }
  return out;
}
