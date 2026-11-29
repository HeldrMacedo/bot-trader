import { describe, it, expect } from 'vitest';
import { eligibleForAuto, selectEntry, type AutoCandidate, type SelectOpts } from '../app/services/patternLab/autoSelect';

const cand = (over: Partial<AutoCandidate> = {}): AutoCandidate => ({
  id: 'R_100|over:1|LLLL', sym: 'R_100', key: 'over:1', pattern: 'LLLL', status: 'aprovado',
  validatedMargin: 0.02, advantagePts: 5, busts: 0, maxLossStreak: 3, costPer1: -0.04, payout: 0.2, ...over,
});
const opts = (over: Partial<SelectOpts> = {}): SelectOpts => ({
  mode: 'REAL', top: 1, minAdvantagePts: 0, maxBusts: 0, maxLossStreak: 8, onlyContract: null,
  lowestCostPairs: null, preferLowestCost: false, isPaused: () => false, ...over,
});

describe('eligibleForAuto', () => {
  it('REAL: só APROVADO com margem validada > 0 e payout', () => {
    expect(eligibleForAuto(cand(), 'REAL')).toBe(true);
    expect(eligibleForAuto(cand({ status: 'em_prova' }), 'REAL')).toBe(false);
    expect(eligibleForAuto(cand({ status: 'em_queda' }), 'REAL')).toBe(false);
    expect(eligibleForAuto(cand({ status: 'suspenso' }), 'REAL')).toBe(false);
    expect(eligibleForAuto(cand({ status: 'candidato' }), 'REAL')).toBe(false);
    expect(eligibleForAuto(cand({ validatedMargin: null }), 'REAL')).toBe(false);
    expect(eligibleForAuto(cand({ validatedMargin: 0 }), 'REAL')).toBe(false);
    expect(eligibleForAuto(cand({ validatedMargin: -0.01 }), 'REAL')).toBe(false);
    expect(eligibleForAuto(cand({ payout: null }), 'REAL')).toBe(false);
  });
  it('PAPEL: APROVADO ou EM PROVA, mas nunca sem payout', () => {
    expect(eligibleForAuto(cand({ status: 'em_prova', validatedMargin: -0.05 }), 'PAPEL')).toBe(true);
    expect(eligibleForAuto(cand({ status: 'em_prova', validatedMargin: null }), 'PAPEL')).toBe(true);
    expect(eligibleForAuto(cand({ status: 'candidato' }), 'PAPEL')).toBe(false);
    expect(eligibleForAuto(cand({ status: 'em_queda' }), 'PAPEL')).toBe(false);
    expect(eligibleForAuto(cand({ payout: null }), 'PAPEL')).toBe(false);
  });
});

describe('selectEntry', () => {
  const a = cand({ id: 'A', sym: 'R_100', pattern: 'LLLL', validatedMargin: 0.03 });
  const b = cand({ id: 'B', sym: 'R_50', pattern: 'LLLW', validatedMargin: 0.05 });
  const c = cand({ id: 'C', sym: 'R_100', pattern: 'LLWW', validatedMargin: 0.01 });

  it('escolhe a maior margem validada entre os que dispararam', () => {
    expect(selectEntry([a, b, c], ['A', 'B', 'C'], opts({ top: 3 }))!.id).toBe('B');
    expect(selectEntry([a, b, c], ['A', 'C'], opts({ top: 3 }))!.id).toBe('A');
  });

  it('sem nenhum disparo ou sem elegível devolve null', () => {
    expect(selectEntry([a, b], [], opts())).toBeNull();
    expect(selectEntry([cand({ status: 'em_prova', id: 'X' })], ['X'], opts())).toBeNull();
    expect(selectEntry([], ['A'], opts())).toBeNull();
  });

  it('Top 1 por volatilidade: o 2º da mesma volatilidade não entra mesmo disparando', () => {
    expect(selectEntry([a, c], ['C'], opts({ top: 1 }))).toBeNull();
    expect(selectEntry([a, c], ['C'], opts({ top: 3 }))!.id).toBe('C');
  });

  it('filtros: vantagem mínima, estouros, loss máximo, contrato', () => {
    expect(selectEntry([cand({ id: 'A', advantagePts: 2 })], ['A'], opts({ minAdvantagePts: 3 }))).toBeNull();
    expect(selectEntry([cand({ id: 'A', advantagePts: 3 })], ['A'], opts({ minAdvantagePts: 3 }))).not.toBeNull();
    expect(selectEntry([cand({ id: 'A', busts: 1 })], ['A'], opts({ maxBusts: 0 }))).toBeNull();
    expect(selectEntry([cand({ id: 'A', busts: 1 })], ['A'], opts({ maxBusts: 1 }))).not.toBeNull();
    expect(selectEntry([cand({ id: 'A', maxLossStreak: 9 })], ['A'], opts({ maxLossStreak: 8 }))).toBeNull();
    expect(selectEntry([cand({ id: 'A' })], ['A'], opts({ onlyContract: 'under:7' }))).toBeNull();
    expect(selectEntry([cand({ id: 'A' })], ['A'], opts({ onlyContract: 'over:1' }))).not.toBeNull();
  });

  it('só os N de menor custo (pares sym|contrato)', () => {
    const lc = new Set(['R_50|over:1']);
    expect(selectEntry([a], ['A'], opts({ lowestCostPairs: lc }))).toBeNull();
    expect(selectEntry([b], ['B'], opts({ lowestCostPairs: lc }))!.id).toBe('B');
  });

  it('volatilidade pausada não entra', () => {
    expect(selectEntry([a, b], ['A', 'B'], opts({ top: 3, isPaused: (s) => s === 'R_50' }))!.id).toBe('A');
    expect(selectEntry([b], ['B'], opts({ isPaused: () => true }))).toBeNull();
  });

  it('empate (< 1 pt de margem) com preferLowestCost vai para o menor custo', () => {
    const x = cand({ id: 'X', sym: 'R_100', validatedMargin: 0.030, costPer1: -0.06 });
    const y = cand({ id: 'Y', sym: 'R_50', validatedMargin: 0.025, costPer1: -0.02 });
    expect(selectEntry([x, y], ['X', 'Y'], opts({ top: 3, preferLowestCost: false }))!.id).toBe('X');
    expect(selectEntry([x, y], ['X', 'Y'], opts({ top: 3, preferLowestCost: true }))!.id).toBe('Y');
    const z = cand({ id: 'Z', sym: 'R_25', validatedMargin: 0.005, costPer1: 0 });
    expect(selectEntry([x, z], ['X', 'Z'], opts({ top: 3, preferLowestCost: true }))!.id).toBe('X'); // 2,5 pts: não é empate
  });

  it('REAL ignora EM PROVA mesmo que seja a única que disparou', () => {
    const p = cand({ id: 'P', status: 'em_prova', validatedMargin: 0.5 });
    expect(selectEntry([p], ['P'], opts({ mode: 'REAL' }))).toBeNull();
    expect(selectEntry([p], ['P'], opts({ mode: 'PAPEL' }))!.id).toBe('P');
  });

  it('PAPEL com margem null usa score mínimo e não quebra', () => {
    const p = cand({ id: 'P', status: 'em_prova', validatedMargin: null });
    const q = cand({ id: 'Q', sym: 'R_50', status: 'aprovado', validatedMargin: 0.01 });
    expect(selectEntry([p, q], ['P', 'Q'], opts({ mode: 'PAPEL', top: 3 }))!.id).toBe('Q');
  });
});
