import type { DigitRankRow } from './types';

/** Indicações por volatilidade a cada recálculo (spec dígitos D4). */
export const DIGIT_PICKS_PER_SYM = 4;

export interface NominateOptions {
  minCycles: number;
  perSym: number;
  /** Vagas na cota de padrões de dígito do livro. */
  quotaLeft: number;
  /** Payout fixo é só para análise: não indica (spec 4.3). */
  payoutSource: 'real' | 'fixo';
  /** O par já está no livro (em qualquer status): não é indicado de novo. */
  inBook(key: string, seq: string): boolean;
}

/**
 * Sequências que viram candidatas à validação sombra (spec dígitos 4.3): consistentes (lucro > 0 nos
 * três períodos), com `minCycles` ciclos no histórico inteiro, fora do livro. `rows` já vem na ordem
 * do lucro na Seleção. Puro.
 */
export function nominate(rows: DigitRankRow[], o: NominateOptions): DigitRankRow[] {
  if (o.payoutSource === 'fixo') return [];
  const max = Math.min(o.perSym, Math.max(0, o.quotaLeft));
  const out: DigitRankRow[] = [];
  for (const r of rows) {
    if (out.length >= max) break;
    if (!r.consistent || r.total.cycles < o.minCycles || o.inBook(r.key, r.seq)) continue;
    out.push(r);
  }
  return out;
}
