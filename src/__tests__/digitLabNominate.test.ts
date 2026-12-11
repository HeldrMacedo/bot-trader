import { describe, it, expect } from 'vitest';
import { nominate, DIGIT_PICKS_PER_SYM, type NominateOptions } from '../app/services/digitLab/nominate';
import type { DigitRankRow, DigitSeqStats } from '../app/services/digitLab/types';

const st = (profit: number, cycles = 20): DigitSeqStats => ({ seq: '000', key: 'over:1', cycles, entries: cycles, wins: cycles, busts: 0, accuracy: 1, wilson: 0.9, profit });
const row = (seq: string, o: { consistent?: boolean; cycles?: number; key?: string } = {}): DigitRankRow => ({
  seq, key: o.key ?? 'over:1', total: st(10, o.cycles ?? 20), discovery: st(1), selection: st(1), validation: st(o.consistent === false ? -1 : 1),
  consistent: o.consistent ?? true, fellInValidation: false,
});
const OPTS: NominateOptions = { minCycles: 10, perSym: DIGIT_PICKS_PER_SYM, quotaLeft: 40, payoutSource: 'real', inBook: () => false };

describe('nominate', () => {
  it('só consistentes com ciclos mínimos, na ordem recebida, até 4', () => {
    const rows = [row('111'), row('222', { consistent: false }), row('333', { cycles: 5 }), row('444'), row('555'), row('666'), row('777')];
    expect(nominate(rows, OPTS).map(r => r.seq)).toEqual(['111', '444', '555', '666']);
  });

  it('payout fixo não indica nada', () => {
    expect(nominate([row('111')], { ...OPTS, payoutSource: 'fixo' })).toEqual([]);
  });

  it('não reindica o que já está no livro', () => {
    const r = nominate([row('111'), row('222')], { ...OPTS, inBook: (_k, s) => s === '111' });
    expect(r.map(x => x.seq)).toEqual(['222']);
  });

  it('a cota limita as indicações; cota zerada não indica', () => {
    const rows = [row('111'), row('222'), row('333')];
    expect(nominate(rows, { ...OPTS, quotaLeft: 2 }).map(r => r.seq)).toEqual(['111', '222']);
    expect(nominate(rows, { ...OPTS, quotaLeft: 0 })).toEqual([]);
  });
});
