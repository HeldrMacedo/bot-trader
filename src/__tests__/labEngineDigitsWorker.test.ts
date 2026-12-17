import { describe, it, expect, beforeEach } from 'vitest';
import type { DigitComputeInput, DigitLabView } from '../app/services/digitLab/DigitLabAnalyzer';

import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { computeDigitView } from '../app/services/digitLab/DigitLabAnalyzer';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';

// Dívida 46: com `digitCompute` injetado (o worker), o recálculo de dígitos não roda dentro do onTick.
const h = {
  calls: [] as { input: DigitComputeInput; resolve(v: DigitLabView): void; reject(e: Error): void }[],
};
const digitCompute = (input: DigitComputeInput) => new Promise<DigitLabView>((resolve, reject) => { h.calls.push({ input, resolve, reject }); });

const SYM = 'R_100', KEY = 'over:1';
const BLOCK = [5, 8, 7, 9];
let epoch = 1000;

function make(async = true) {
  epoch = 1000;
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }] as LabConfig['contracts'], digitMinCycles: 1 },
    { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 12, 12), seed: 7, ...(async ? { digitCompute } : {}) },
  );
  e.setPayout(SYM, KEY, 0.2); // antes da carga: ela já pede a análise, com o payout
  e.seed(SYM, Array.from({ length: 300 }, () => BLOCK).flat().map(d => ({ sym: SYM, epoch: epoch++, digit: d })));
  return e;
}
const feed = (e: PatternLabEngine, ds: number[]) => ds.forEach(d => e.onTick({ sym: SYM, epoch: epoch++, digit: d }));
const digitPatterns = (e: PatternLabEngine) => e.getView().generated.patterns.filter(p => p.origin === 'digitos').map(p => p.pattern).sort();
const flush = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => { h.calls = []; });

describe('análise de dígitos sem tick novo (R12)', () => {
  const cfg = { ...DEFAULT_LAB_CONFIG, labOn: true, digitMinCycles: 1, contracts: [{ id: 'c1', kind: 'over' as const, digit: 1, enabled: true }] };
  const ticks = () => Array.from({ length: 300 }, () => BLOCK).flat().map((digit, i) => ({ sym: SYM, epoch: i + 1, digit }));
  const d = (e: PatternLabEngine) => e.getView().digits[SYM];

  it('a carga do histórico já analisa; LIMPAR apaga a análise da tela', async () => {
    const e = new PatternLabEngine(cfg, { store: memoryTickStore(), now: () => 0, seed: 1 });
    e.seed(SYM, ticks());
    expect(d(e).ticks).toBe(1200);
    e.setPayout(SYM, KEY, 0.2);
    expect(d(e).patterns).toHaveLength(4);
    await e.clearData({ sym: SYM });
    expect(d(e)).toMatchObject({ ticks: 0, patterns: [], reason: 'Aguardando a primeira análise.' });
  });

  it('parâmetro novo recalcula na hora', () => {
    const e = new PatternLabEngine(cfg, { store: memoryTickStore(), now: () => 0, seed: 1 });
    e.seed(SYM, ticks());
    e.setPayout(SYM, KEY, 0.2);
    const before = d(e).neededTicks;
    e.updateConfig({ digitMinCycles: 5 });
    expect(d(e)).toMatchObject({ ticks: 1200, neededTicks: before * 5 });
  });

  it('parâmetro novo com o worker ocupado: recalcula assim que ele volta, sem esperar tick', async () => {
    const e = make();
    expect(h.calls).toHaveLength(1);
    e.updateConfig({ digitMinCycles: 5 });
    h.calls[0].resolve(computeDigitView(h.calls[0].input));
    await flush();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].input.minCycles).toBe(5);
  });

  it('carga que chega com o worker ocupado: analisa os ticks novos assim que ele volta', async () => {
    const e = make();
    e.seed(SYM, ticks().slice(0, 800));
    h.calls[0].resolve(computeDigitView(h.calls[0].input));
    await flush();
    expect(h.calls.map(c => c.input.digits.length)).toEqual([1200, 800]);
    expect(d(e).ticks).toBe(0);          // o resultado dos ticks substituídos não vai para a tela
    expect(digitPatterns(e)).toEqual([]); // nem indica candidatos
  });

  it('conta desconectada: o ranking com o payout antigo sai na hora', () => {
    const e = make(false);
    expect(d(e).patterns[0].profit[0]).not.toBeNull();
    e.clearPayouts();
    expect(d(e).patterns[0].profit).toEqual([null, null, null]);
  });

  it('payout que some com o worker ocupado: o resultado antigo não indica candidatos', async () => {
    const e = make();
    e.clearPayouts();
    h.calls[0].resolve(computeDigitView(h.calls[0].input));
    await flush();
    expect(h.calls).toHaveLength(2);
    h.calls[1].resolve(computeDigitView(h.calls[1].input));
    await flush();
    expect(digitPatterns(e)).toEqual([]);
  });

  it('histórico máximo menor: a análise é refeita na hora, sem os ticks cortados', () => {
    const e = new PatternLabEngine({ ...cfg, historyMax: 1200 }, { store: memoryTickStore(), now: () => 0, seed: 1 });
    e.seed(SYM, ticks());
    expect(d(e).ticks).toBe(1200);
    e.updateConfig({ historyMax: 1000 });
    expect(d(e).ticks).toBe(1000);
  });

  it('histórico máximo menor com o worker ocupado: o resultado dos ticks cortados não vale', async () => {
    const e = make();
    e.updateConfig({ historyMax: 1000 });
    h.calls[0].resolve(computeDigitView(h.calls[0].input));
    await flush();
    expect(h.calls.map(c => c.input.digits.length)).toEqual([1200, 1000]);
    expect(d(e).ticks).toBe(0);
  });

  it('carga que substitui o histórico tira da tela a análise anterior', () => {
    const e = make(false);
    expect(d(e).ticks).toBe(1200);
    e.seed(SYM, []);
    expect(d(e).ticks).toBe(0);
  });

  it.each([['outra volatilidade', { sym: 'R_75' }], ['um contrato', { key: 'under:7' }]])('LIMPAR %s não descarta a análise em andamento', async (_n, filter) => {
    const e = make();
    await e.clearData(filter);
    h.calls[0].resolve(computeDigitView(h.calls[0].input));
    await flush();
    expect(d(e).ticks).toBe(1200);
  });

  it('com payout fixo, o payout real que chega não refaz a análise', () => {
    const e = new PatternLabEngine({ ...cfg, digitPayout: 0.2 }, { store: memoryTickStore(), now: () => 0, seed: 1, digitCompute });
    e.seed(SYM, ticks());
    h.calls[0].resolve(computeDigitView(h.calls[0].input));
    return flush().then(() => {
      e.setPayout(SYM, KEY, 0.2);
      expect(h.calls).toHaveLength(1);
    });
  });

  it.each(['durante', 'depois'])('resposta atrasada do worker, %s do store.clear, não restaura os dados apagados', async (when) => {
    const jobs: ((v: DigitLabView) => void)[] = [];
    let cleared!: () => void;
    const store = { ...memoryTickStore(), clear: () => new Promise<void>(r => { cleared = r; }) };
    const e = new PatternLabEngine(cfg, { store, now: () => 0, seed: 1, digitCompute: () => new Promise(r => { jobs.push(r); }) });
    e.seed(SYM, ticks());
    const stale: DigitLabView = { sym: SYM, ticks: 1200, rows: [], periodTicks: [400, 400, 400], payouts: {}, payoutSource: 'real', galeMult: 2.1, maxGales: 2, neededTicks: 1300, reason: null };
    expect(jobs).toHaveLength(1);
    const done = e.clearData({ sym: SYM });
    if (when === 'durante') { jobs[0](stale); await flush(); }
    cleared(); await done;
    if (when === 'depois') { jobs[0](stale); await flush(); }
    expect(d(e).ticks).toBe(0);
  });
});

describe('engine — análise de dígitos no worker (dívida 46)', () => {
  it('a carga só envia o job; os candidatos entram quando o resultado chega, e a tela é avisada', async () => {
    const e = make();
    let notified = 0;
    e.subscribe(() => { notified++; });
    expect(h.calls).toHaveLength(1);
    feed(e, [5]);
    expect(h.calls[0].input.sym).toBe(SYM);
    expect(digitPatterns(e)).toEqual([]);
    expect(e.getView().digits[SYM].reason).toBe('Aguardando a primeira análise.');
    feed(e, [8, 7]);
    expect(h.calls).toHaveLength(1); // job em andamento: não pede outro
    const before = notified;
    h.calls[0].resolve(computeDigitView(h.calls[0].input));
    await flush();
    expect(digitPatterns(e)).toEqual(['587', '795', '879', '958']);
    expect(notified).toBeGreaterThan(before);
  });

  it('LIMPAR no meio do job: o resultado é descartado e o próximo tick pede de novo', async () => {
    const e = make();
    feed(e, [5]);
    await e.clearData();
    h.calls[0].resolve(computeDigitView(h.calls[0].input));
    await flush();
    expect(digitPatterns(e)).toEqual([]);
    feed(e, [8]);
    expect(h.calls).toHaveLength(2);
  });

  it('job que falha libera a volatilidade para o próximo tick', async () => {
    const e = make();
    feed(e, [5]);
    h.calls[0].reject(new Error('cancelled'));
    await flush();
    feed(e, [8]);
    expect(h.calls).toHaveLength(2);
  });

  it('Analisar agora com job em andamento recalcula assim que ele volta', async () => {
    const e = make();
    feed(e, [5]);
    e.analyzeDigitsNow();
    const r100 = () => h.calls.filter(c => c.input.sym === SYM);
    expect(r100()).toHaveLength(1);
    r100()[0].resolve(computeDigitView(r100()[0].input));
    await flush();
    expect(r100()).toHaveLength(2);
  });

  it('Analisar agora com job que falha também recalcula', async () => {
    const e = make();
    feed(e, [5]);
    e.analyzeDigitsNow();
    h.calls.find(c => c.input.sym === SYM)!.reject(new Error('timeout'));
    await flush();
    expect(h.calls.filter(c => c.input.sym === SYM)).toHaveLength(2);
  });

  it('sem digitCompute o cálculo segue síncrono no tick', () => {
    const e = make(false);
    feed(e, [5]);
    expect(h.calls).toHaveLength(0);
    expect(digitPatterns(e)).toEqual(['587', '795', '879', '958']);
  });
});
