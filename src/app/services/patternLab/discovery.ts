import { theoreticalP } from './contracts';
import { scanPatterns, toTape } from './patternMath';
import { benjaminiHochberg, binomialSf } from './stats';
import type { PatternStats } from './types';

/**
 * Descoberta de padrões (spec 5.1 e 6): varre o histórico longo de cada volatilidade × contrato,
 * calcula o p-valor unilateral BINOMIAL EXATO de cada padrão contra o p0 TEÓRICO (D15) e filtra com
 * Benjamini-Hochberg. Função pura, sem relógio nem acesso ao engine: roda igual no Worker
 * e no fallback síncrono (D20).
 */

export interface DiscoveryInput {
  /** Dígitos crus por volatilidade, em ordem crescente de epoch. */
  histories: Record<string, number[]>;
  keys: string[];
  minLen: number;
  maxLen: number;
  maxGales: number;
  /** Ocorrências mínimas para o padrão entrar nos testes (e em N). */
  bhMinOcc: number;
  /** FDR (0,01–0,10). */
  q: number;
}

export interface DiscoveryCandidate {
  sym: string;
  key: string;
  pattern: string;
  pValue: number;
  /** Estatísticas de descoberta (não se misturam com as de validação). */
  stats: PatternStats;
}

export interface DiscoveryResult {
  /** Total de testes da rodada, a base do BH. */
  N: number;
  /** Aprovados pelo BH, p-valor crescente. */
  candidates: DiscoveryCandidate[];
}

/** Sem histórico de pelo menos isto, a descoberta é pulada para o sym (foco de revisão 3). */
export const MIN_DISCOVERY_HISTORY = 500;

export function discover(input: DiscoveryInput): DiscoveryResult {
  const tests: DiscoveryCandidate[] = [];
  for (const sym of Object.keys(input.histories).sort()) {
    const digits = input.histories[sym];
    if (!digits || digits.length < MIN_DISCOVERY_HISTORY) continue;
    for (const key of input.keys) {
      const p0 = theoreticalP(key);
      const scanned = scanPatterns(toTape(digits, key), input.minLen, input.maxLen, input.maxGales);
      for (const [pattern, st] of scanned) {
        if (st.occurrences < input.bhMinOcc) continue;
        const { outcomes: _o, entryIdx: _e, ...stats } = st;
        tests.push({ sym, key, pattern, pValue: binomialSf(st.wins, st.occurrences, p0), stats });
      }
    }
  }
  if (!tests.length) return { N: 0, candidates: [] };
  const mask = benjaminiHochberg(tests.map(t => t.pValue), input.q);
  const candidates = tests.filter((_, i) => mask[i]).sort(compareCandidates);
  return { N: tests.length, candidates };
}

function compareCandidates(a: DiscoveryCandidate, b: DiscoveryCandidate): number {
  return a.pValue - b.pValue
    || a.sym.localeCompare(b.sym) || a.key.localeCompare(b.key) || a.pattern.localeCompare(b.pattern);
}
