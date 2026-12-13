import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DigitLabAnalyzer, computeDigitView, type DigitComputeInput, type DigitLabSettings } from '../app/services/digitLab/DigitLabAnalyzer';

// Dívida 46: a análise de dígitos sai da thread principal (worker), com o engine síncrono sem `Worker`.

const BLOCK = [5, 8, 7, 9];
const DIGITS = Array.from({ length: 300 }, () => BLOCK).flat();
const SETTINGS: DigitLabSettings = { keys: ['over:1'], minCycles: 1, recalcEvery: 200, payout: null, galeMult: 2, maxGales: 1, z: 1.96 };

function analyzer() {
  const st = { seq: 0, digits: DIGITS.slice() };
  const a = new DigitLabAnalyzer({
    getDigits: () => st.digits, getTickSeq: () => st.seq, getHistorySize: () => st.digits.length, getPayout: () => 0.2,
  }, SETTINGS);
  return { a, st };
}

describe('DigitLabAnalyzer — job assíncrono', () => {
  it('request entrega a entrada do cálculo; com job em andamento não pede outro', () => {
    const { a } = analyzer();
    const job = a.request('R_100')!;
    expect(job.input).toMatchObject({ sym: 'R_100', keys: ['over:1'], payouts: { 'over:1': 0.2 }, fixed: false, minCycles: 1 });
    expect(job.input.digits).toHaveLength(DIGITS.length);
    expect(a.request('R_100')).toBeNull();
    expect(a.request('R_100', true)).toBeNull();
    expect(a.request('R_75')).not.toBeNull(); // outra volatilidade tem job próprio
  });

  it('commit grava no cache: sem ticks novos não há outro job; abort libera para pedir de novo', () => {
    const { a, st } = analyzer();
    const job = a.request('R_100')!;
    expect(a.commit(job, computeDigitView(job.input))).toBe(true);
    expect(a.request('R_100')).toBeNull();
    st.seq += 200;
    const j2 = a.request('R_100')!;
    a.abort(j2);
    expect(a.request('R_100')).not.toBeNull();
  });

  it('force com job em andamento fica marcado: takeRerun devolve true uma vez', () => {
    const { a } = analyzer();
    const job = a.request('R_100')!;
    expect(a.takeRerun('R_100')).toBe(false);
    expect(a.request('R_100', true)).toBeNull();
    a.commit(job, computeDigitView(job.input));
    expect(a.takeRerun('R_100')).toBe(true);
    expect(a.takeRerun('R_100')).toBe(false);
  });

  it('config mudou durante o job: o resultado é descartado e o próximo request recalcula', () => {
    const { a } = analyzer();
    const job = a.request('R_100')!;
    a.configure({ ...SETTINGS, minCycles: 2 });
    expect(a.commit(job, computeDigitView(job.input))).toBe(false);
    expect(a.request('R_100')!.input.minCycles).toBe(2);
  });

  it('computeDigitView dá o mesmo que o view síncrono', () => {
    const { a } = analyzer();
    const sync = a.view('R_100', true);
    const { a: b } = analyzer();
    expect(computeDigitView(b.request('R_100')!.input)).toEqual(sync);
  });
});

type Listener = (e: unknown) => void;
class FakeWorker {
  static instances: FakeWorker[] = [];
  static mode: 'ok' | 'error' | 'silent' = 'ok';
  listeners: Record<string, Listener[]> = { message: [], error: [] };
  terminated = false;
  constructor() { FakeWorker.instances.push(this); }
  addEventListener(t: string, cb: Listener) { this.listeners[t].push(cb); }
  removeEventListener(t: string, cb: Listener) { this.listeners[t] = this.listeners[t].filter(x => x !== cb); }
  terminate() { this.terminated = true; }
  postMessage(msg: { id: number; input: DigitComputeInput }) {
    if (FakeWorker.mode === 'silent') return;
    queueMicrotask(() => {
      if (FakeWorker.mode === 'error') this.listeners.error.forEach(cb => cb({ message: 'boom' }));
      else this.listeners.message.forEach(cb => cb({ data: { id: msg.id, result: { sym: msg.input.sym, fromWorker: true } } }));
    });
  }
}

async function loadRunner() {
  vi.resetModules();
  return import('../app/services/digitLab/digitRunner');
}

describe('digitRunner', () => {
  beforeEach(() => { FakeWorker.instances = []; FakeWorker.mode = 'ok'; vi.stubGlobal('Worker', FakeWorker); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const input = () => analyzer().a.request('R_100')!.input;

  it('usa o worker quando existe, um worker para todas as volatilidades', async () => {
    const r = await loadRunner();
    expect(r.digitWorkerAvailable()).toBe(true);
    const [x, y] = await Promise.all([r.runDigitCompute(input()), r.runDigitCompute({ ...input(), sym: 'R_75' })]);
    expect(x).toMatchObject({ sym: 'R_100', fromWorker: true });
    expect(y).toMatchObject({ sym: 'R_75', fromWorker: true });
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it('worker falhou: calcula na thread principal e marca o worker como indisponível', async () => {
    FakeWorker.mode = 'error';
    const r = await loadRunner();
    const v = await r.runDigitCompute(input());
    expect(v.rows.length).toBeGreaterThan(0);
    expect(r.digitWorkerAvailable()).toBe(false);
  });

  it('dispose cancela o job pendente', async () => {
    FakeWorker.mode = 'silent';
    const r = await loadRunner();
    const p = r.runDigitCompute(input());
    r.disposeDigitWorker();
    await expect(p).rejects.toThrow('cancelled');
    expect(FakeWorker.instances[0].terminated).toBe(true);
    expect(r.digitWorkerAvailable()).toBe(true); // um worker novo na próxima vez
  });

  it('sem Worker no ambiente: indisponível (o engine calcula síncrono)', async () => {
    vi.unstubAllGlobals();
    const r = await loadRunner();
    expect(r.digitWorkerAvailable()).toBe(false);
  });
});
