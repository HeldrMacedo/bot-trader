import { describe, it, expect } from 'vitest';
import { splitPeriods, rankDigitSequences, analyzeDigitPeriods } from '../app/services/digitLab/periods';
import type { DigitSeqStats } from '../app/services/digitLab/types';

const st = (seq: string, profit: number | null, cycles = 20, key = 'over:1'): DigitSeqStats => ({
  seq, key, cycles, directWins: cycles, recoveries: 0, doubleLosses: 0, accuracy: 1, wilson: 0.9, profit,
});

describe('splitPeriods', () => {
  it('três partes cronológicas; o resto vai para a última', () => {
    expect(splitPeriods([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toEqual([[0, 1, 2], [3, 4, 5], [6, 7, 8, 9, 10]]);
  });
});

describe('rankDigitSequences', () => {
  const total = [st('522', 50), st('587', 40), st('445', 30), st('111', 10), st('999', 60, 5)];
  const disc = [st('522', 36), st('587', 31), st('445', 6.4), st('111', -2), st('999', 9)];
  const sel = [st('522', 34), st('587', 42), st('445', 41), st('111', 9), st('999', 9)];
  const val = [st('522', 21), st('587', -17), st('445', 12), st('999', 1)];

  it('lucro ≤ 0 na Descoberta fica fora; ordem pelo lucro na Seleção; corte por ciclos mínimos', () => {
    const rows = rankDigitSequences(total, [disc, sel, val], { minCycles: 10 });
    expect(rows.map(r => r.seq)).toEqual(['587', '445', '522']);
  });

  it('etiquetas: "consistente" com os três positivos; "caiu na validação" no caso 587', () => {
    const rows = rankDigitSequences(total, [disc, sel, val], { minCycles: 10 });
    const by = (s: string) => rows.find(r => r.seq === s)!;
    expect(by('522')).toMatchObject({ consistent: true, fellInValidation: false });
    expect(by('587')).toMatchObject({ consistent: false, fellInValidation: true });
    expect(by('587').validation?.profit).toBe(-17);
  });

  it('sem lucro (payout ausente) nada é ranqueado', () => {
    expect(rankDigitSequences([st('522', null)], [[st('522', null)], [st('522', null)], [st('522', null)]], { minCycles: 1 })).toEqual([]);
  });
});

describe('analyzeDigitPeriods', () => {
  const OPTS = { payoutFor: () => 0.2, recoveryMult: 2, minCycles: 1 };

  it('um ciclo não atravessa a fronteira entre períodos', () => {
    // períodos de 3: [9,9,9] [5,2,2] [7,7,7]; 522 fecha no fim da Seleção e a entrada cairia na Validação
    const a = analyzeDigitPeriods([9, 9, 9, 5, 2, 2, 7, 7, 7], ['over:1'], OPTS);
    const total = a.total.find(r => r.seq === '522');
    expect(total?.cycles).toBe(1); // no histórico inteiro conta
    expect(a.periods[1].find(r => r.seq === '522')).toBeUndefined();
  });

  it('histórico curto devolve vazio sem lançar', () => {
    expect(analyzeDigitPeriods([], ['over:1'], OPTS)).toMatchObject({ total: [], rows: [] });
    expect(analyzeDigitPeriods([1, 2, 3, 4, 5], ['over:1'], OPTS).rows).toEqual([]);
  });
});
