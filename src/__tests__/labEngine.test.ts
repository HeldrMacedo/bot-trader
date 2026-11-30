import { describe, it, expect, vi } from 'vitest';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { mulberry32 } from '../app/services/patternLab/stats';

const SYM = 'R_100';
const mk = (cfg: Record<string, unknown> = {}, now = () => 0) =>
  new PatternLabEngine(clampLabConfig({ labOn: true, ...cfg }), { store: memoryTickStore(), now });
const feed = (e: PatternLabEngine, digits: number[], sym = SYM, from = 1) =>
  digits.forEach((d, i) => e.onTick({ sym, epoch: from + i, digit: d }));
const rnd = (n: number, seed = 1) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };

describe('coleta', () => {
  it('mostra "coletando" até windowSize + 1 dígitos', () => {
    const e = mk();
    feed(e, rnd(12));
    expect(e.getView().syms[SYM].collecting).toEqual({ have: 12, need: 301 });
    feed(e, rnd(288, 2), SYM, 13);
    expect(e.getView().syms[SYM].collecting).toEqual({ have: 300, need: 301 });
    feed(e, [1], SYM, 301);
    expect(e.getView().syms[SYM].collecting).toBeNull();
  });

  it('ignora epoch repetido ou mais antigo', () => {
    const e = mk();
    e.onTick({ sym: SYM, epoch: 10, digit: 1 });
    e.onTick({ sym: SYM, epoch: 10, digit: 2 });
    e.onTick({ sym: SYM, epoch: 9, digit: 3 });
    expect(e.getView().syms[SYM].historyCount).toBe(1);
    expect(e.getView().syms[SYM].lastEpoch).toBe(10);
  });

  it('seed ordena, deduplica e respeita os limites', () => {
    const e = mk({ historyMax: 500 });
    const ticks = [3, 1, 2, 2].map((ep, i) => ({ sym: SYM, epoch: ep, digit: i }));
    e.seed(SYM, ticks);
    expect(e.getView().syms[SYM].historyCount).toBe(3);
    e.seed(SYM, Array.from({ length: 900 }, (_, i) => ({ sym: SYM, epoch: i + 1, digit: i % 10 })));
    expect(e.getView().syms[SYM].historyCount).toBe(508); // max(historyMax, 508)
  });

  it('o buffer do histórico nunca passa de historyMax (mín. 508)', () => {
    const e = mk({ historyMax: 600 });
    feed(e, rnd(2000));
    expect(e.getView().syms[SYM].historyCount).toBe(600);
  });

  it('persiste os ticks no store em lote (flush)', async () => {
    const store = memoryTickStore();
    const e = new PatternLabEngine(clampLabConfig({ labOn: true }), { store, now: () => 0 });
    feed(e, rnd(25));
    await e.flush();
    expect(await store.last(SYM, 100)).toHaveLength(25);
  });

  it('falha no store não derruba o tick', async () => {
    const store = memoryTickStore();
    store.append = vi.fn(async () => { throw new Error('cheio'); });
    const e = new PatternLabEngine(clampLabConfig({ labOn: true }), { store, now: () => 0 });
    expect(() => feed(e, rnd(30))).not.toThrow();
    await expect(e.flush()).resolves.toBeUndefined();
  });
});

describe('métricas da janela', () => {
  it('fita, taxa natural e maior loss cru por contrato', () => {
    const e = mk({ windowSize: 300 });
    feed(e, rnd(400, 3));
    const c = e.getView().syms[SYM].contracts.find(x => x.key === 'over:1')!;
    expect(c.theoretical).toBeCloseTo(0.8);
    expect(c.naturalRate).toBeGreaterThan(0.6);
    expect(c.naturalRate).toBeLessThan(0.95);
    expect(c.tape).toHaveLength(60);
    expect(c.tape).toMatch(/^[WL]+$/);
    expect(c.maxRawLossRun).toBeGreaterThanOrEqual(1);
  });

  it('usa só os últimos windowSize dígitos', () => {
    const e = mk({ windowSize: 120 });
    feed(e, Array(300).fill(0));        // tudo L no over:1
    feed(e, Array(121).fill(9), SYM, 301); // 121 W no final
    const c = e.getView().syms[SYM].contracts.find(x => x.key === 'over:1')!;
    expect(c.naturalRate).toBe(1);
  });

  it('padrão que começa antes da janela conta se a entrada cair dentro dela (#16)', () => {
    const e = mk({ windowSize: 120, rankMinOcc: 1, minLen: 4, maxLen: 4 });
    // over:1: 0 = L, 5 = W. A janela são os últimos 120 dígitos: WWW fica fora, o L é o
    // primeiro dígito dela e a entrada (W) o segundo.
    feed(e, [...Array(10).fill(0), 5, 5, 5, 0, 5, ...Array(118).fill(0)]);
    const row = e.getView().syms[SYM].windowPatterns.find(p => p.key === 'over:1' && p.pattern === 'WWWL');
    expect(row?.stats).toMatchObject({ occurrences: 1, wins: 1 });
    expect(e.getView().syms[SYM].contracts.find(c => c.key === 'over:1')!.naturalRate).toBeCloseTo(1 / 120, 10);
  });

  it('mudar a janela recalcula na hora', () => {
    const e = mk({ windowSize: 300 });
    feed(e, Array(200).fill(0));
    feed(e, Array(121).fill(9), SYM, 201);
    const before = e.getView().syms[SYM].contracts.find(x => x.key === 'over:1')!.naturalRate;
    e.updateConfig({ windowSize: 120 });
    const after = e.getView().syms[SYM].contracts.find(x => x.key === 'over:1')!.naturalRate;
    expect(after).toBe(1);
    expect(before).toBeLessThan(1);
    expect(e.getConfig().windowSize).toBe(120);
  });

  it('payout null deixa margem null; com payout calcula empate e margem', () => {
    const e = mk();
    feed(e, rnd(400, 5));
    const row = () => e.getView().syms[SYM].windowPatterns.find(p => p.key === 'over:1')!;
    expect(row().stats.margin).toBeNull();
    expect(e.getView().syms[SYM].contracts.find(x => x.key === 'over:1')!.breakEven).toBeNull();
    e.setPayout(SYM, 'over:1', 0.2);
    expect(row().stats.margin).not.toBeNull();
    expect(e.getView().syms[SYM].contracts.find(x => x.key === 'over:1')!.breakEven).toBeCloseTo(1 / 1.2);
    e.setPayout(SYM, 'over:1', null);
    expect(row().stats.margin).toBeNull();
  });

  it('padrões da janela respeitam rankMinOcc e o tamanho mínimo/máximo', () => {
    const e = mk({ rankMinOcc: 8, minLen: 5, maxLen: 6 });
    feed(e, rnd(400, 9));
    const rows = e.getView().syms[SYM].windowPatterns;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.stats.occurrences).toBeGreaterThanOrEqual(8);
      expect(r.pattern.length).toBeGreaterThanOrEqual(5);
      expect(r.pattern.length).toBeLessThanOrEqual(6);
    }
  });

  it('FORMANDO quando a fita termina com o prefixo do padrão', () => {
    const e = mk({ windowSize: 120, rankMinOcc: 1, minLen: 4, maxLen: 4 });
    // over:1: dígito 0/1 = L, ≥2 = W. Sequência ...W W W L W W W → termina em "WWW" (prefixo de WWWL / WWWW)
    const base = [...rnd(250, 4), 5, 5, 5, 0, 5, 5, 5];
    feed(e, base);
    const rows = e.getView().syms[SYM].windowPatterns.filter(p => p.key === 'over:1');
    const forming = rows.filter(r => r.forming).map(r => r.pattern);
    expect(forming.length).toBeGreaterThan(0);
    for (const p of forming) expect(p.slice(0, 3)).toBe('WWW');
  });

  it('FORMANDO respeita D2: padrão cuja entrada ainda está pendente não "forma" de novo', () => {
    const e = mk({ windowSize: 120, rankMinOcc: 1, minLen: 4, maxLen: 4 });
    // termina em W W W W W W: WWWW completou no penúltimo tick com entrada = último tick (já consumido),
    // e o "prefixo" WWW atual se sobrepõe a essa entrada → não pode disparar.
    feed(e, [...rnd(250, 4), 0, 5, 5, 5, 5, 5]);
    const row = e.getView().syms[SYM].windowPatterns.find(p => p.key === 'over:1' && p.pattern === 'WWWW');
    expect(row?.forming).toBe(false);
  });

  it('contratos desabilitados não aparecem; Differ todos adiciona 10', () => {
    const e = mk({ differAll: true });
    feed(e, rnd(310));
    const keys = e.getView().syms[SYM].contracts.map(c => c.key);
    expect(keys).toContain('over:1');
    expect(keys).toContain('differ:9');
    expect(keys).toHaveLength(12);
    e.updateConfig({ differAll: false, contracts: [{ id: 'a', kind: 'under', digit: 3, enabled: true }] });
    expect(e.getView().syms[SYM].contracts.map(c => c.key)).toEqual(['under:3']);
  });
});

describe('assinantes e isolamento', () => {
  it('notifica a cada tick, payout e config; unsubscribe para', () => {
    const e = mk();
    const cb = vi.fn();
    const off = e.subscribe(cb);
    e.onTick({ sym: SYM, epoch: 1, digit: 1 });
    e.setPayout(SYM, 'over:1', 0.2);
    e.updateConfig({ windowSize: 200 });
    expect(cb).toHaveBeenCalledTimes(3);
    off();
    e.onTick({ sym: SYM, epoch: 2, digit: 1 });
    expect(cb).toHaveBeenCalledTimes(3);
  });

  it('syms diferentes são independentes', () => {
    const e = mk();
    feed(e, rnd(310, 1), 'R_100');
    feed(e, rnd(10, 2), 'R_50');
    expect(e.getView().syms['R_100'].collecting).toBeNull();
    expect(e.getView().syms['R_50'].collecting).toEqual({ have: 10, need: 301 });
  });

  it('getView devolve o mesmo objeto enquanto nada muda (cache)', () => {
    const e = mk();
    feed(e, rnd(310));
    expect(e.getView().syms[SYM]).toBe(e.getView().syms[SYM]);
  });
});

describe('saúde do RNG', () => {
  it('getDigits devolve cópia dos dígitos crus em ordem', () => {
    const e = mk();
    feed(e, [1, 2, 3]);
    const d = e.getDigits(SYM);
    expect(d).toEqual([1, 2, 3]);
    d.push(9);
    expect(e.getDigits(SYM)).toEqual([1, 2, 3]);
    expect(e.getDigits('R_10')).toEqual([]);
  });

  it('getRngHealth usa o histórico longo e só recalcula a cada 50 ticks novos', () => {
    const e = mk();
    feed(e, rnd(1000, 21));
    const a = e.getRngHealth(SYM);
    expect(a.n).toBe(1000);
    feed(e, rnd(10, 22), SYM, 1001);
    expect(e.getRngHealth(SYM)).toBe(a);           // cache
    feed(e, rnd(60, 23), SYM, 1011);
    const b = e.getRngHealth(SYM);
    expect(b).not.toBe(a);
    expect(b.n).toBe(1070);
  });

  it('getRngHealth continua recalculando com o histórico cheio (buffer não cresce mais)', () => {
    const e = mk({ historyMax: 600 });
    feed(e, rnd(600, 31));
    const a = e.getRngHealth(SYM);
    expect(a.n).toBe(600);
    feed(e, Array(200).fill(3), SYM, 601);       // buffer segue em 600, mas 200 ticks novos chegaram
    const b = e.getRngHealth(SYM);
    expect(b).not.toBe(a);
    expect(b.freq[3]).toBeGreaterThan(a.freq[3] + 0.2);
  });

  it('getRngHealth recalcula depois de um seed novo', () => {
    const e = mk({ historyMax: 600 });
    feed(e, rnd(600, 32));
    const a = e.getRngHealth(SYM);
    e.seed(SYM, Array.from({ length: 600 }, (_, i) => ({ sym: SYM, epoch: 5000 + i, digit: 7 })));
    expect(e.getRngHealth(SYM)).not.toBe(a);
    expect(e.getRngHealth(SYM).freq[7]).toBe(1);
  });

  it('autocorrelação cobre os contratos ativos', () => {
    const e = mk();
    feed(e, rnd(500, 24));
    expect(Object.keys(e.getRngHealth(SYM).autocorr).sort()).toEqual(['over:1', 'under:7']);
    e.updateConfig({ contracts: [{ id: 'z', kind: 'over', digit: 4, enabled: true }] });
    expect(Object.keys(e.getRngHealth(SYM).autocorr)).toEqual(['over:4']);
  });
});

describe('desempenho', () => {
  it('7 sym × 6 contratos: onTick + leitura do sym em média < 2 ms', () => {
    const contracts = [
      { id: '1', kind: 'over' as const, digit: 1, enabled: true }, { id: '2', kind: 'over' as const, digit: 3, enabled: true },
      { id: '3', kind: 'under' as const, digit: 7, enabled: true }, { id: '4', kind: 'under' as const, digit: 5, enabled: true },
      { id: '5', kind: 'differ' as const, digit: 5, enabled: true }, { id: '6', kind: 'differ' as const, digit: 2, enabled: true },
    ];
    const e = mk({ contracts });
    const syms = ['R_100', 'R_75', 'R_50', 'R_25', 'R_10', 'RDBEAR', 'RDBULL'];
    const r = mulberry32(99);
    let epoch = 1;
    for (let i = 0; i < 400; i++) for (const s of syms) e.onTick({ sym: s, epoch, digit: Math.floor(r() * 10) });
    epoch = 2;
    const N = 700;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      const s = syms[i % 7];
      e.onTick({ sym: s, epoch: 1000 + i, digit: Math.floor(r() * 10) });
      e.getView().syms[s];
    }
    const avg = (performance.now() - t0) / N;
    expect(avg).toBeLessThan(process.env.CI_SLOW ? 10 : 2);
  });

  it('com papel travado e controle rodando: onTick < 2 ms e a reconstrução da view (a cada 250 ms) < 6 ms', () => {
    const contracts = [
      { id: '1', kind: 'over' as const, digit: 1, enabled: true }, { id: '2', kind: 'over' as const, digit: 3, enabled: true },
      { id: '3', kind: 'under' as const, digit: 7, enabled: true }, { id: '4', kind: 'under' as const, digit: 5, enabled: true },
      { id: '5', kind: 'differ' as const, digit: 5, enabled: true }, { id: '6', kind: 'differ' as const, digit: 2, enabled: true },
    ];
    const e = mk({ contracts });
    const syms = ['R_100', 'R_75', 'R_50', 'R_25', 'R_10', 'RDBEAR', 'RDBULL'];
    for (const s of syms) for (const c of ['over:1', 'over:3', 'under:7', 'under:5', 'differ:5', 'differ:2']) e.setPayout(s, c, 0.2);
    const r = mulberry32(77);
    for (let i = 0; i < 400; i++) for (const s of syms) e.onTick({ sym: s, epoch: i + 1, digit: Math.floor(r() * 10) });
    expect(e.selectManual({ sym: 'R_100', key: 'over:1', pattern: 'WWWL' }).ok).toBe(true);
    const N = 700;
    let tick = 0, view = 0;
    for (let i = 0; i < N; i++) {
      const s = syms[i % 7];
      let t = performance.now();
      e.onTick({ sym: s, epoch: 1000 + i, digit: Math.floor(r() * 10) });
      tick += performance.now() - t;
      t = performance.now();
      e.getView();
      view += performance.now() - t;
    }
    expect(tick / N).toBeLessThan(process.env.CI_SLOW ? 10 : 2);
    // A tela lê a view no máximo a cada 250 ms; aqui ela é refeita a cada tick (pior caso).
    expect(view / N).toBeLessThan(process.env.CI_SLOW ? 30 : 6);
  });
});
