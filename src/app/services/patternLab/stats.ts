/**
 * Estatística pura do Laboratório de Padrões (sem dependências, sem React, sem window).
 * Implementada à mão e testada contra valores de referência.
 */

// ── Normal ──

/** erfc de Numerical Recipes (Chebyshev), erro relativo < 1.2e-7. */
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(
    -z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 +
    t * (-0.82215223 + t * 0.17087277))))))))
  );
  return x >= 0 ? r : 2 - r;
}

export function normalCdf(z: number): number {
  return 0.5 * erfc(-z / Math.SQRT2);
}

export function normalSf(z: number): number {
  return 0.5 * erfc(z / Math.SQRT2);
}

// ── Proporções ──

/** Limite inferior de Wilson. Mesma fórmula do BearBot2Engine, sem acoplar ao engine. */
export function wilsonLowerBound(succ: number, total: number, z = 1.96): number {
  if (total <= 0) return 0;
  const p = succ / total, n = total;
  const denom = 1 + (z * z) / n;
  const center = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n);
  return Math.max(0, (center - margin) / denom);
}

/** p-valor unilateral de p̂ contra p0 (H1: p > p0). */
export function oneSidedPValue(pHat: number, p0: number, n: number): number {
  if (n <= 0 || p0 <= 0 || p0 >= 1) return 1;
  const z = (pHat - p0) / Math.sqrt((p0 * (1 - p0)) / n);
  return normalSf(z);
}

/** Entradas necessárias para provar a vantagem atual; null quando p ≤ empate. */
export function requiredEntries(p: number, breakEven: number, z = 1.96): number | null {
  if (!(p > breakEven)) return null;
  return Math.pow((z * Math.sqrt(p * (1 - p))) / (p - breakEven), 2);
}

// ── Qui-quadrado (gama incompleta) ──

function lnGamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const cj of c) ser += cj / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/** P(a, x) por série (x < a + 1). */
function gammaPSeries(a: number, x: number): number {
  let sum = 1 / a, del = sum, ap = a;
  for (let n = 0; n < 500; n++) {
    ap += 1; del *= x / ap; sum += del;
    if (Math.abs(del) < Math.abs(sum) * 1e-14) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - lnGamma(a));
}

/** Q(a, x) por fração contínua (x ≥ a + 1), Lentz modificado. */
function gammaQCf(a: number, x: number): number {
  const tiny = 1e-300;
  let b = x + 1 - a, c = 1 / tiny, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return Math.exp(-x + a * Math.log(x) - lnGamma(a)) * h;
}

/** P(X ≥ x) para X ~ χ²(df). */
export function chiSquareSf(x: number, df: number): number {
  if (x <= 0) return 1;
  const a = df / 2, xx = x / 2;
  return xx < a + 1 ? 1 - gammaPSeries(a, xx) : gammaQCf(a, xx);
}

// ── Benjamini-Hochberg ──

/**
 * Procedimento BH: maior k com p(k) ≤ (k/N)·q; posições 1..k são selecionadas.
 * Devolve a máscara na ordem original dos p-valores.
 */
export function benjaminiHochberg(pValues: number[], q: number): boolean[] {
  const n = pValues.length;
  const mask = new Array<boolean>(n).fill(false);
  if (n === 0) return mask;
  const order = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  let k = 0;
  for (let j = 0; j < n; j++) {
    if (order[j].p <= ((j + 1) / n) * q + 1e-12) k = j + 1;
  }
  for (let j = 0; j < k; j++) mask[order[j].i] = true;
  return mask;
}

// ── SPRT ──

export function sprtBounds(alpha: number, beta: number): { A: number; B: number } {
  return { A: Math.log((1 - beta) / alpha), B: Math.log(beta / (1 - alpha)) };
}

/** Soma ao LLR a contribuição de uma entrada. p1 = empate + δ, limitado a 0.9999. */
export function sprtStep(llr: number, win: boolean, p0: number, delta: number): number {
  const p1 = Math.min(p0 + delta, 0.9999);
  return llr + (win ? Math.log(p1 / p0) : Math.log((1 - p1) / (1 - p0)));
}

// ── Autocorrelação ──

/** Autocorrelação de lag 1 (Pearson) de uma série W/L, com p bilateral aproximado por z = r·√n. */
export function lag1Autocorr(xs: boolean[]): { r: number; p: number } {
  const n = xs.length;
  if (n < 3) return { r: 0, p: 1 };
  const v = xs.map(x => (x ? 1 : 0));
  const mean = v.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    den += (v[i] - mean) ** 2;
    if (i < n - 1) num += (v[i] - mean) * (v[i + 1] - mean);
  }
  if (den === 0) return { r: 0, p: 1 };
  const r = num / den;
  return { r, p: 2 * normalSf(Math.abs(r) * Math.sqrt(n)) };
}

// ── RNG semeado ──

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
