import { scanDigitSequences } from './scan';
import type { DigitRankRow, DigitSeqStats, ScanOptions } from './types';

/** Divide em `parts` trechos cronológicos de mesmo tamanho; o resto vai para o último (DG6). */
export function splitPeriods(digits: number[], parts = 3): number[][] {
  const size = Math.floor(digits.length / parts);
  const out: number[][] = [];
  for (let p = 0; p < parts; p++) out.push(digits.slice(p * size, p === parts - 1 ? digits.length : (p + 1) * size));
  return out;
}

const idx = (list: DigitSeqStats[]) => new Map(list.map(r => [`${r.seq}|${r.key}`, r]));
const pos = (r: DigitSeqStats | null | undefined) => (r?.profit ?? null) !== null && r!.profit! > 0;

/**
 * Ranking pela Seleção (plano 2026-12-10): entra só quem tem `minCycles` ciclos no histórico inteiro
 * e lucro > 0 na Descoberta; a ordem é o lucro na Seleção; a Validação, fora da amostra, é o resultado
 * decisivo mostrado na tela. Sem lucro (sem payout) nada é ranqueado.
 */
export function rankDigitSequences(
  total: DigitSeqStats[],
  periods: [DigitSeqStats[], DigitSeqStats[], DigitSeqStats[]],
  opts: { minCycles: number },
): DigitRankRow[] {
  const [d, s, v] = periods.map(idx);
  const rows: DigitRankRow[] = [];
  for (const t of total) {
    if (t.cycles < opts.minCycles || t.profit === null) continue;
    const k = `${t.seq}|${t.key}`;
    const discovery = d.get(k) ?? null;
    if (!pos(discovery)) continue;
    const selection = s.get(k) ?? null;
    const validation = v.get(k) ?? null;
    rows.push({
      seq: t.seq, key: t.key, total: t, discovery, selection, validation,
      consistent: pos(discovery) && pos(selection) && pos(validation),
      fellInValidation: pos(selection) && (validation?.profit ?? 0) < 0,
    });
  }
  return rows.sort((a, b) => (b.selection?.profit ?? -Infinity) - (a.selection?.profit ?? -Infinity));
}

export interface DigitPeriodAnalysis {
  total: DigitSeqStats[];
  periods: [DigitSeqStats[], DigitSeqStats[], DigitSeqStats[]];
  rows: DigitRankRow[];
  /** Ticks de cada período. */
  periodTicks: [number, number, number];
}

/** Histórico inteiro + três períodos varridos em separado (um ciclo não atravessa a fronteira). */
export function analyzeDigitPeriods(digits: number[], keys: string[], opts: ScanOptions & { minCycles: number }): DigitPeriodAnalysis {
  const parts = splitPeriods(digits, 3);
  const total = scanDigitSequences(digits, keys, opts);
  const periods = parts.map(p => scanDigitSequences(p, keys, opts)) as [DigitSeqStats[], DigitSeqStats[], DigitSeqStats[]];
  return {
    total, periods,
    rows: rankDigitSequences(total, periods, { minCycles: opts.minCycles }),
    periodTicks: [parts[0].length, parts[1].length, parts[2].length],
  };
}
