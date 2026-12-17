import { describe, it, expect } from 'vitest';
import { PaperOperator, type OperatorParams, type OperatorTickCtx } from '../app/services/patternLab/decision';
import { PaperLedger } from '../app/services/patternLab/ledger';
import type { LabTradeMeta } from '../app/services/patternLab/types';

const META: LabTradeMeta = {
  kind: 'padrao', origins: ['janela'], status: null, rank: 1, patternLen: 4, wilson: 0.7, margin: 0.01,
  marginKind: 'estimada', expectationPer1: 0.01, windowSize: 300, validationEntries: null, llr: null, costPer1: -0.04, costRank: 1,
};
const PARAMS: OperatorParams = { stake: 1, galeMult: 2, maxGales: 2, stopWin: 20, stopLoss: 20 };
// over:1 → W = dígito > 1
const W = 5, L = 0;
const SYM = 'R_100', KEY = 'over:1';

function setup(over: { params?: Partial<OperatorParams>; payout?: number | null; start?: number } = {}) {
  const ledger = new PaperLedger(over.start ?? 100);
  const op = new PaperOperator(ledger);
  const params = { ...PARAMS, ...over.params };
  let payout: number | null = over.payout === undefined ? 0.2 : over.payout;
  let seq = 0;
  const tick = (digit: number, sym = SYM) => {
    seq++;
    const ctx: OperatorTickCtx = { payout, params, now: '2026-11-28T15:00:00.000Z', seq, metaFor: () => META };
    return op.onTick(sym, digit, ctx);
  };
  const feed = (...digits: number[]) => digits.map(d => tick(d));
  return { ledger, op, tick, feed, setPayout: (p: number | null) => { payout = p; } };
}
const toDigits = (s: string) => s.split('').map(c => (c === 'W' ? W : L));

describe('PaperOperator — entrada e liquidação', () => {
  it('abre a entrada quando o padrão completa e liquida no PRÓXIMO tick, com o payout da entrada', () => {
    const { op, feed, ledger } = setup();
    expect(op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []).ok).toBe(true);
    feed(...toDigits('WWW'));
    expect(op.phase()).toBe('waiting');
    feed(L); // completa WWWL → abre
    expect(op.phase()).toBe('pending');
    expect(ledger.records).toHaveLength(0); // ainda não liquidou
    const [rec] = feed(7);                  // próximo tick: 7 → W
    expect(rec).not.toBeNull();
    expect(rec).toMatchObject({ result: 'WIN', stake: 1, baseStake: 1, galeLevel: 0, payout: 0.2, entryDigit: L, exitDigit: 7, mode: 'PAPEL', sym: SYM, key: KEY, pattern: 'WWWL' });
    expect(rec!.profit).toBeCloseTo(0.2, 10);
    expect(ledger.balance).toBeCloseTo(100.2, 10);
    expect(op.phase()).toBe('waiting');
  });

  it('o dígito do tick de entrada não decide: só o seguinte', () => {
    const { feed, op, ledger } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));
    feed(L); // próximo é L → perde
    expect(ledger.records[0].result).toBe('LOSS');
    expect(ledger.records[0].profit).toBe(-1);
  });

  it('padrão já completo antes de travar não dispara; só completa depois', () => {
    const { op, feed } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, toDigits('WWWL'));
    expect(op.phase()).toBe('waiting');
    feed(W);
    expect(op.phase()).toBe('waiting');
  });

  it('semente com L−1 resultados já formados: o próximo tick completa', () => {
    const { op, feed } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, toDigits('LLWWW'));
    feed(L);
    expect(op.phase()).toBe('pending');
  });

  it('tick de outra volatilidade não conta nem liquida', () => {
    const { op, feed, tick, ledger } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));
    expect(tick(7, 'R_50')).toBeNull();
    expect(op.phase()).toBe('pending');
    expect(ledger.records).toHaveLength(0);
  });

  it('sem payout no tick de disparo: não entra e conta a omissão', () => {
    const { op, feed, setPayout } = setup({ payout: null });
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));
    expect(op.phase()).toBe('waiting');
    expect(op.skippedNoPayout).toBe(1);
    setPayout(0.2);
  });

  it('saldo menor que o stake: não entra e avisa', () => {
    const { op, feed } = setup({ start: 0.5 });
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));
    expect(op.phase()).toBe('stopped');
    expect(op.stopReason).toMatch(/saldo/i);
  });
});

describe('PaperOperator — gale (D1, D2)', () => {
  it('loss sobe o gale e o stake; a entrada só reabre quando o padrão se forma de novo', () => {
    const { op, feed, ledger } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));
    feed(L);                       // loss → gale 1
    expect(op.galeLevel).toBe(1);
    expect(op.curStake).toBe(2);
    expect(op.phase()).toBe('waiting');
    feed(...toDigits('WWW'));
    expect(op.phase()).toBe('waiting'); // ainda não formou de novo
    feed(L);                       // WWWL de novo, inteiro depois da entrada → abre
    expect(op.phase()).toBe('pending');
    feed(7);
    expect(ledger.records[0]).toMatchObject({ galeLevel: 1, stake: 2, baseStake: 1, result: 'WIN' });
    expect(op.galeLevel).toBe(0);
    expect(op.curStake).toBe(1);
  });

  it('ocorrência sobreposta ao tick de entrada não vale (D2)', () => {
    const { op, feed } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'LWLW' }, []);
    feed(...toDigits('LWLW')); // abre
    feed(L);                   // loss; este tick é o tick de entrada da ocorrência
    expect(op.galeLevel).toBe(1);
    feed(...toDigits('WLW'));  // LWLW com o L = tick de entrada: sobreposto
    expect(op.phase()).toBe('waiting');
    feed(L);                   // W L W L
    feed(W);                   // L W L W inteiro depois da entrada → abre
    expect(op.phase()).toBe('pending');
  });

  it('estouro: loss no último nível encerra o ciclo e volta ao stake base', () => {
    const { op, feed, ledger } = setup({ params: { maxGales: 1 } });
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));
    feed(L);                       // nível 0 perde → gale 1
    feed(...toDigits('WWWL'));
    feed(L);                       // nível 1 perde → estouro
    expect(ledger.records).toHaveLength(2);
    expect(op.busts).toBe(1);
    expect(op.galeLevel).toBe(0);
    expect(op.curStake).toBe(1);
    expect(op.isLocked()).toBe(false);
  });
});

describe('PaperOperator — cadeado (nunca trocar no meio do ciclo)', () => {
  it('bloqueia select e clear com entrada pendente ou gale em curso', () => {
    const { op, feed } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));     // pendente
    expect(op.isLocked()).toBe(true);
    expect(op.select({ sym: 'R_50', key: KEY, pattern: 'WWWL' }, [])).toMatchObject({ ok: false });
    expect(op.clear()).toMatchObject({ ok: false });
    feed(L);                       // loss → gale 1, ainda travado
    expect(op.isLocked()).toBe(true);
    expect(op.selection?.sym).toBe(SYM);
  });

  it('destravado entre ciclos: troca e limpa permitidas', () => {
    const { op } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    expect(op.isLocked()).toBe(false);
    expect(op.select({ sym: 'R_50', key: KEY, pattern: 'LLLW' }, []).ok).toBe(true);
    expect(op.selection).toMatchObject({ sym: 'R_50', pattern: 'LLLW' });
    expect(op.clear().ok).toBe(true);
    expect(op.selection).toBeNull();
    expect(op.phase()).toBe('idle');
  });

  it('rejeita seleção inválida', () => {
    const { op } = setup();
    expect(op.select({ sym: SYM, key: KEY, pattern: 'WW' }, [])).toMatchObject({ ok: false });
    expect(op.select({ sym: SYM, key: 'over:9', pattern: 'WWWL' }, [])).toMatchObject({ ok: false });
  });
});

describe('PaperOperator — stop win/loss sobre o saldo de papel (D4)', () => {
  it('stop loss: para de abrir entradas e explica', () => {
    const { op, feed } = setup({ params: { stopLoss: 1, maxGales: 0 } });
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));
    feed(L);                       // perde $1 → pnl −1 ≤ −stopLoss
    feed(...toDigits('WWWL'));
    expect(op.phase()).toBe('stopped');
    expect(op.stopReason).toMatch(/stop loss/i);
  });

  it('stop win', () => {
    const { op, feed } = setup({ params: { stopWin: 0.2 }, payout: 0.2 });
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));
    feed(7);                       // +0,20 ≥ stopWin
    feed(...toDigits('WWWL'));
    expect(op.phase()).toBe('stopped');
    expect(op.stopReason).toMatch(/stop win/i);
  });

  it('ZERAR PAPEL libera o stop', () => {
    const { op, feed, ledger } = setup({ params: { stopLoss: 1, maxGales: 0 } });
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'));
    feed(L);
    feed(...toDigits('WWWL'));
    expect(op.phase()).toBe('stopped');
    ledger.reset(100);
    op.resetCycle();
    expect(op.phase()).toBe('waiting');
    expect(op.stopReason).toBeNull();
  });
});

describe('PaperOperator — frequência de entradas', () => {
  it('entriesInLast conta as entradas dos últimos N ticks do par', () => {
    const { op, feed } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'), 7); // 1 entrada (seq 4)
    feed(...toDigits('WWWL'), 7); // outra (seq 9)
    expect(op.entriesInLast(SYM, KEY, 10, 500)).toBe(2);
    expect(op.entriesInLast(SYM, KEY, 10, 1)).toBe(0);
    expect(op.entriesInLast(SYM, KEY, 10, 3)).toBe(1);
    expect(op.entriesInLast('R_50', KEY, 10, 500)).toBe(0);
  });

  it('ZERAR PAPEL (resetCycle) não zera a frequência usada pelo controle (D30)', () => {
    const { op, feed } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    feed(...toDigits('WWWL'), 7);
    op.resetCycle();
    expect(op.entriesInLast(SYM, KEY, 5, 500)).toBe(1);
  });
});

describe('PaperOperator — estado gravado (#18)', () => {
  const SEL = { sym: SYM, key: KEY, pattern: 'WWWL' };

  it('recarregar no meio do gale mantém alvo, nível, stake e estouros; o gale reentra com o stake certo', () => {
    const a = setup();
    a.op.select(SEL, []);
    a.feed(...toDigits('WWWL'));
    a.feed(L);                              // perde: gale 1
    expect(a.op.galeLevel).toBe(1);
    const snap = JSON.parse(JSON.stringify(a.op.snapshotState()));

    const b = setup();
    b.op.restoreState(snap);
    expect(b.op.selection).toEqual(SEL);
    expect(b.op.galeLevel).toBe(1);
    expect(b.op.curStake).toBe(2);
    expect(b.op.isLocked()).toBe(true);
    b.feed(...toDigits('WWWL'));            // padrão reforma
    expect(b.op.phase()).toBe('pending');
    const [rec] = b.feed(7);
    expect(rec).toMatchObject({ galeLevel: 1, stake: 2, baseStake: 1, result: 'WIN' });
  });

  it('entrada de papel aberta no momento da gravação é descartada (o gale volta ao último nível liquidado)', () => {
    const a = setup();
    a.op.select(SEL, []);
    a.feed(...toDigits('WWWL'));
    expect(a.op.phase()).toBe('pending');
    const b = setup();
    b.op.restoreState(JSON.parse(JSON.stringify(a.op.snapshotState())));
    expect(b.op.phase()).toBe('waiting');
    expect(b.op.galeLevel).toBe(0);
    expect(b.op.selection).toEqual(SEL);
  });

  it('em REAL só a seleção sobrevive: o ciclo real não existe depois de recarregar', () => {
    const a = setup();
    a.op.setMode('REAL');
    a.op.select(SEL, []);
    const b = setup();
    b.op.restoreState(JSON.parse(JSON.stringify(a.op.snapshotState())));
    expect(b.op.mode).toBe('PAPEL');
    expect(b.op.selection).toEqual(SEL);
    expect(b.op.galeLevel).toBe(0);
  });

  it('guarda estouros, puladas sem payout e o stop do papel', () => {
    const a = setup({ params: { maxGales: 0, stopLoss: 1 }, start: 100 });
    a.op.select(SEL, []);
    a.feed(...toDigits('WWWL'));
    a.feed(L);                              // perde e bate o stop (maxGales 0 ⇒ estouro)
    expect(a.op.busts).toBe(1);
    expect(a.op.stopReason).toMatch(/Stop Loss/);
    const b = setup();
    b.op.restoreState(JSON.parse(JSON.stringify(a.op.snapshotState())));
    expect(b.op.busts).toBe(1);
    expect(b.op.stopReason).toMatch(/Stop Loss/);
  });

  it('snapshot corrompido nunca lança e não deixa estado pela metade', () => {
    for (const bad of [null, undefined, 5, 'x', {}, { selection: 3 }, { selection: { sym: 'R_100', key: 'over:9', pattern: 'WWWL' } },
      { selection: SEL, galeLevel: -2 }, { selection: SEL, galeLevel: 'a' }, { selection: { ...SEL, pattern: 'WW' } }]) {
      const b = setup();
      expect(() => b.op.restoreState(bad)).not.toThrow();
      expect(b.op.galeLevel).toBe(0);
      expect(b.op.isLocked()).toBe(false);
    }
  });

  it('gale restaurado sem seleção válida é ignorado', () => {
    const b = setup();
    b.op.restoreState({ galeLevel: 2, curStake: 4 });
    expect(b.op.galeLevel).toBe(0);
    expect(b.op.selection).toBeNull();
  });
});

describe('PaperOperator — frequência só do papel (D41)', () => {
  it('entrada REAL não entra na taxa do controle', () => {
    const { op } = setup();
    op.select({ sym: SYM, key: KEY, pattern: 'WWWL' }, []);
    expect(op.setMode('REAL')).toBe(true);
    let seq = 0;
    for (const d of toDigits('WWWL')) {
      op.onTick(SYM, d, { payout: 0.2, params: PARAMS, now: '2026-11-28T15:00:00.000Z', seq: ++seq, metaFor: () => META, fireReal: () => true });
    }
    expect(op.phase()).toBe('pending');
    expect(op.entriesInLast(SYM, KEY, seq, 500)).toBe(0);
  });
});
