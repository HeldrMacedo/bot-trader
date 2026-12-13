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
  e.seed(SYM, Array.from({ length: 300 }, () => BLOCK).flat().map(d => ({ sym: SYM, epoch: epoch++, digit: d })));
  e.setPayout(SYM, KEY, 0.2);
  return e;
}
const feed = (e: PatternLabEngine, ds: number[]) => ds.forEach(d => e.onTick({ sym: SYM, epoch: epoch++, digit: d }));
const digitPatterns = (e: PatternLabEngine) => e.getView().generated.patterns.filter(p => p.origin === 'digitos').map(p => p.pattern).sort();
const flush = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => { h.calls = []; });

describe('engine — análise de dígitos no worker (dívida 46)', () => {
  it('o tick só envia o job; os candidatos entram quando o resultado chega, e a tela é avisada', async () => {
    const e = make();
    let notified = 0;
    e.subscribe(() => { notified++; });
    feed(e, [5]);
    expect(h.calls).toHaveLength(1);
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
