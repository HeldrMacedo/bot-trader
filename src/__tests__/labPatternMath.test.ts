import { describe, it, expect } from 'vitest';
import {
  normalizePattern, validatePattern, formatPattern, allPatterns, toTape, streakStats,
  isForming, scanPatterns, breakEven, naturalRate, rawMaxLossRun, scorePattern,
} from '../app/services/patternLab/patternMath';
import type { PatternStats } from '../app/services/patternLab/types';

const T = (s: string) => [...s].map(c => c === 'W');
const stats = (wins: number, n: number): PatternStats => ({
  occurrences: n, wins, losses: n - wins, rawAccuracy: n ? wins / n : 0,
  maxLossStreak: 0, minLossStreak: 0, avgLossStreak: 0, galeBusts: 0,
});

describe('padrão: texto', () => {
  it('normaliza e formata', () => {
    expect(normalizePattern(' l w w l ')).toBe('LWWL');
    expect(formatPattern('LWWL')).toBe('L W W L');
  });
  it('valida na ordem: caracteres, curto, longo', () => {
    expect(validatePattern('LWXL', 4, 8)).toBe('Use apenas W e L.');
    expect(validatePattern('LWL', 4, 8)).toBe('Padrão muito curto. Mínimo de 4 resultados.');
    expect(validatePattern('LWLWL', 5, 8)).toBeNull();
    expect(validatePattern('LWWL', 5, 8)).toBe('Padrão muito curto. Mínimo de 5 resultados.');
    expect(validatePattern('LWWL', 4, 8)).toBeNull();
    expect(validatePattern('lwwl', 4, 8)).toBeNull();
    expect(validatePattern('LWWLWWLWW', 4, 8)).toBe('Padrão muito longo. Máximo de 8 resultados.');
    expect(validatePattern('', 4, 8)).toBe('Padrão muito curto. Mínimo de 4 resultados.');
  });
  it('gera todas as combinações: 496 de 4 a 8', () => {
    expect(allPatterns(4)).toHaveLength(16);
    expect(allPatterns(5)).toHaveLength(32);
    expect(new Set(allPatterns(4)).size).toBe(16);
    expect([4, 5, 6, 7, 8].reduce((a, l) => a + allPatterns(l).length, 0)).toBe(496);
  });
});

describe('fita', () => {
  it('converte dígitos crus em W/L por contrato', () => {
    expect(toTape([0, 1, 2, 3], 'over:1')).toEqual([false, false, true, true]);
    expect(toTape([0, 1, 2, 3], 'under:2')).toEqual([true, true, false, false]);
    expect(toTape([0, 1, 2, 3], 'differ:2')).toEqual([true, true, false, true]);
  });
  it('taxa natural e maior sequência crua de L', () => {
    expect(naturalRate(T('WWWL'))).toBeCloseTo(0.75);
    expect(naturalRate([])).toBe(0);
    expect(rawMaxLossRun(T('WLLWLLLW'))).toBe(3);
    expect(rawMaxLossRun(T('WWW'))).toBe(0);
  });
});

describe('streakStats', () => {
  it('conta estouros por sequência de losses', () => {
    expect(streakStats([false, false, false, true, false], 2)).toEqual({ max: 3, min: 1, avg: 2, busts: 1 });
    expect(streakStats([false, false, false, false, false, false], 2).busts).toBe(2);
    expect(streakStats([false, false, false, false, false, false], 2)).toMatchObject({ max: 6, min: 6 });
  });
  it('sem losses tudo vale 0', () => {
    expect(streakStats([true, true], 2)).toEqual({ max: 0, min: 0, avg: 0, busts: 0 });
    expect(streakStats([], 2)).toEqual({ max: 0, min: 0, avg: 0, busts: 0 });
  });
  it('maxGales 0: todo loss estoura', () => {
    expect(streakStats([false, true, false], 0).busts).toBe(2);
  });
});

describe('scanPatterns', () => {
  it('sobreposição conta 1 (D2)', () => {
    expect(scanPatterns(T('WWWWWW'), 4, 4, 2).get('WWWW')).toMatchObject({ occurrences: 1, wins: 1 });
  });
  it('depois da entrada espera o padrão formar de novo (D1)', () => {
    const r = scanPatterns(T('WWWWLWWWWW'), 4, 4, 2).get('WWWW')!;
    expect(r).toMatchObject({ occurrences: 2, wins: 1, losses: 1 });
    expect(r.outcomes).toEqual([false, true]);
    expect(r.entryIdx).toEqual([4, 9]);
  });
  it('o resultado é o tick seguinte ao padrão; o último tick não gera entrada', () => {
    expect(scanPatterns(T('LWWL'), 4, 4, 2).size).toBe(0);
    const r = scanPatterns(T('LWWLW'), 4, 4, 2).get('LWWL')!;
    expect(r).toMatchObject({ occurrences: 1, wins: 1 });
  });
  it('varre vários comprimentos em uma chamada', () => {
    const m = scanPatterns(T('WWWWWWWW'), 4, 5, 2);
    expect(m.has('WWWW')).toBe(true);
    expect(m.has('WWWWW')).toBe(true);
  });
  it('estatísticas de loss e estouros por padrão', () => {
    // WWWW seguido de L, e de novo WWWW seguido de L, e de novo...
    const r = scanPatterns(T('WWWWLWWWWLWWWWL'), 4, 4, 1).get('WWWW')!;
    expect(r.occurrences).toBe(3);
    expect(r.losses).toBe(3);
    expect(r.maxLossStreak).toBe(3);
    expect(r.galeBusts).toBe(1); // floor(3 / (1+1))
  });
  it('fromEntry: padrão que começa antes conta se a entrada cair dentro (#16)', () => {
    // fita = 3 de lookback + janela; WWWL ocupa 1..4, entrada no 5 (dentro)
    const r = scanPatterns(T('LWWWLWLLLL'), 4, 4, 2, 3).get('WWWL')!;
    expect(r).toMatchObject({ occurrences: 1, wins: 1 });
    expect(r.entryIdx).toEqual([5]);
  });
  it('fromEntry: entrada antes do início não conta nem bloqueia a seguinte', () => {
    // WWWW com entrada no 4 (fora); a sobreposta que entra no 5 é a primeira dentro
    const r = scanPatterns(T('WWWWWL'), 4, 4, 2, 5).get('WWWW')!;
    expect(r).toMatchObject({ occurrences: 1, losses: 1 });
    expect(r.entryIdx).toEqual([5]);
    expect(scanPatterns(T('WWWWWL'), 4, 4, 2).get('WWWW')).toMatchObject({ occurrences: 1, wins: 1 });
  });
  it('fita curta não quebra', () => {
    expect(scanPatterns([], 4, 8, 2).size).toBe(0);
    expect(scanPatterns(T('WL'), 4, 8, 2).size).toBe(0);
  });
  it('casa com uma contagem ingênua por força bruta', () => {
    const rnd = (() => { let a = 12345; return () => (a = (a * 1664525 + 1013904223) >>> 0) / 4294967296; })();
    const tape = Array.from({ length: 400 }, () => rnd() < 0.6);
    const L = 5;
    const naive = new Map<string, { occ: number; wins: number }>();
    let nextStart = new Map<string, number>();
    for (let i = L - 1; i + 1 < tape.length; i++) {
      const pat = tape.slice(i - L + 1, i + 1).map(x => (x ? 'W' : 'L')).join('');
      if (i - L + 1 >= (nextStart.get(pat) ?? 0)) {
        const e = naive.get(pat) ?? { occ: 0, wins: 0 };
        e.occ++; if (tape[i + 1]) e.wins++;
        naive.set(pat, e);
        nextStart.set(pat, i + 2);
      }
    }
    const fast = scanPatterns(tape, L, L, 2);
    expect(fast.size).toBe(naive.size);
    for (const [pat, e] of naive) expect(fast.get(pat)).toMatchObject({ occurrences: e.occ, wins: e.wins });
  });
});

describe('empate e score', () => {
  it('ponto de empate', () => {
    expect(breakEven(0.2)).toBeCloseTo(0.8333, 4);
    expect(breakEven(null)).toBeNull();
    expect(breakEven(0)).toBeNull();
    expect(breakEven(-1)).toBeNull();
  });
  it('vantagem, margem e expectativa', () => {
    const s = scorePattern(stats(88, 100), 0.8, 0.2, 1.96);
    expect(s.advantagePts).toBeCloseTo(8);
    expect(s.margin).toBeCloseTo(s.wilson - 1 / 1.2, 6);
    expect(s.expectationPer1).toBeCloseTo(s.wilson * 0.2 - (1 - s.wilson), 6);
    expect(s.requiredEntries).not.toBeNull();
  });
  it('payout null zera margem, expectativa e entradas necessárias', () => {
    const s = scorePattern(stats(88, 100), 0.8, null, 1.96);
    expect(s.margin).toBeNull();
    expect(s.expectationPer1).toBeNull();
    expect(s.requiredEntries).toBeNull();
    expect(s.breakEven).toBeNull();
  });
  it('acima de 100% não existe e sem ocorrências não quebra', () => {
    const s = scorePattern(stats(0, 0), 0.8, 0.2, 1.96);
    expect(s.wilson).toBe(0);
    expect(s.margin).toBeLessThan(0);
  });
});

describe('isForming (D2)', () => {
  const T = (s: string) => [...s].map(c => c === 'W');
  it('prefixo no fim e sem ocorrência anterior sobreposta ⇒ forma', () => {
    expect(isForming(T('LLWWW'), 'WWWL')).toBe(true);
  });
  it('sem o prefixo no fim ⇒ não forma', () => {
    expect(isForming(T('LLWWL'), 'WWWL')).toBe(false);
  });
  it('ocorrência que acabou de completar (entrada pendente) bloqueia a sobreposta', () => {
    // WWWW completa no último tick: o próximo tick é entrada, não um novo disparo
    expect(isForming(T('LWWWW'), 'WWWW')).toBe(false);
  });
  it('entrada já consumida dentro do prefixo bloqueia', () => {
    // WWWW em 1..4, entrada no índice 5 (W); prefixo atual WWW = índices 4..6 começa antes de 6
    expect(isForming(T('LWWWWWW'), 'WWWW')).toBe(false);
  });
  it('depois da entrada, padrão inteiro novo pode formar', () => {
    // WWWW em 1..4, entrada 5 (L), depois WWW em 6..8
    expect(isForming(T('LWWWWLWWW'), 'WWWW')).toBe(true);
  });
});
