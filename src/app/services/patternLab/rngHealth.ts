import { toTape } from './patternMath';
import { chiSquareSf, lag1Autocorr } from './stats';

/** Abaixo disto o teste não é confiável (esperado < 20 por dígito): nada é acusado. */
export const RNG_MIN_SAMPLE = 200;

export interface RngHealth {
  n: number;
  ready: boolean;
  /** Frequência relativa de cada dígito 0..9 (esperado: 0,10). */
  freq: number[];
  chi2: number;
  chi2P: number;
  autocorr: Record<string, { r: number; p: number }>;
  /** Selo "Desvio detectado": qui-quadrado p < 0,01 OU qualquer autocorrelação lag-1 com p < 0,01. */
  deviation: boolean;
}

export function rngHealth(digits: number[], keys: string[]): RngHealth {
  const n = digits.length;
  const counts = new Array<number>(10).fill(0);
  for (const d of digits) if (d >= 0 && d <= 9) counts[d]++;
  const freq = counts.map(c => (n ? c / n : 0));
  const ready = n >= RNG_MIN_SAMPLE;
  if (!ready) {
    const autocorr: Record<string, { r: number; p: number }> = {};
    for (const k of keys) autocorr[k] = { r: 0, p: 1 };
    return { n, ready, freq, chi2: 0, chi2P: 1, autocorr, deviation: false };
  }
  const expected = n / 10;
  const chi2 = counts.reduce((a, c) => a + (c - expected) ** 2 / expected, 0);
  const chi2P = chiSquareSf(chi2, 9);
  const autocorr: Record<string, { r: number; p: number }> = {};
  let anyAuto = false;
  for (const k of keys) {
    const a = lag1Autocorr(toTape(digits, k));
    autocorr[k] = a;
    if (a.p < 0.01) anyAuto = true;
  }
  return { n, ready, freq, chi2, chi2P, autocorr, deviation: chi2P < 0.01 || anyAuto };
}

/** A taxa medida está fora do IC de 99% da teórica para esse n? (2,576 desvios-padrão) */
export function divergesFromTheoretical(measured: number, theoretical: number, n: number): boolean {
  if (n <= 0) return false;
  const se = Math.sqrt((theoretical * (1 - theoretical)) / n);
  return Math.abs(measured - theoretical) > 2.576 * se;
}
