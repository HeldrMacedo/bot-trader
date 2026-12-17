import { describe, it, expect } from 'vitest';
import { ControlGroup, controlRate, type ControlTickCtx } from '../app/services/patternLab/control';
import { mulberry32 } from '../app/services/patternLab/stats';
import type { LabTradeMeta } from '../app/services/patternLab/types';

const META: LabTradeMeta = {
  kind: 'controle', origins: [], status: null, rank: null, patternLen: 0, wilson: null, margin: null,
  marginKind: 'estimada', expectationPer1: null, windowSize: 300, validationEntries: null, llr: null, costPer1: null, costRank: null,
};
const digits = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };

function ctx(over: Partial<ControlTickCtx> = {}): ControlTickCtx {
  return {
    keys: ['over:1', 'under:7'],
    payoutFor: () => 0.2,
    rateFor: () => 0.1,
    params: { galeMult: 2, maxGales: 2 },
    now: '2026-11-28T15:00:00.000Z',
    metaFor: () => META,
    ...over,
  };
}
function run(g: ControlGroup, ds: number[], c: ControlTickCtx = ctx(), sym = 'R_100') {
  for (const d of ds) g.onTick(sym, d, c);
}

describe('controlRate', () => {
  it('entradas ÷ 500; sem entradas usa 1/16; nunca passa de 1', () => {
    expect(controlRate(25)).toBeCloseTo(0.05, 10);
    expect(controlRate(0)).toBeCloseTo(1 / 16, 10);
    expect(controlRate(900)).toBe(1);
  });
});

describe('ControlGroup', () => {
  it('mesma seed, mesmas entradas', () => {
    const ds = digits(3000, 9);
    const a = new ControlGroup(42), b = new ControlGroup(42);
    run(a, ds); run(b, ds);
    expect(a.records.map(r => [r.key, r.exitDigit, r.stake])).toEqual(b.records.map(r => [r.key, r.exitDigit, r.stake]));
    expect(a.totals()).toEqual(b.totals());
    expect(a.totals().entries).toBeGreaterThan(0);
  });

  it('seed diferente muda as entradas', () => {
    const ds = digits(3000, 9);
    const a = new ControlGroup(1), b = new ControlGroup(2);
    run(a, ds); run(b, ds);
    expect(a.records.map(r => r.id)).not.toEqual(b.records.map(r => r.id).concat(-1));
    expect(JSON.stringify(a.records.map(r => r.exitDigit))).not.toBe(JSON.stringify(b.records.map(r => r.exitDigit)));
  });

  it('o resultado de um par não depende dos outros pares ativos', () => {
    const ds = digits(2000, 4);
    const a = new ControlGroup(7), b = new ControlGroup(7);
    run(a, ds, ctx({ keys: ['over:1'] }));
    run(b, ds, ctx({ keys: ['over:1', 'under:7', 'differ:3'] }));
    expect(a.statsFor('R_100', 'over:1')).toEqual(b.statsFor('R_100', 'over:1'));
  });

  it('frequência de entradas ≈ taxa configurada', () => {
    const g = new ControlGroup(5);
    run(g, digits(30000, 3), ctx({ keys: ['over:1'], rateFor: () => 0.05, params: { galeMult: 1, maxGales: 0 } }));
    const rate = g.statsFor('R_100', 'over:1').entries / 30000;
    expect(rate).toBeGreaterThan(0.04);
    expect(rate).toBeLessThan(0.06);
  });

  it('taxa 0 nunca entra; taxa 1 entra a cada tick liquidado', () => {
    const never = new ControlGroup(1);
    run(never, digits(500, 1), ctx({ rateFor: () => 0 }));
    expect(never.totals().entries).toBe(0);
    const always = new ControlGroup(1);
    run(always, digits(500, 1), ctx({ keys: ['over:1'], rateFor: () => 1, params: { galeMult: 1, maxGales: 0 } }));
    expect(always.totals().entries).toBe(499);
  });

  it('sem payout não entra e conta como descartada', () => {
    const g = new ControlGroup(1);
    run(g, digits(500, 1), ctx({ keys: ['over:1'], rateFor: () => 1, payoutFor: () => null }));
    expect(g.totals().entries).toBe(0);
    expect(g.totals().discardedNoPayout).toBeGreaterThan(0);
  });

  it('liquida no tick seguinte com stake $1 e payout do disparo', () => {
    const g = new ControlGroup(1);
    const c = ctx({ keys: ['over:1'], rateFor: () => 1, params: { galeMult: 1, maxGales: 0 } });
    g.onTick('R_100', 5, c);  // abre
    expect(g.records).toHaveLength(0);
    g.onTick('R_100', 7, c);  // liquida: 7 > 1 → WIN
    expect(g.records[0]).toMatchObject({ result: 'WIN', stake: 1, baseStake: 1, payout: 0.2, entryDigit: 5, exitDigit: 7 });
    expect(g.records[0].profit).toBeCloseTo(0.2, 10);
    expect(g.records[0].meta.kind).toBe('controle');
    expect(g.records[0].balance).toBeNull();
  });

  it('gale do controle: stake × multiplicador e estouro no último nível', () => {
    const g = new ControlGroup(1);
    const c = ctx({ keys: ['over:1'], rateFor: () => 1, params: { galeMult: 2, maxGales: 1 } });
    g.onTick('R_100', 5, c);  // abre nível 0
    g.onTick('R_100', 0, c);  // LOSS → nível 1, abre de novo (stake 2)
    g.onTick('R_100', 0, c);  // LOSS no último nível → estouro
    const recs = [...g.records].reverse();
    expect(recs.map(r => [r.galeLevel, r.stake, r.result])).toEqual([[0, 1, 'LOSS'], [1, 2, 'LOSS']]);
    expect(g.statsFor('R_100', 'over:1').busts).toBe(1);
  });

  it('totais em $ por $1 de stake base', () => {
    const g = new ControlGroup(1);
    const c = ctx({ keys: ['over:1'], rateFor: () => 1, params: { galeMult: 2, maxGales: 2 } });
    g.onTick('R_100', 5, c);
    g.onTick('R_100', 0, c);  // −1
    g.onTick('R_100', 7, c);  // nível 1 (stake 2): +0,4
    const t = g.totals();
    expect(t.entries).toBe(2);
    expect(t.wins).toBe(1);
    expect(t.unitPnl).toBeCloseTo((-1 + 0.4) / 1, 10);
    expect(t.hitRate).toBeCloseTo(0.5, 10);
  });

  it('reset zera tudo', () => {
    const g = new ControlGroup(1);
    run(g, digits(500, 1));
    g.reset();
    expect(g.totals().entries).toBe(0);
    expect(g.records).toEqual([]);
  });

  it('totalsFor soma só os pares pedidos', () => {
    const g = new ControlGroup(9);
    run(g, digits(800, 3));
    const a = g.statsFor('R_100', 'over:1');
    const t = g.totalsFor(['R_100|over:1']);
    expect(t.entries).toBe(a.entries);
    expect(t.wins).toBe(a.wins);
    expect(t.unitPnl).toBeCloseTo(a.unitPnl, 4);
    expect(g.totalsFor([]).entries).toBe(0);
    expect(g.totalsFor([]).hitRate).toBeNull();
  });

  it('snapshot e restore preservam estatísticas, gale, registros e descartadas', () => {
    const g = new ControlGroup(9);
    run(g, digits(800, 3));
    run(g, [1, 2], ctx({ payoutFor: () => null, rateFor: () => 1 }));
    const g2 = new ControlGroup(9);
    g2.restore(JSON.parse(JSON.stringify(g.snapshot())));
    expect(g2.totals()).toEqual(g.totals());
    expect(g2.statsFor('R_100', 'under:7')).toEqual(g.statsFor('R_100', 'under:7'));
    expect(g2.records).toHaveLength(g.records.length);
  });

  it('restore ignora lixo sem lançar', () => {
    const g = new ControlGroup(9);
    for (const bad of [null, 3, 'x', { pairs: 7 }, { pairs: { 'R_100|over:1': { stats: { entries: 'a' } } } }]) {
      expect(() => g.restore(bad as never)).not.toThrow();
    }
    expect(g.totals().entries).toBe(0);
  });
});


describe('ControlGroup — contrato desativado (#17)', () => {
  it('entrada aberta de contrato que saiu dos ativos liquida no próximo tick e o gale do par zera', () => {
    const g = new ControlGroup(3);
    g.onTick('R_100', 4, ctx({ keys: ['over:1'], rateFor: () => 1 }));   // abre a entrada
    g.onTick('R_100', 0, ctx({ keys: [] }));                              // over:1 desativado: LOSS liquida
    expect(g.records).toHaveLength(1);
    expect(g.records[0]).toMatchObject({ key: 'over:1', result: 'LOSS', exitDigit: 0 });
    // reativado: recomeça no nível 0 (o ciclo não continuou enquanto esteve fora)
    g.onTick('R_100', 4, ctx({ keys: ['over:1'], rateFor: () => 1 }));
    g.onTick('R_100', 7, ctx({ keys: ['over:1'], rateFor: () => 0 }));
    expect(g.records[0]).toMatchObject({ galeLevel: 0, stake: 1 });
  });

  it('entrada aberta de outro sym não liquida com o tick deste', () => {
    const g = new ControlGroup(3);
    g.onTick('R_50', 4, ctx({ keys: ['over:1'], rateFor: () => 1 }));
    g.onTick('R_100', 0, ctx({ keys: [] }));
    expect(g.records).toHaveLength(0);
  });
});

describe('ControlGroup — parâmetros congelados no ciclo, como no papel (D29)', () => {
  const on = (params: ControlTickCtx['params']) => ctx({ keys: ['over:1'], rateFor: () => 1, params });

  it('mudar multiplicador e gales no meio do gale só vale no próximo ciclo', () => {
    const g = new ControlGroup(1);
    g.onTick('R_100', 5, on({ galeMult: 2, maxGales: 2 }));  // abre o nível 0
    g.onTick('R_100', 0, on({ galeMult: 2, maxGales: 2 }));  // LOSS: abre o nível 1
    for (const d of [0, 0]) g.onTick('R_100', d, on({ galeMult: 4, maxGales: 0 })); // níveis 1 e 2 perdem
    expect([...g.records].reverse().map(r => [r.galeLevel, r.stake])).toEqual([[0, 1], [1, 2], [2, 4]]);
    expect(g.statsFor('R_100', 'over:1').busts).toBe(1);
    g.onTick('R_100', 0, on({ galeMult: 4, maxGales: 0 }));  // ciclo novo: LOSS no nível 0 já é estouro
    expect(g.statsFor('R_100', 'over:1').busts).toBe(2);
  });

  it('os parâmetros do ciclo sobrevivem a recarregar', () => {
    const g = new ControlGroup(1);
    g.onTick('R_100', 5, on({ galeMult: 2, maxGales: 2 }));
    g.onTick('R_100', 0, { ...on({ galeMult: 2, maxGales: 2 }), rateFor: () => 0 }); // LOSS: nível 1, sem reabrir
    const back = new ControlGroup(1);
    back.restore(JSON.parse(JSON.stringify(g.snapshot())));
    back.onTick('R_100', 5, on({ galeMult: 4, maxGales: 0 }));
    back.onTick('R_100', 0, on({ galeMult: 4, maxGales: 0 }));
    expect(back.records[0]).toMatchObject({ galeLevel: 1, stake: 2 });
    expect(back.statsFor('R_100', 'over:1').busts).toBe(0);
  });
});

describe('ControlGroup — lacuna de ticks', () => {
  const on = ctx({ keys: ['over:1'], rateFor: () => 1 });

  it('a entrada aberta liquida com o tick seguinte recuperado, sem sortear outra', () => {
    const g = new ControlGroup(1);
    g.onTick('R_100', 5, on);
    g.interrupt('R_100', 0, on);
    expect(g.records).toHaveLength(1);
    expect(g.records[0]).toMatchObject({ result: 'LOSS', exitDigit: 0 });
    g.onTick('R_100', 7, ctx({ keys: ['over:1'], rateFor: () => 0 }));
    expect(g.records).toHaveLength(1);
  });

  it('sem saber qual foi o tick seguinte, a entrada cai sem resultado; outro sym não é tocado', () => {
    const g = new ControlGroup(1);
    g.onTick('R_100', 5, on);
    g.onTick('R_50', 5, on);
    g.interrupt('R_100', null, on);
    g.onTick('R_100', 7, ctx({ keys: ['over:1'], rateFor: () => 0 }));
    expect(g.records).toHaveLength(0);
    g.onTick('R_50', 7, ctx({ keys: ['over:1'], rateFor: () => 0 }));
    expect(g.records).toHaveLength(1);
  });
});

describe('ControlGroup — lacuna com contrato já desativado', () => {
  it('liquida e encerra o ciclo do par, como no tick normal', () => {
    const g = new ControlGroup(1);
    g.onTick('R_100', 5, ctx({ keys: ['over:1'], rateFor: () => 1 }));
    g.interrupt('R_100', 0, ctx({ keys: [] }));      // LOSS recuperado
    g.onTick('R_100', 5, ctx({ keys: ['over:1'], rateFor: () => 1 }));
    g.onTick('R_100', 7, ctx({ keys: ['over:1'], rateFor: () => 0 }));
    expect(g.records[0]).toMatchObject({ galeLevel: 0, stake: 1 });
  });
});
