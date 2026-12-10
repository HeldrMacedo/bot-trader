import { describe, it, expect } from 'vitest';
import { scanDigitSequences } from '../app/services/digitLab/scan';
import { wilsonLowerBound } from '../app/services/patternLab/stats';

// over:1 → WIN com dígito > 1; under:8 → WIN com dígito < 8
const OPTS = { payoutFor: () => 0.2, recoveryMult: 2 };
const find = (rows: ReturnType<typeof scanDigitSequences>, seq: string, key = 'over:1') => rows.find(r => r.seq === seq && r.key === key);

describe('scanDigitSequences — ciclo de entrada + recuperação', () => {
  it('5 2 2 seguido de dígito > 1 é win direto em Over 1', () => {
    const r = find(scanDigitSequences([5, 2, 2, 7], ['over:1'], OPTS), '522');
    expect(r).toMatchObject({ cycles: 1, directWins: 1, recoveries: 0, doubleLosses: 0, accuracy: 1 });
    expect(r!.profit).toBeCloseTo(0.2, 10);
  });

  it('seguido de 0 e depois de 7 é recuperação', () => {
    const r = find(scanDigitSequences([5, 2, 2, 0, 7], ['over:1'], OPTS), '522');
    expect(r).toMatchObject({ cycles: 1, directWins: 0, recoveries: 1, doubleLosses: 0, accuracy: 1 });
    expect(r!.profit).toBeCloseTo(-1 + 2 * 0.2, 10);
  });

  it('0 e depois 1 é loss duplo', () => {
    const r = find(scanDigitSequences([5, 2, 2, 0, 1], ['over:1'], OPTS), '522');
    expect(r).toMatchObject({ cycles: 1, directWins: 0, recoveries: 0, doubleLosses: 1, accuracy: 0 });
    expect(r!.profit).toBeCloseTo(-1 - 2, 10);
  });

  it('sequência que fecha dentro do ciclo aberto não abre outro', () => {
    // 222 fecha no índice 2 (entrada 2 = W); fecharia de novo no índice 3, que é o tick da entrada
    const r = find(scanDigitSequences([2, 2, 2, 2, 0], ['over:1'], OPTS), '222');
    expect(r?.cycles).toBe(1);
  });

  it('ciclo sem tick de entrada ou sem tick da recuperação no fim do array não conta', () => {
    expect(find(scanDigitSequences([5, 2, 2], ['over:1'], OPTS), '522')).toBeUndefined();
    expect(find(scanDigitSequences([5, 2, 2, 0], ['over:1'], OPTS), '522')).toBeUndefined();
  });

  it('contratos são independentes no mesmo array', () => {
    const rows = scanDigitSequences([4, 4, 5, 9, 3], ['over:1', 'under:8'], OPTS);
    expect(find(rows, '445', 'over:1')).toMatchObject({ directWins: 1 });           // 9 > 1
    expect(find(rows, '445', 'under:8')).toMatchObject({ recoveries: 1 });          // 9 perde, 3 < 8 ganha
  });

  it('Wilson da assertividade bate com stats.ts', () => {
    const digits = [5, 2, 2, 7, 5, 2, 2, 0, 1, 5, 2, 2, 9];
    const r = find(scanDigitSequences(digits, ['over:1'], { ...OPTS, z: 1.96 }), '522')!;
    expect(r.cycles).toBe(3);
    expect(r.accuracy).toBeCloseTo(2 / 3, 10);
    expect(r.wilson).toBeCloseTo(wilsonLowerBound(2, 3, 1.96), 10);
  });

  it('sem payout: assertividade sai, lucro fica null', () => {
    const r = find(scanDigitSequences([5, 2, 2, 7], ['over:1'], { payoutFor: () => null, recoveryMult: 2 }), '522');
    expect(r).toMatchObject({ cycles: 1, accuracy: 1, profit: null });
  });

  it('sequência com zero à esquerda mantém os 3 dígitos', () => {
    expect(find(scanDigitSequences([0, 9, 0, 5], ['over:1'], OPTS), '090')).toMatchObject({ directWins: 1 });
  });
});
