import { describe, it, expect } from 'vitest';
import { PaperOperator, type OperatorTickCtx } from '../app/services/patternLab/decision';
import { PaperLedger } from '../app/services/patternLab/ledger';

const ctx = (): OperatorTickCtx => ({
  payout: 0.2, params: { stake: 1, galeMult: 2, maxGales: 1, stopWin: 1000, stopLoss: 1000 },
  now: '2026-12-11T12:00:00.000Z', seq: 0, metaFor: () => ({}) as never,
});
const run = (op: PaperOperator, ds: number[]) => ds.map(d => op.onTick('R_100', d, ctx())).filter(Boolean);

describe('PaperOperator — sequência de dígitos', () => {
  it('trava 587, entra na formação e liquida no tick seguinte', () => {
    const op = new PaperOperator(new PaperLedger(100));
    expect(op.select({ sym: 'R_100', key: 'over:1', pattern: '587' }, [1, 2, 3])).toEqual({ ok: true });
    expect(run(op, [5, 8])).toHaveLength(0);
    run(op, [7]);
    expect(op.phase()).toBe('pending');
    const [rec] = run(op, [9]);
    expect(rec).toMatchObject({ pattern: '587', result: 'WIN', stake: 1 });
  });

  it('LOSS: o gale espera 587 de novo (não entra no tick seguinte)', () => {
    const op = new PaperOperator(new PaperLedger(100));
    op.select({ sym: 'R_100', key: 'over:1', pattern: '587' }, []);
    run(op, [5, 8, 7, 0]);
    expect(op.galeLevel).toBe(1);
    run(op, [3, 3, 3]);
    expect(op.phase()).not.toBe('pending');
    const recs = run(op, [5, 8, 7, 9]);
    expect(recs[0]).toMatchObject({ result: 'WIN', stake: 2, galeLevel: 1 });
  });

  it('seleção restaurada de dígito volta e entra na próxima formação (recarga da página)', () => {
    const op = new PaperOperator(new PaperLedger(100));
    op.restoreState({ selection: { sym: 'R_100', key: 'over:1', pattern: '587' }, galeLevel: 0 });
    expect(op.selection).toMatchObject({ pattern: '587' });
    op.prime('R_100', [4, 4, 5, 8].map((digit, epoch) => ({ epoch, digit })));
    run(op, [7]);
    expect(op.phase()).toBe('pending');
  });

  it('formato inválido continua recusado', () => {
    const op = new PaperOperator(new PaperLedger(100));
    expect(op.select({ sym: 'R_100', key: 'over:1', pattern: '58' }, []).ok).toBe(false);
  });
});
