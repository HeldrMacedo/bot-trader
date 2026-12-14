import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { perfMs } from './perfBudget';
import type { DiscoveryInput } from '../app/services/patternLab/discovery';
import { mulberry32 } from '../app/services/patternLab/stats';

const digits = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };
const input = (): DiscoveryInput => ({ histories: { R_100: digits(1500, 1) }, keys: ['over:1'], minLen: 4, maxLen: 6, maxGales: 2, bhMinOcc: 30, q: 0.05 });

type Listener = (e: unknown) => void;
class FakeWorker {
  static instances: FakeWorker[] = [];
  static mode: 'ok' | 'silent' | 'error' = 'ok';
  listeners: Record<string, Listener[]> = { message: [], error: [] };
  terminated = false;
  constructor() { FakeWorker.instances.push(this); }
  addEventListener(t: string, cb: Listener) { this.listeners[t].push(cb); }
  removeEventListener(t: string, cb: Listener) { this.listeners[t] = this.listeners[t].filter(x => x !== cb); }
  terminate() { this.terminated = true; }
  postMessage(msg: { id: number }) {
    if (FakeWorker.mode === 'silent') return;
    queueMicrotask(() => {
      if (FakeWorker.mode === 'error') this.listeners.error.forEach(cb => cb({ message: 'boom' }));
      else this.listeners.message.forEach(cb => cb({ data: { id: msg.id, result: { N: 7, candidates: [] } } }));
    });
  }
}

async function load() {
  vi.resetModules();
  return import('../app/services/patternLab/discoveryRunner');
}

beforeEach(() => { FakeWorker.instances = []; FakeWorker.mode = 'ok'; vi.stubGlobal('Worker', FakeWorker); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('discoveryRunner com Worker', () => {
  it('usa o worker quando existe', async () => {
    const r = await load();
    expect(await r.runDiscovery(input())).toEqual({ N: 7, candidates: [] });
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it('worker quebrado: GERAR AGORA cai no síncrono, rodada automática é pulada (não trava a thread)', async () => {
    FakeWorker.mode = 'error';
    const r = await load();
    const manual = await r.runDiscovery(input());          // primeira chamada: erro do worker, cai no síncrono
    expect(manual).not.toBeNull();
    expect(manual!.N).toBeGreaterThan(0);
    expect(await r.runDiscovery(input(), { auto: true })).toBeNull();   // worker marcado como quebrado
    expect((await r.runDiscovery(input()))!.N).toBeGreaterThan(0);     // manual segue funcionando
  });

  it('rodada automática com o worker quebrado devolve null sem rodar discover', async () => {
    FakeWorker.mode = 'error';
    const r = await load();
    await r.runDiscovery(input());
    const t0 = performance.now();
    expect(await r.runDiscovery(input(), { auto: true })).toBeNull();
    expect(performance.now() - t0).toBeLessThan(perfMs(20));
  });

  it('worker mudo (sem resposta) estoura o timeout e cai no síncrono', async () => {
    FakeWorker.mode = 'silent';
    vi.useFakeTimers();
    const r = await load();
    const p = r.runDiscovery(input(), { timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1001);
    const res = await p;
    expect(res!.N).toBeGreaterThan(0);
    expect(FakeWorker.instances[0].terminated).toBe(true);
  });

  it('dispose com rodada pendente a rejeita, libera o busy e deixa a próxima rodar', async () => {
    FakeWorker.mode = 'silent';
    const r = await load();
    const p = r.runDiscovery(input(), { timeoutMs: 60_000 });
    await Promise.resolve();
    r.disposeDiscoveryWorker();
    expect(await p).toBeNull();
    FakeWorker.mode = 'ok';
    expect(await r.runDiscovery(input())).toEqual({ N: 7, candidates: [] });
  });
});

describe('worker quebrado é visível e o laboratório desligado/ligado tenta de novo', () => {
  it('isDiscoveryWorkerBroken liga após a falha', async () => {
    FakeWorker.mode = 'error';
    const r = await load();
    expect(r.isDiscoveryWorkerBroken()).toBe(false);
    await r.runDiscovery(input());
    expect(r.isDiscoveryWorkerBroken()).toBe(true);
  });

  it('dispose zera a marca: a próxima rodada automática volta a usar o worker', async () => {
    FakeWorker.mode = 'error';
    const r = await load();
    await r.runDiscovery(input());
    r.disposeDiscoveryWorker();
    expect(r.isDiscoveryWorkerBroken()).toBe(false);
    FakeWorker.mode = 'ok';
    expect(await r.runDiscovery(input(), { auto: true })).toEqual({ N: 7, candidates: [] });
  });
});

describe('discoveryRunner sem Worker (testes/SSR)', () => {
  it('rodada automática roda síncrona (não há worker a esperar)', async () => {
    vi.unstubAllGlobals();
    const r = await load();
    expect(await r.runDiscovery(input(), { auto: true })).not.toBeNull();
  });
});
