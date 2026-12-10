import { describe, it, expect } from 'vitest';
import { PaperOperator, type OperatorParams, type OperatorSelection, type OperatorTickCtx, type RealEntryRequest } from '../app/services/patternLab/decision';
import { PaperLedger } from '../app/services/patternLab/ledger';
import type { LabTradeMeta } from '../app/services/patternLab/types';

const META: LabTradeMeta = {
  kind: 'padrao', origins: ['janela'], status: null, rank: 1, patternLen: 4, wilson: 0.7, margin: 0.01,
  marginKind: 'estimada', expectationPer1: 0.01, windowSize: 300, validationEntries: null, llr: null, costPer1: -0.04, costRank: 1,
};
const PARAMS: OperatorParams = { stake: 1, galeMult: 2, maxGales: 2, stopWin: 20, stopLoss: 20 };
// over:1 → W = dígito > 1
const W = 5, L = 0, SYM = 'R_100', KEY = 'over:1';
const toDigits = (s: string) => s.split('').map(c => (c === 'W' ? W : L));
const SEL = { sym: SYM, key: KEY, pattern: 'WWWL' };

function setup(opts: { open?: boolean; real?: boolean; realGate?: string | null } = {}) {
  const ledger = new PaperLedger(100);
  const op = new PaperOperator(ledger);
  let open = opts.open ?? false;
  const virtuals: Array<{ sel: OperatorSelection; win: boolean }> = [];
  const opened: Array<{ sel: OperatorSelection; galeLevel: number }> = [];
  const fired: RealEntryRequest[] = [];
  let seq = 0;
  const tick = (digit: number, sym = SYM) => {
    seq++;
    const ctx: OperatorTickCtx = {
      payout: 0.2, params: PARAMS, now: '2026-12-10T15:00:00.000Z', seq, metaFor: () => META,
      entryGate: () => open,
      onVirtual: (sel, win) => virtuals.push({ sel, win }),
      onEntryOpened: (sel, galeLevel) => opened.push({ sel, galeLevel }),
      fireReal: (r) => { fired.push(r); return true; },
      realGate: () => opts.realGate ?? null,
    };
    return op.onTick(sym, digit, ctx);
  };
  const feed = (...d: number[]) => d.map(x => tick(x));
  if (opts.real) op.setMode('REAL');
  op.select(SEL, []);
  return { op, ledger, tick, feed, virtuals, opened, fired, setOpen: (v: boolean) => { open = v; } };
}

describe('PaperOperator — porta do loss virtual', () => {
  it('porta fechada: a formação não abre entrada, não mexe no saldo e o tick seguinte vira evento virtual', () => {
    const { op, ledger, feed, virtuals, opened } = setup();
    feed(...toDigits('WWWL'));
    expect(op.phase()).toBe('waiting');
    expect(opened).toHaveLength(0);
    feed(L); // tick seguinte: LOSS virtual
    expect(virtuals).toEqual([{ sel: SEL, win: false }]);
    expect(ledger.records).toHaveLength(0);
    expect(ledger.balance).toBe(100);
  });

  it('porta aberta: a entrada abre normalmente e avisa a abertura do ciclo', () => {
    const { op, feed, opened, virtuals } = setup({ open: true });
    feed(...toDigits('WWWL'));
    expect(op.phase()).toBe('pending');
    expect(opened).toEqual([{ sel: SEL, galeLevel: 0 }]);
    expect(virtuals).toHaveLength(0);
  });

  it('gale (nível > 0) entra mesmo com a porta fechada', () => {
    const { op, feed, setOpen, opened } = setup({ open: true });
    feed(...toDigits('WWWL'), L); // entra e perde → gale 1
    expect(op.galeLevel).toBe(1);
    setOpen(false);
    feed(...toDigits('WWWL')); // padrão forma de novo
    expect(op.phase()).toBe('pending');
    expect(opened.map(o => o.galeLevel)).toEqual([0, 1]);
  });

  it('formação virtual não se sobrepõe à seguinte (D2): o tick da formação não conta para a próxima', () => {
    const { feed, virtuals } = setup();
    // WWWL forma (virtual) e o W seguinte liquida; um WWWL que usa esse W não é nova formação
    feed(...toDigits('WWWLW'));
    expect(virtuals).toHaveLength(1);
    feed(...toDigits('WWL'), L);
    expect(virtuals).toHaveLength(1);
    // formação inteira depois da liquidação vale
    feed(...toDigits('WWWL'), W);
    expect(virtuals).toHaveLength(2);
  });

  it('padrão travado de outra volatilidade não recebe evento virtual', () => {
    const { tick, virtuals } = setup();
    for (const d of toDigits('WWWLL')) tick(d, 'R_75');
    expect(virtuals).toHaveLength(0);
  });

  it('trocar seleção, encerrar ciclo e ZERAR descartam a formação virtual pendente', () => {
    for (const act of ['select', 'end', 'reset'] as const) {
      const { op, feed, virtuals } = setup();
      feed(...toDigits('WWWL'));
      if (act === 'select') op.select({ ...SEL, pattern: 'LLLL' }, []);
      if (act === 'end') op.endCycle();
      if (act === 'reset') op.resetCycle();
      feed(L);
      expect(virtuals).toHaveLength(0);
    }
  });

  it('continua contando com o stop atingido (LV6): só a entrada fica bloqueada', () => {
    const { op, feed, virtuals } = setup();
    op.stopReason = 'Stop loss atingido.';
    feed(...toDigits('WWWL'), L);
    expect(virtuals).toHaveLength(1);
  });

  it('REAL: porta fechada não chama a ponte', () => {
    const { feed, fired, virtuals } = setup({ real: true });
    feed(...toDigits('WWWL'), L);
    expect(fired).toHaveLength(0);
    expect(virtuals).toHaveLength(1);
  });

  it('REAL: porta aberta chama a ponte e avisa a abertura', () => {
    const { feed, fired, opened } = setup({ real: true, open: true });
    feed(...toDigits('WWWL'));
    expect(fired).toHaveLength(1);
    expect(opened).toHaveLength(1);
  });

  it('sem entryGate (laboratório sem loss virtual) o comportamento é o de hoje', () => {
    const ledger = new PaperLedger(100);
    const op = new PaperOperator(ledger);
    op.select(SEL, []);
    let seq = 0;
    for (const d of toDigits('WWWL')) op.onTick(SYM, d, { payout: 0.2, params: PARAMS, now: 'x', seq: ++seq, metaFor: () => META });
    expect(op.phase()).toBe('pending');
  });
});
