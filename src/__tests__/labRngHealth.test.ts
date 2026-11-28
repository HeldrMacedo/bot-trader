import { describe, it, expect } from 'vitest';
import { rngHealth, divergesFromTheoretical } from '../app/services/patternLab/rngHealth';
import { mulberry32 } from '../app/services/patternLab/stats';

const uniform = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };
const KEYS = ['over:1', 'under:7'];

describe('rngHealth', () => {
  it('dígitos uniformes semeados: sem desvio', () => {
    const h = rngHealth(uniform(10000, 11), KEYS);
    expect(h.n).toBe(10000);
    expect(h.freq).toHaveLength(10);
    expect(h.freq.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    for (const f of h.freq) expect(f).toBeGreaterThan(0.08);
    expect(h.chi2P).toBeGreaterThan(0.01);
    expect(h.deviation).toBe(false);
  });

  it('todos os dígitos iguais: desvio, p desprezível', () => {
    const h = rngHealth(Array(2000).fill(3), KEYS);
    expect(h.deviation).toBe(true);
    expect(h.chi2P).toBeLessThan(1e-6);
    expect(h.freq[3]).toBe(1);
  });

  it('autocorrelação lag-1 por contrato: alternância perfeita', () => {
    const digits = Array.from({ length: 2000 }, (_, i) => (i % 2 === 0 ? 0 : 5)); // over:1 alterna L/W
    const h = rngHealth(digits, ['over:1']);
    expect(h.autocorr['over:1'].r).toBeLessThan(-0.95);
    expect(h.autocorr['over:1'].p).toBeLessThan(0.01);
    expect(h.deviation).toBe(true);
  });

  it('só a autocorrelação acusa desvio quando as frequências são uniformes', () => {
    // 0..9 em ciclo: frequência perfeita, mas totalmente previsível
    const digits = Array.from({ length: 5000 }, (_, i) => i % 10);
    const h = rngHealth(digits, ['over:4']);
    expect(h.chi2P).toBeGreaterThan(0.99);
    expect(h.autocorr['over:4'].p).toBeLessThan(0.01);
    expect(h.deviation).toBe(true);
  });

  it('amostra pequena não acusa nada', () => {
    const h = rngHealth([1, 1, 1, 1, 1, 1], KEYS);
    expect(h.deviation).toBe(false);
    expect(h.ready).toBe(false);
    expect(h.chi2P).toBe(1);
  });

  it('sem dígitos não quebra', () => {
    const h = rngHealth([], KEYS);
    expect(h.n).toBe(0);
    expect(h.freq).toEqual(Array(10).fill(0));
    expect(h.deviation).toBe(false);
  });
});

describe('divergesFromTheoretical (IC 99%)', () => {
  it('perto da teórica não diverge; longe diverge', () => {
    expect(divergesFromTheoretical(0.801, 0.8, 5000)).toBe(false);
    expect(divergesFromTheoretical(0.83, 0.8, 5000)).toBe(true);
    expect(divergesFromTheoretical(0.77, 0.8, 5000)).toBe(true);
  });
  it('amostra menor tolera mais', () => {
    expect(divergesFromTheoretical(0.83, 0.8, 100)).toBe(false);
  });
  it('n = 0 não diverge', () => {
    expect(divergesFromTheoretical(0, 0.8, 0)).toBe(false);
  });
});
