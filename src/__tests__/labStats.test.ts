import { describe, it, expect } from 'vitest';
import {
  normalCdf, normalSf, wilsonLowerBound, oneSidedPValue, chiSquareSf,
  benjaminiHochberg, sprtBounds, sprtStep, requiredEntries, lag1Autocorr, mulberry32, binomialSf,
} from '../app/services/patternLab/stats';

describe('normal', () => {
  it('cdf e sf batem com a tabela', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalSf(1.96)).toBeCloseTo(0.024998, 5);
    expect(normalSf(2.326)).toBeCloseTo(0.010009, 5);
    expect(normalSf(-1.96)).toBeCloseTo(0.975002, 5);
  });
});

describe('wilsonLowerBound', () => {
  it('reproduz os exemplos da spec', () => {
    expect(wilsonLowerBound(8, 8)).toBeCloseTo(0.6756, 4); // item 0: "~68%"
    expect(wilsonLowerBound(90, 100)).toBeCloseTo(0.8256, 3);
  });
  it('total 0 devolve 0', () => {
    expect(wilsonLowerBound(0, 0)).toBe(0);
  });
});

describe('oneSidedPValue', () => {
  it('é 0.5 quando p̂ = p0 e pequeno quando p̂ ≫ p0', () => {
    expect(oneSidedPValue(0.8, 0.8, 100)).toBeCloseTo(0.5, 6);
    expect(oneSidedPValue(0.95, 0.8, 100)).toBeLessThan(0.001);
    expect(oneSidedPValue(0.5, 0.8, 100)).toBeGreaterThan(0.99);
  });
  it('n = 0 ou p0 degenerado devolve 1', () => {
    expect(oneSidedPValue(1, 0.8, 0)).toBe(1);
    expect(oneSidedPValue(1, 1, 10)).toBe(1);
  });
});

describe('chiSquareSf', () => {
  it('valores críticos com 9 graus de liberdade', () => {
    expect(chiSquareSf(21.666, 9)).toBeCloseTo(0.01, 3);
    expect(chiSquareSf(16.919, 9)).toBeCloseTo(0.05, 3);
    expect(chiSquareSf(0, 9)).toBeCloseTo(1, 6);
    expect(chiSquareSf(9, 9)).toBeCloseTo(0.4373, 3);
    expect(chiSquareSf(200, 9)).toBeLessThan(1e-30);
  });
});

describe('benjaminiHochberg', () => {
  it('seleciona do menor p-valor até o maior k válido', () => {
    expect(benjaminiHochberg([0.01, 0.04, 0.03, 0.005], 0.05)).toEqual([true, true, true, true]);
    expect(benjaminiHochberg([0.5, 0.2, 0.9], 0.05)).toEqual([false, false, false]);
    expect(benjaminiHochberg([0.001, 0.02, 0.03, 0.04, 0.6], 0.05)).toEqual([true, true, true, true, false]);
  });
  it('preserva a ordem original e aceita lista vazia', () => {
    expect(benjaminiHochberg([0.6, 0.001, 0.9], 0.05)).toEqual([false, true, false]);
    expect(benjaminiHochberg([], 0.05)).toEqual([]);
  });
  it('um p-valor baixo isolado não puxa os maiores (k é o maior que satisfaz)', () => {
    // sorted: .001 (≤.0125) ok, .02 (≤.025) ok, .5 e .9 não → k=2
    expect(benjaminiHochberg([0.5, 0.02, 0.9, 0.001], 0.05)).toEqual([false, true, false, true]);
  });
});

describe('SPRT', () => {
  it('limites da spec', () => {
    const { A, B } = sprtBounds(0.05, 0.2);
    expect(A).toBeCloseTo(2.7726, 4);
    expect(B).toBeCloseTo(-1.5581, 4);
  });
  it('passo do placar', () => {
    const p0 = 1 / 1.2;
    expect(sprtStep(0, true, p0, 0.03)).toBeCloseTo(0.035367, 5);
    expect(sprtStep(0, false, p0, 0.03)).toBeCloseTo(-0.198451, 5);
    expect(sprtStep(1, true, p0, 0.03)).toBeCloseTo(1.035367, 5);
  });
  it('p1 nunca passa de 0.9999 (sem log de zero)', () => {
    expect(Number.isFinite(sprtStep(0, false, 0.99, 0.03))).toBe(true);
    expect(Number.isFinite(sprtStep(0, false, 0.9999, 0.5))).toBe(true);
  });
});

describe('requiredEntries', () => {
  it('estimativa da spec e "não comprovável"', () => {
    expect(requiredEntries(0.88, 1 / 1.2)).toBeCloseTo(186.28, 1);
    expect(requiredEntries(0.8, 1 / 1.2)).toBeNull();
    expect(requiredEntries(0.8333, 1 / 1.2)).toBeNull();
  });
});

describe('lag1Autocorr', () => {
  it('alternância perfeita dá r ≈ -1 e p < 0.01', () => {
    const xs = Array.from({ length: 200 }, (_, i) => i % 2 === 0);
    const { r, p } = lag1Autocorr(xs);
    expect(r).toBeLessThan(-0.95);
    expect(p).toBeLessThan(0.01);
  });
  it('série constante ou curta dá r = 0 e p = 1', () => {
    expect(lag1Autocorr(Array(50).fill(true))).toEqual({ r: 0, p: 1 });
    expect(lag1Autocorr([true])).toEqual({ r: 0, p: 1 });
  });
  it('sequência aleatória semeada não acusa desvio', () => {
    const rnd = mulberry32(7);
    const xs = Array.from({ length: 5000 }, () => rnd() < 0.5);
    expect(lag1Autocorr(xs).p).toBeGreaterThan(0.01);
  });
});

describe('mulberry32', () => {
  it('é determinístico por seed e fica em [0,1)', () => {
    const a = mulberry32(42), b = mulberry32(42), c = mulberry32(43);
    const va = a(), vb = b(), vc = c();
    expect(va).toBe(vb);
    expect(va).not.toBe(vc);
    for (let i = 0; i < 1000; i++) { const v = a(); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); }
  });
});

describe('binomialSf (p-valor exato da descoberta, D15 revisto)', () => {
  /** P(X ≥ k) somando os termos em escala log (referência independente). */
  function bruteSf(k: number, n: number, p: number): number {
    let lnC = 0, s = 0;
    for (let i = 0; i <= n; i++) {
      if (i > 0) lnC += Math.log((n - i + 1) / i);
      if (i >= k) s += Math.exp(lnC + i * Math.log(p) + (n - i) * Math.log(1 - p));
    }
    return s;
  }

  it('valores fechados', () => {
    expect(binomialSf(10, 10, 0.5)).toBeCloseTo(1 / 1024, 12);
    expect(binomialSf(8, 10, 0.5)).toBeCloseTo(56 / 1024, 12);
    expect(binomialSf(3, 5, 0.1)).toBeCloseTo(0.00856, 10);
  });

  it('bate com a soma direta em n grande e p baixo/alto', () => {
    for (const [k, n, p] of [[12, 60, 0.1], [45, 300, 0.1], [830, 1000, 0.8], [40, 40, 0.9], [9, 30, 0.2]]) {
      const ref = bruteSf(k, n, p);
      expect(Math.abs(binomialSf(k, n, p) - ref)).toBeLessThan(Math.max(1e-12, ref * 1e-8));
    }
  });

  it('bordas: k ≤ 0 é 1, k > n é 0, n ou p inválidos são 1', () => {
    expect(binomialSf(0, 10, 0.3)).toBe(1);
    expect(binomialSf(11, 10, 0.3)).toBe(0);
    expect(binomialSf(1, 0, 0.3)).toBe(1);
    expect(binomialSf(1, 10, 0)).toBe(1);
    expect(binomialSf(1, 10, 1)).toBe(1);
  });
});

describe('lag1Autocorr — Pearson entre os pares (x_t, x_t+1)', () => {
  it('W/L alternado dá −1 exato mesmo em série curta', () => {
    expect(lag1Autocorr([true, false, true, false]).r).toBeCloseTo(-1, 10);
  });
});
