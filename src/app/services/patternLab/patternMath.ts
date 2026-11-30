import { outcomeOf } from './contracts';
import { requiredEntries, wilsonLowerBound } from './stats';
import type { PatternStats, ScoredStats } from './types';

// ── Texto do padrão ──

export function normalizePattern(text: string): string {
  return text.replace(/\s+/g, '').toUpperCase();
}

export function validatePattern(p: string, minLen: number, maxLen: number): string | null {
  const n = normalizePattern(p);
  if (!/^[WL]*$/.test(n)) return 'Use apenas W e L.';
  if (n.length < minLen) return `Padrão muito curto. Mínimo de ${minLen} resultados.`;
  if (n.length > maxLen) return `Padrão muito longo. Máximo de ${maxLen} resultados.`;
  return null;
}

export function formatPattern(p: string): string {
  return p.split('').join(' ');
}

export function allPatterns(len: number): string[] {
  const out: string[] = [];
  for (let code = 0; code < 1 << len; code++) out.push(codeToPattern(code, len));
  return out;
}

function codeToPattern(code: number, len: number): string {
  let s = '';
  for (let b = len - 1; b >= 0; b--) s += (code >> b) & 1 ? 'W' : 'L';
  return s;
}

// ── Fita ──

/** Converte dígitos crus em W (true) / L (false) para o contrato. */
export function toTape(digits: number[], key: string): boolean[] {
  return digits.map(d => outcomeOf(d, key));
}

export function naturalRate(tape: boolean[]): number {
  if (!tape.length) return 0;
  let w = 0;
  for (const x of tape) if (x) w++;
  return w / tape.length;
}

/** Maior sequência crua de L da fita. */
export function rawMaxLossRun(tape: boolean[]): number {
  let max = 0, run = 0;
  for (const x of tape) { run = x ? 0 : run + 1; if (run > max) max = run; }
  return max;
}

// ── Sequências de loss e estouros de gale ──

/**
 * `outcomes` = resultados das entradas de um padrão (true = W). Cada corrida de k losses
 * estoura `floor(k / (maxGales + 1))` ciclos de gale.
 */
export function streakStats(outcomes: boolean[], maxGales: number): { max: number; min: number; avg: number; busts: number } {
  const runs: number[] = [];
  let run = 0;
  for (const w of outcomes) {
    if (w) { if (run > 0) runs.push(run); run = 0; } else run++;
  }
  if (run > 0) runs.push(run);
  if (!runs.length) return { max: 0, min: 0, avg: 0, busts: 0 };
  const cycle = maxGales + 1;
  return {
    max: Math.max(...runs),
    min: Math.min(...runs),
    avg: runs.reduce((a, b) => a + b, 0) / runs.length,
    busts: runs.reduce((a, k) => a + Math.floor(k / cycle), 0),
  };
}

// ── Varredura ──

export interface ScannedPattern extends PatternStats {
  /** Resultado de cada entrada (true = W), em ordem. */
  outcomes: boolean[];
  /** Índice, na fita, do tick de entrada de cada ocorrência (o tick seguinte ao padrão). */
  entryIdx: number[];
}

/**
 * Varredura em uma passada por comprimento, com código binário rolante (W=1).
 * Ocorrência = padrão formado nos últimos L ticks; a entrada é o tick seguinte.
 * Depois de uma entrada, a próxima ocorrência só vale se o padrão se formar inteiro
 * DEPOIS do tick de entrada (decisões 1 e 2 do cliente). O(n × comprimentos).
 * `fromEntry`: só contam ocorrências com entrada nesse índice ou depois; as anteriores nem
 * bloqueiam (a fita pode trazer `maxLen` ticks antes da janela para o padrão que começa antes, #16).
 */
export function scanPatterns(tape: boolean[], minLen: number, maxLen: number, maxGales: number, fromEntry = 0): Map<string, ScannedPattern> {
  const result = new Map<string, ScannedPattern>();
  const n = tape.length;
  for (let L = minLen; L <= maxLen; L++) {
    if (n < L + 1) continue;
    const mask = (1 << L) - 1;
    const nextAllowed = new Int32Array(1 << L);
    const outcomes = new Map<number, boolean[]>();
    const entries = new Map<number, number[]>();
    let code = 0;
    for (let i = 0; i + 1 < n; i++) {
      code = ((code << 1) | (tape[i] ? 1 : 0)) & mask;
      if (i < L - 1 || i + 1 < fromEntry) continue;
      const start = i - L + 1;
      if (start < nextAllowed[code]) continue;
      nextAllowed[code] = i + 2;
      let o = outcomes.get(code);
      if (!o) { o = []; outcomes.set(code, o); entries.set(code, []); }
      o.push(tape[i + 1]);
      entries.get(code)!.push(i + 1);
    }
    for (const [c, o] of outcomes) {
      const wins = o.reduce((a, w) => a + (w ? 1 : 0), 0);
      const st = streakStats(o, maxGales);
      result.set(codeToPattern(c, L), {
        occurrences: o.length, wins, losses: o.length - wins,
        rawAccuracy: wins / o.length,
        maxLossStreak: st.max, minLossStreak: st.min, avgLossStreak: st.avg, galeBusts: st.busts,
        outcomes: o, entryIdx: entries.get(c)!,
      });
    }
  }
  return result;
}

/**
 * PADRÃO FORMANDO: os últimos `L−1` resultados da fita são o prefixo do padrão E o próximo
 * tick completaria uma ocorrência válida pela regra sem sobreposição (D2). Uma ocorrência
 * anterior cuja entrada cai dentro (ou depois) do início da nova janela bloqueia o disparo,
 * inclusive a que acabou de completar no último tick (entrada ainda pendente).
 */
export function isForming(tape: boolean[], pattern: string): boolean {
  const L = pattern.length;
  const n = tape.length;
  if (L < 2 || n < L - 1) return false;
  for (let k = 0; k < L - 1; k++) {
    if (tape[n - (L - 1) + k] !== (pattern[k] === 'W')) return false;
  }
  let nextAllowed = 0;
  for (let i = L - 1; i < n; i++) {
    const start = i - L + 1;
    if (start < nextAllowed) continue;
    let match = true;
    for (let k = 0; k < L; k++) {
      if (tape[start + k] !== (pattern[k] === 'W')) { match = false; break; }
    }
    if (match) nextAllowed = i + 2;
  }
  return n - L + 1 >= nextAllowed;
}

// ── Empate e score ──

export function breakEven(payout: number | null): number | null {
  if (payout === null || !Number.isFinite(payout) || payout <= 0) return null;
  return 1 / (1 + payout);
}

export function scorePattern(s: PatternStats, naturalRateValue: number, payout: number | null, z: number): ScoredStats {
  const wilson = wilsonLowerBound(s.wins, s.occurrences, z);
  const be = breakEven(payout);
  return {
    ...s,
    wilson,
    naturalRate: naturalRateValue,
    advantagePts: (s.rawAccuracy - naturalRateValue) * 100,
    breakEven: be,
    margin: be === null ? null : wilson - be,
    expectationPer1: be === null || payout === null ? null : wilson * payout - (1 - wilson),
    requiredEntries: be === null ? null : requiredEntries(s.rawAccuracy, be, z),
  };
}
