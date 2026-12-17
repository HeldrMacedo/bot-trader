import { describe, it, expect } from 'vitest';
import { scanDigitSequences } from '../app/services/digitLab/scan';
import { wilsonLowerBound } from '../app/services/patternLab/stats';

// over:1 → WIN com dígito > 1. Gale: stake do nível k = 2^k; maxGales 1 (entrada + 1 gale).
const OPTS = { payoutFor: () => 0.2, galeMult: 2, maxGales: 1 };
const find = (rows: ReturnType<typeof scanDigitSequences>, seq: string, key = 'over:1') => rows.find(r => r.seq === seq && r.key === key);

describe('scanDigitSequences — ciclo com o gale do W/L', () => {
  it('formação seguida de WIN: ciclo de uma entrada', () => {
    const r = find(scanDigitSequences([5, 2, 2, 7], ['over:1'], OPTS), '522');
    expect(r).toMatchObject({ cycles: 1, entries: 1, wins: 1, busts: 0, accuracy: 1 });
    expect(r!.profit).toBeCloseTo(0.2, 10);
  });

  it('LOSS espera a sequência se formar de novo; WIN no gale fecha o ciclo', () => {
    // 522 em i=2 (LOSS no 0); forma de novo em i=7 (≥ i+4); WIN no 7 com stake 2
    const r = find(scanDigitSequences([5, 2, 2, 0, 9, 5, 2, 2, 7], ['over:1'], OPTS), '522');
    expect(r).toMatchObject({ cycles: 1, entries: 2, wins: 1, busts: 0 });
    expect(r!.profit).toBeCloseTo(2 * 0.2 - 1, 10);
  });

  it('LOSS no último gale é estouro', () => {
    const r = find(scanDigitSequences([5, 2, 2, 0, 9, 5, 2, 2, 1], ['over:1'], OPTS), '522');
    expect(r).toMatchObject({ cycles: 1, entries: 2, wins: 0, busts: 1 });
    expect(r!.profit).toBeCloseTo(-3, 10);
  });

  it('a sequência só dispara de novo depois de 3 ticks novos após o resultado', () => {
    // 222 em i=2, resultado no 3; i=3 e i=4 ainda não podem disparar
    expect(find(scanDigitSequences([2, 2, 2, 2, 2, 7], ['over:1'], OPTS), '222')?.cycles).toBe(1);
    // de novo em i=6 (= 2 + 4): dois ciclos
    expect(find(scanDigitSequences([2, 2, 2, 7, 2, 2, 2, 7], ['over:1'], OPTS), '222')?.cycles).toBe(2);
  });

  it('ciclo incompleto no fim do trecho não conta', () => {
    expect(find(scanDigitSequences([5, 2, 2], ['over:1'], OPTS), '522')).toBeUndefined();
    expect(find(scanDigitSequences([5, 2, 2, 0], ['over:1'], OPTS), '522')).toBeUndefined(); // ficou no gale
  });

  it('contratos são independentes no mesmo array', () => {
    const rows = scanDigitSequences([4, 4, 5, 9, 3], ['over:1', 'under:8'], OPTS);
    expect(find(rows, '445', 'over:1')).toMatchObject({ cycles: 1, wins: 1 }); // 9 > 1
    expect(find(rows, '445', 'under:8')).toBeUndefined();                       // 9 perde e o ciclo fica aberto
  });

  it('Wilson sobre as entradas bate com stats.ts', () => {
    const digits = [5, 2, 2, 7, 5, 2, 2, 0, 1, 5, 2, 2, 9];
    // ciclo 1: WIN; ciclo 2: LOSS (i=6) e WIN no gale (i=11)
    const r = find(scanDigitSequences(digits, ['over:1'], { ...OPTS, z: 1.96 }), '522')!;
    expect(r).toMatchObject({ cycles: 2, entries: 3, wins: 2 });
    expect(r.accuracy).toBeCloseTo(2 / 3, 10);
    expect(r.wilson).toBeCloseTo(wilsonLowerBound(2, 3, 1.96), 10);
  });

  it('sem payout: assertividade sai, lucro fica null', () => {
    const r = find(scanDigitSequences([5, 2, 2, 7], ['over:1'], { ...OPTS, payoutFor: () => null }), '522');
    expect(r).toMatchObject({ cycles: 1, accuracy: 1, profit: null });
  });

  it('empate não vira lucro por ruído de ponto flutuante nem por fração de centavo', () => {
    // (7 × 1,5 + 2) × 0,56 − 7 = 0
    const noise = [...Array.from({ length: 7 }, () => [5, 8, 7, 0, 5, 8, 7, 9]).flat(), 5, 8, 7, 9, 5, 8, 7, 9];
    expect(find(scanDigitSequences(noise, ['over:1'], { payoutFor: () => 0.56, galeMult: 1.5, maxGales: 1 }), '587')!.profit).toBe(0);
    // 2,1 × 0,4762 − 1 = 0,00002: o papel, em centavos, fecha em 0
    expect(find(scanDigitSequences([5, 8, 7, 0, 5, 8, 7, 9], ['over:1'], { payoutFor: () => 0.4762, galeMult: 2.1, maxGales: 1 }), '587')!.profit).toBe(0);
    // dois ciclos de 2,1 × 0,478 − 1 = 0,0038: o arredondamento é por entrada, não no total
    const two = [5, 8, 7, 0, 5, 8, 7, 9, 5, 8, 7, 0, 5, 8, 7, 9];
    expect(find(scanDigitSequences(two, ['over:1'], { payoutFor: () => 0.478, galeMult: 2.1, maxGales: 1 }), '587')!.profit).toBe(0);
  });

  it('sequência com zero à esquerda mantém os 3 dígitos', () => {
    expect(find(scanDigitSequences([0, 9, 0, 5], ['over:1'], OPTS), '090')).toMatchObject({ cycles: 1, wins: 1 });
  });
});
