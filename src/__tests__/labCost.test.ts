import { describe, it, expect } from 'vitest';
import { costRow, buildCostTable, formatCents, type CostInput } from '../app/services/patternLab/cost';

const CFG = { maxGales: 2, galeMult: 2 };

function input(sym: string, key: string, payout: number | null, measured: number | null = null, n = 0): CostInput {
  return { sym, key, payout, measured, n };
}

describe('costRow', () => {
  it('Over 1 com payout 0,2: custo −4,0¢ por $1', () => {
    const r = costRow(input('R_100', 'over:1', 0.2), CFG);
    expect(r.theoretical).toBeCloseTo(0.8, 10);
    expect(r.costPer1).toBeCloseTo(-0.04, 10);
    expect(r.breakEven).toBeCloseTo(1 / 1.2, 10);
    expect(r.houseMarginPts).toBeCloseTo((1 / 1.2 - 0.8) * 100, 8);
    expect(formatCents(r.costPer1)).toBe('−4,0¢');
  });

  it('custo do ciclo de gale: stake × EV × Σ (m(1−p))^k, k=0..G', () => {
    // over:1, payout 0,2, m=2, G=2: soma = 1 + 0,4 + 0,16 = 1,56; EV = −0,04 → −0,0624
    const r = costRow(input('R_100', 'over:1', 0.2), CFG);
    expect(r.galeCycleCost).toBeCloseTo(-0.0624, 10);
  });

  it('payout null: tudo que depende dele é null', () => {
    const r = costRow(input('R_100', 'under:7', null), CFG);
    expect(r.costPer1).toBeNull();
    expect(r.breakEven).toBeNull();
    expect(r.houseMarginPts).toBeNull();
    expect(r.galeCycleCost).toBeNull();
    expect(r.theoretical).toBeCloseTo(0.7, 10);
    expect(formatCents(r.costPer1)).toBe('—');
  });

  it('payout inválido (0, negativo, NaN) vira null', () => {
    for (const p of [0, -1, NaN]) expect(costRow(input('R_100', 'over:1', p), CFG).costPer1).toBeNull();
  });

  it('diverge só quando a taxa medida sai do IC de 99% da teórica', () => {
    expect(costRow(input('R_100', 'over:1', 0.2, 0.8, 5000), CFG).diverges).toBe(false);
    expect(costRow(input('R_100', 'over:1', 0.2, 0.74, 5000), CFG).diverges).toBe(true);
    expect(costRow(input('R_100', 'over:1', 0.2, null, 0), CFG).diverges).toBe(false);
  });

  it('Differ: p = 0,9', () => {
    const r = costRow(input('R_10', 'differ:5', 0.09), CFG);
    expect(r.theoretical).toBeCloseTo(0.9, 10);
    expect(r.costPer1).toBeCloseTo(0.9 * 0.09 - 0.1, 10);
  });
});

describe('buildCostTable', () => {
  it('ordena por |custo| crescente, null por último, e marca os 3 primeiros', () => {
    const rows = buildCostTable([
      input('R_100', 'over:1', 0.2),     // −4,0¢
      input('R_50', 'under:8', 0.14),    // 0,8*0,14−0,2 = −8,8¢? p=0,8
      input('R_25', 'under:7', null),
      input('R_10', 'over:2', 0.4),      // p=0,7 → 0,28−0,3 = −2¢
      input('R_75', 'over:3', 0.7),      // p=0,6 → 0,42−0,4 = +2¢
      input('RDBEAR', 'over:4', 1.0),    // p=0,5 → 0,5−0,5 = 0
    ], CFG);
    expect(rows.map(r => `${r.sym}/${r.key}`)).toEqual([
      'RDBEAR/over:4', 'R_10/over:2', 'R_75/over:3', 'R_100/over:1', 'R_50/under:8', 'R_25/under:7',
    ]);
    expect(rows.map(r => r.top3)).toEqual([true, true, true, false, false, false]);
    expect(rows[5].costPer1).toBeNull();
  });

  it('empate em |custo| desfeito por sym/contrato (estável e determinístico)', () => {
    const a = buildCostTable([input('R_50', 'over:1', 0.2), input('R_10', 'over:1', 0.2)], CFG);
    const b = buildCostTable([input('R_10', 'over:1', 0.2), input('R_50', 'over:1', 0.2)], CFG);
    expect(a.map(r => r.sym)).toEqual(b.map(r => r.sym));
  });

  it('reordena quando um payout muda', () => {
    const before = buildCostTable([input('A', 'over:1', 0.2), input('B', 'over:2', 0.4)], CFG);
    expect(before[0].sym).toBe('B'); // −2¢ vence −4¢
    const after = buildCostTable([input('A', 'over:1', 0.2), input('B', 'over:2', 0.2)], CFG);
    expect(after[0].sym).toBe('A'); // B agora custa 0,7*0,2−0,3 = −16¢
  });

  it('lista vazia', () => {
    expect(buildCostTable([], CFG)).toEqual([]);
  });
});
