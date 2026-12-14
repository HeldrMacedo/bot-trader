import { describe, it, expect } from 'vitest';
import { PaperOperator, type OperatorParams, type OperatorTickCtx, type RealEntryRequest } from '../app/services/patternLab/decision';
import { PaperLedger } from '../app/services/patternLab/ledger';
import type { LabTradeMeta } from '../app/services/patternLab/types';

const META: LabTradeMeta = {
  kind: 'padrao', origins: ['janela'], status: 'aprovado', rank: 1, patternLen: 4, wilson: 0.9, margin: 0.02,
  marginKind: 'validada', expectationPer1: 0.01, windowSize: 300, validationEntries: 120, llr: 3, costPer1: -0.04, costRank: 1,
};
const PARAMS: OperatorParams = { stake: 1, galeMult: 2, maxGales: 2, stopWin: 20, stopLoss: 20 };
const W = 5, L = 0, SYM = 'R_100', KEY = 'over:1';
const toDigits = (s: string) => s.split('').map(c => (c === 'W' ? W : L));

function setup(opts: { gate?: string | null; accept?: boolean } = {}) {
  const ledger = new PaperLedger(100);
  const real = new PaperLedger(0, true);
  const op = new PaperOperator(ledger, real);
  const fired: RealEntryRequest[] = [];
  let gate: string | null = opts.gate ?? null;
  let seq = 0;
  const tick = (digit: number) => {
    seq++;
    const ctx: OperatorTickCtx = {
      payout: 0.2, params: PARAMS, now: '2026-11-28T15:00:00.000Z', seq, metaFor: () => META,
      fireReal: (r) => { if (opts.accept === false) return false; fired.push(r); return true; },
      realGate: () => gate,
    };
    return op.onTick(SYM, digit, ctx);
  };
  const feed = (...d: number[]) => d.map(tick);
  const ctx = (): OperatorTickCtx => ({
    payout: 0.2, params: PARAMS, now: '2026-11-28T15:00:00.000Z', seq: ++seq, metaFor: () => META,
    fireReal: (r) => { fired.push(r); return true; }, realGate: () => gate,
  });
  return { ledger, real, op, tick, feed, fired, ctx, setGate: (g: string | null) => { gate = g; } };
}
const SEL = { sym: SYM, key: KEY, pattern: 'WWWL' };
const done = (win: boolean, stake = 1) => ({ win, profit: win ? stake * 0.2 : -stake, stake, payout: 0.2, entryDigit: L, exitDigit: win ? 7 : 0, now: '2026-11-28T15:00:01.000Z' });

describe('PaperOperator — modo REAL', () => {
  it('nasce PAPEL e só vira REAL quando destravado', () => {
    const { op } = setup();
    expect(op.mode).toBe('PAPEL');
    expect(op.setMode('REAL')).toBe(true);
    expect(op.mode).toBe('REAL');
  });

  it('manual REAL: ao completar o padrão pede a entrada e fica pendente, sem tocar o saldo de papel', () => {
    const { op, feed, fired, ledger } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({ sym: SYM, key: KEY, pattern: 'WWWL', galeLevel: 0, kind: 'over', barrier: 1 });
    expect(op.phase()).toBe('pending');
    feed(7); // o próximo tick NÃO liquida: quem liquida é o engine real
    expect(op.phase()).toBe('pending');
    expect(ledger.records).toHaveLength(0);
    expect(ledger.balance).toBe(100);
  });

  it('settleExternal grava o registro REAL sem saldo e volta a esperar', () => {
    const { op, feed, real, ledger, ctx } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    const rec = op.settleExternal(done(true), ctx());
    expect(rec).toMatchObject({ mode: 'REAL', result: 'WIN', stake: 1, balance: null, payout: 0.2 });
    expect(real.records).toHaveLength(1);
    expect(ledger.records).toHaveLength(0);
    expect(op.phase()).toBe('waiting');
    expect(op.isLocked()).toBe(false);
  });

  it('gale real: loss trava o ciclo e reentra só quando o padrão se forma de novo (D1)', () => {
    const { op, feed, fired, ctx } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.settleExternal(done(false), ctx());
    expect(op.galeLevel).toBe(1);
    expect(op.isLocked()).toBe(true);
    expect(op.select({ ...SEL, pattern: 'WWWW' }, []).ok).toBe(false);
    feed(W, W);                       // nada forma
    expect(fired).toHaveLength(1);
    feed(...toDigits('WWWL'));        // reforma
    expect(fired).toHaveLength(2);
    expect(fired[1].galeLevel).toBe(1);
    // a ordem leva o stake do nível com os parâmetros do laboratório (executor próprio, Fase 3)
    expect(fired.map(f => f.stake)).toEqual([1, 2]);
  });

  it('estouro em maxGales: conta, destrava e pede o reset do gale do engine', () => {
    const { op, feed, ctx } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    let bust = false;
    for (let lvl = 0; lvl <= 2; lvl++) {
      feed(...toDigits('WWWL'));
      const c = ctx();
      op.settleExternal(done(false, 2 ** lvl), c);
      bust = op.lastBust;
      feed(W, W, W);
    }
    expect(bust).toBe(true);
    expect(op.busts).toBe(1);
    expect(op.galeLevel).toBe(0);
    expect(op.isLocked()).toBe(false);
  });

  it('REAL com porta fechada (stop, ocupado, robô clássico ligado) não dispara e não trava', () => {
    const { op, feed, fired } = setup({ gate: 'Stop Loss do real atingido.' });
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    expect(fired).toHaveLength(0);
    expect(op.phase()).toBe('waiting');
    expect(op.gateReason).toBe('Stop Loss do real atingido.');
    expect(op.isLocked()).toBe(false);
  });

  it('pedido recusado pela ponte não deixa pendência', () => {
    const { op, feed } = setup({ accept: false });
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    expect(op.phase()).toBe('waiting');
    expect(op.isLocked()).toBe(false);
  });

  it('pedido recusado pela ponte deixa o motivo em gateReason (o ciclo não fica mudo)', () => {
    const { op, feed } = setup({ accept: false });
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    expect(op.gateReason).toMatch(/recusad/i);
  });

  it('abortExternal (erro de compra) libera sem contar gale nem estouro', () => {
    const { op, feed } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal();
    expect(op.phase()).toBe('waiting');
    expect(op.galeLevel).toBe(0);
    expect(op.busts).toBe(0);
  });

  it('abortExternal com motivo da Deriv deixa o motivo em gateReason', () => {
    const { op, feed } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal(false, 'Saldo insuficiente');
    expect(op.gateReason).toBe('Compra recusada pela Deriv: Saldo insuficiente');
  });

  it('metaFor que lança não deixa ordem real enviada sem pendência', () => {
    const { op, ctx, fired } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    const bad = (): OperatorTickCtx => ({ ...ctx(), metaFor: () => { throw new Error('meta'); } });
    expect(() => toDigits('WWWL').forEach(d => op.onTick(SYM, d, bad()))).toThrow('meta');
    expect(fired).toHaveLength(0);
  });

  it('setMode é recusado no meio do ciclo (pendente ou gale)', () => {
    const { op, feed, ctx } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    expect(op.setMode('PAPEL')).toBe(false);
    op.settleExternal(done(false), ctx());
    expect(op.setMode('PAPEL')).toBe(false);
    expect(op.mode).toBe('REAL');
  });

  it('REAL não aplica stop do papel (saldo de papel não decide o real)', () => {
    const { op, feed, ctx, fired } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    for (let i = 0; i < 3; i++) { feed(...toDigits('WWWL')); op.settleExternal(done(false, 5), ctx()); feed(W, W, W); }
    expect(op.stopReason).toBeNull();
    expect(fired.length).toBeGreaterThan(0);
  });
});

describe('PaperOperator — adopt (automático)', () => {
  it('abre na hora, com a seleção do candidato, em PAPEL e liquida no tick seguinte', () => {
    const { op, tick, ledger, ctx } = setup();
    const r = op.adopt(SEL, L, ctx());
    expect(r.ok).toBe(true);
    expect(op.phase()).toBe('pending');
    const rec = tick(7);
    expect(rec).toMatchObject({ result: 'WIN', pattern: 'WWWL', mode: 'PAPEL' });
    expect(ledger.records).toHaveLength(1);
  });

  it('adopt em REAL pede a entrada', () => {
    const { op, fired, ctx } = setup();
    op.setMode('REAL');
    expect(op.adopt(SEL, L, ctx()).ok).toBe(true);
    expect(fired).toHaveLength(1);
    expect(op.phase()).toBe('pending');
  });

  it('com ciclo em andamento só adota o alvo travado: mudança de ranking é ignorada', () => {
    const { op, ctx } = setup();
    op.adopt(SEL, L, ctx());
    expect(op.adopt({ ...SEL, pattern: 'WWWW' }, W, ctx()).ok).toBe(false);
    expect(op.selection!.pattern).toBe('WWWL');
  });

  it('gale: depois da derrota adota de novo o mesmo alvo no próximo disparo', () => {
    const { op, tick, ctx } = setup();
    op.adopt(SEL, L, ctx());
    tick(L);                                  // perde → nível 1
    expect(op.galeLevel).toBe(1);
    expect(op.adopt(SEL, L, ctx()).ok).toBe(true);
    expect(op.phase()).toBe('pending');
    const rec = tick(7);
    expect(rec).toMatchObject({ galeLevel: 1, stake: 2, result: 'WIN' });
  });

  it('adopt sem payout é recusado e conta como pulada', () => {
    const { op } = setup();
    const c = { payout: null, params: PARAMS, now: 'x', seq: 1, metaFor: () => META } as OperatorTickCtx;
    expect(op.adopt(SEL, L, c).ok).toBe(false);
    expect(op.skippedNoPayout).toBe(1);
  });

  it('o auto libera a seleção ao terminar o ciclo (release)', () => {
    const { op, tick, ctx } = setup();
    op.adopt(SEL, L, ctx());
    tick(7);
    expect(op.isLocked()).toBe(false);
    op.clear();
    expect(op.selection).toBeNull();
  });
});

describe('stop do papel não vaza para o REAL (#34)', () => {
  it('stop do papel atingido: ao trocar para REAL o stop some e o REAL entra', () => {
    const ledger = new PaperLedger(100);
    const op = new PaperOperator(ledger);
    const fired: RealEntryRequest[] = [];
    let seq = 0;
    const params = { ...PARAMS, stopLoss: 1, maxGales: 0 };
    const ctx = (): OperatorTickCtx => ({ payout: 0.2, params, now: 'x', seq: ++seq, metaFor: () => META, fireReal: (r) => { fired.push(r); return true; }, realGate: () => null });
    op.select(SEL, []);
    [W, W, W, L, L].forEach(d => op.onTick(SYM, d, ctx())); // papel perde $1 = stop
    expect(op.stopReason).toMatch(/Stop Loss/);
    expect(op.setMode('REAL')).toBe(true);
    expect(op.stopReason).toBeNull();
    [W, W, W, L].forEach(d => op.onTick(SYM, d, ctx()));
    expect(fired).toHaveLength(1);
  });
});

describe('PaperOperator — resultado real tardio (#33)', () => {
  it('abortExternal guarda a entrada; restoreAborted a recoloca e o resultado segue o ciclo normal', () => {
    const { op, feed, ctx, real, fired } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal(true);                           // timeout: sem resultado ainda
    expect(op.phase()).toBe('waiting');
    expect(op.restoreAborted()).toBe(true);
    expect(op.phase()).toBe('pending');
    const rec = op.settleExternal(done(false), ctx());
    expect(rec).toMatchObject({ mode: 'REAL', result: 'LOSS' });
    expect(real.records).toHaveLength(1);
    expect(op.galeLevel).toBe(1);                 // perda tardia sobe o gale
    feed(W, ...toDigits('WWWL'));
    expect(fired[fired.length - 1].galeLevel).toBe(1);
  });

  it('vitória tardia zera o ciclo', () => {
    const { op, feed, ctx } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal(true);
    op.restoreAborted();
    op.settleExternal(done(true), ctx());
    expect(op.galeLevel).toBe(0);
    expect(op.isLocked()).toBe(false);
  });

  it('I1: depois de Encerrar ciclo o resultado tardio não ressuscita o ciclo (só registro)', () => {
    const { op, feed, ctx, real } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.settleExternal(done(false), ctx());       // gale 1
    feed(...toDigits('WWWL'));
    op.abortExternal(true);                      // timeout no gale 1
    expect(op.endCycle()).toBe(true);
    expect(op.restoreAborted()).toBe(false);
    expect(op.logLate(done(false), ctx())).not.toBeNull();
    expect(op.galeLevel).toBe(0);
    expect(real.records[0]).toMatchObject({ result: 'LOSS', galeLevel: 1 });
  });

  it('I1: voltar ao PAPEL na espera manda o resultado tardio só ao registro do real', () => {
    const { op, feed, ctx } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal(true);
    expect(op.setMode('PAPEL')).toBe(true);
    expect(op.restoreAborted()).toBe(false);
    expect(op.logLate(done(false), ctx())).not.toBeNull();
    expect(op.galeLevel).toBe(0);
  });

  it('I1: ZERAR PAPEL também descarta o ciclo do abortado', () => {
    const { op, feed } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal(true);
    op.resetCycle();
    expect(op.restoreAborted()).toBe(false);
  });

  it('sem entrada abortada, restoreAborted devolve false', () => {
    const { op } = setup();
    expect(op.restoreAborted()).toBe(false);
  });

  it('com outra entrada já aberta não restaura (o resultado vira só registro)', () => {
    const { op, feed, ctx, real } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal(true);
    feed(W, ...toDigits('WWWL'));                 // nova entrada aberta
    expect(op.phase()).toBe('pending');
    expect(op.restoreAborted()).toBe(false);
    expect(op.logLate(done(true), ctx())).not.toBeNull();
    expect(real.records).toHaveLength(1);
    expect(op.phase()).toBe('pending');           // a entrada nova segue intacta
  });

  it('a entrada abortada só vale uma vez', () => {
    const { op, feed, ctx } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal(true);
    expect(op.restoreAborted()).toBe(true);
    op.settleExternal(done(true), ctx());
    expect(op.restoreAborted()).toBe(false);
  });

  it('restaura a seleção se o automático já a tinha limpado', () => {
    const { op, feed, ctx } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal(true);
    op.clear();
    expect(op.selection).toBeNull();
    expect(op.restoreAborted()).toBe(true);
    expect(op.selection).toMatchObject(SEL);
    expect(op.settleExternal(done(true), ctx())).not.toBeNull();
  });
});

describe('erro de compra não deixa nada a esperar', () => {
  it('abortExternal sem timeout não permite restoreAborted', () => {
    const { op, feed } = setup();
    op.setMode('REAL');
    op.select(SEL, []);
    feed(...toDigits('WWWL'));
    op.abortExternal();
    expect(op.restoreAborted()).toBe(false);
  });
});
