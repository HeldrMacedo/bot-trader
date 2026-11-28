import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { LabRuntime, type LabRuntimeDeps } from '../app/services/patternLab/labRuntime';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { MARKETS } from '../app/services/bearbot2.types';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function makeDeps(over: Partial<LabRuntimeDeps> = {}) {
  let tickCb: ((t: { sym: string; epoch: number; quote: number }) => void) | null = null;
  const off = vi.fn();
  const deps: LabRuntimeDeps = {
    openStore: async () => memoryTickStore(),
    fetchHistory: vi.fn(async (req: { sym: string; end: number | 'latest'; count: number }) => {
      const n = Math.min(req.count, 400);
      const times = Array.from({ length: n }, (_, i) => 1000 - n + 1 + i);
      return { times, prices: times.map(t => t) };
    }),
    subscribeTicks: (cb) => { tickCb = cb; return off; },
    toDigit: (price) => price % 10,
    sendProposal: vi.fn(async () => ({ proposal: { ask_price: 1, payout: 1.2 } })),
    now: () => Date.now(),
    nowEpoch: () => 1000,
    ...over,
  };
  return { deps, emit: (t: { sym: string; epoch: number; quote: number }) => tickCb?.(t), off };
}
const cfg = (o: Record<string, unknown> = {}) => clampLabConfig({ labOn: true, ...o });

describe('LabRuntime', () => {
  it('start abre o store, carrega o histórico de cada volatilidade e fica pronto', async () => {
    const { deps } = makeDeps();
    const rt = new LabRuntime(deps);
    expect(rt.status.phase).toBe('idle');
    const engine = await rt.start(cfg());
    expect(rt.status.phase).toBe('ready');
    expect(deps.fetchHistory).toHaveBeenCalledTimes(MARKETS.length); // 7 requisições
    for (const m of MARKETS) expect(engine.getView().syms[m.sym].historyCount).toBe(400);
    expect(rt.status.storeFallback).toBe(false);
  });

  it('sinaliza fallback quando o store cai para memória', async () => {
    const { deps } = makeDeps({ openStore: async () => memoryTickStore(true) });
    const rt = new LabRuntime(deps);
    await rt.start(cfg());
    expect(rt.status.storeFallback).toBe(true);
  });

  it('ticks ao vivo viram dígitos do engine; dígito null é ignorado', async () => {
    const { deps, emit } = makeDeps({ toDigit: (p) => (p === 1234 ? null : p % 10) });
    const rt = new LabRuntime(deps);
    const engine = await rt.start(cfg());
    emit({ sym: 'R_10', epoch: 1001, quote: 1005 });
    emit({ sym: 'R_10', epoch: 1002, quote: 1234 });
    const v = engine.getView().syms['R_10'];
    expect(v.historyCount).toBe(401);
    expect(v.lastEpoch).toBe(1001);
  });

  it('ticks que chegam durante a carga não se perdem', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const { deps, emit } = makeDeps();
    const base = deps.fetchHistory;
    deps.fetchHistory = vi.fn(async (req) => { await gate; return base(req); });
    const rt = new LabRuntime(deps);
    const p = rt.start(cfg());
    await vi.advanceTimersByTimeAsync(0);
    emit({ sym: 'R_100', epoch: 1001, quote: 1007 }); // chega com o histórico ainda carregando
    release();
    const engine = await p;
    expect(engine.getView().syms['R_100'].lastEpoch).toBe(1001);
    expect(engine.getView().syms['R_100'].historyCount).toBe(401);
  });

  it('erro na carga de um sym não impede os outros nem a coleta ao vivo', async () => {
    const { deps, emit } = makeDeps();
    const base = deps.fetchHistory;
    deps.fetchHistory = vi.fn(async (req) => { if (req.sym === 'R_50') throw new Error('x'); return base(req); });
    const rt = new LabRuntime(deps);
    const engine = await rt.start(cfg());
    expect(engine.getView().syms['R_50'].historyCount).toBe(0);
    emit({ sym: 'R_50', epoch: 1001, quote: 1003 });
    expect(engine.getView().syms['R_50'].historyCount).toBe(1);
    expect(engine.getView().syms['R_75'].historyCount).toBe(400);
  });

  it('com conta conectada coleta payout e entrega ao engine; sem conta não envia nada', async () => {
    const { deps } = makeDeps();
    const rt = new LabRuntime(deps);
    const engine = await rt.start(cfg());
    await vi.advanceTimersByTimeAsync(3000);
    expect(deps.sendProposal).not.toHaveBeenCalled();
    rt.setAccount(true);
    expect(rt.status.pollerOn).toBe(true);
    await vi.advanceTimersByTimeAsync(300 * MARKETS.length * 2 + 50); // 7 syms × 2 contratos
    expect(deps.sendProposal).toHaveBeenCalledTimes(MARKETS.length * 2);
    const c = engine.getView().syms['R_100'].contracts.find(x => x.key === 'over:1')!;
    expect(c.payout).toBeCloseTo(0.2, 6);
    rt.setAccount(false);
    expect(rt.status.pollerOn).toBe(false);
    const n = (deps.sendProposal as any).mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect((deps.sendProposal as any).mock.calls.length).toBe(n);
  });

  it('setAccount antes do start é lembrado', async () => {
    const { deps } = makeDeps();
    const rt = new LabRuntime(deps);
    rt.setAccount(true);
    await rt.start(cfg());
    expect(rt.status.pollerOn).toBe(true);
  });

  it('updateConfig repassa ao engine e reaponta o coletor para os novos contratos', async () => {
    const { deps } = makeDeps();
    const rt = new LabRuntime(deps);
    const engine = await rt.start(cfg());
    rt.setAccount(true);
    rt.updateConfig({ contracts: [{ id: 'a', kind: 'under', digit: 3, enabled: true }] });
    expect(engine.getConfig().contracts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(300 * MARKETS.length + 50);
    const reqs = (deps.sendProposal as any).mock.calls.map((c: any[]) => c[0]);
    expect(reqs.every((r: any) => r.contract_type === 'DIGITUNDER' && r.barrier === '3')).toBe(true);
  });

  it('start duas vezes devolve o mesmo engine e não recarrega', async () => {
    const { deps } = makeDeps();
    const rt = new LabRuntime(deps);
    const a = await rt.start(cfg());
    const b = await rt.start(cfg());
    expect(a).toBe(b);
    expect(deps.fetchHistory).toHaveBeenCalledTimes(MARKETS.length);
  });

  it('stop cancela a assinatura de ticks, o coletor e volta a idle', async () => {
    const { deps, off, emit } = makeDeps();
    const rt = new LabRuntime(deps);
    const engine = await rt.start(cfg());
    rt.setAccount(true);
    rt.stop();
    expect(off).toHaveBeenCalledTimes(1);
    expect(rt.status.phase).toBe('idle');
    expect(rt.status.pollerOn).toBe(false);
    emit({ sym: 'R_10', epoch: 2000, quote: 5 });
    expect(engine.getView().syms['R_10'].lastEpoch).toBe(1000);
    // e dá para ligar de novo
    const again = await rt.start(cfg());
    expect(again).not.toBe(engine);
  });

  it('stop durante a carga não deixa o runtime meio ligado', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const { deps, off } = makeDeps();
    const base = deps.fetchHistory;
    deps.fetchHistory = vi.fn(async (req) => { await gate; return base(req); });
    const rt = new LabRuntime(deps);
    const p = rt.start(cfg());
    await vi.advanceTimersByTimeAsync(0);
    rt.stop();
    release();
    await p.catch(() => {});
    expect(rt.status.phase).toBe('idle');
    expect(off).toHaveBeenCalled();
  });

  it('stop fecha o store depois de gravar o que estava pendente', async () => {
    const store = memoryTickStore();
    const order: string[] = [];
    const append = store.append.bind(store);
    store.append = vi.fn(async (t) => { order.push('append'); await append(t); });
    store.close = vi.fn(() => { order.push('close'); });
    const { deps, emit } = makeDeps({ openStore: async () => store });
    const rt = new LabRuntime(deps);
    await rt.start(cfg());
    emit({ sym: 'R_10', epoch: 1001, quote: 1005 });
    rt.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.close).toHaveBeenCalledTimes(1);
    expect(order.slice(-2)).toEqual(['append', 'close']); // o tick ao vivo foi gravado antes de fechar
    expect(order.filter(o => o === 'close')).toHaveLength(1);
  });

  it('stop durante a abertura do store fecha o store que chegou atrasado', async () => {
    const store = memoryTickStore();
    store.close = vi.fn();
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const { deps } = makeDeps({ openStore: async () => { await gate; return store; } });
    const rt = new LabRuntime(deps);
    const p = rt.start(cfg());
    rt.stop();
    release();
    await p.catch(() => {});
    expect(store.close).toHaveBeenCalledTimes(1);
  });

  it('stop durante a carga fecha o store', async () => {
    const store = memoryTickStore();
    store.close = vi.fn();
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const { deps } = makeDeps({ openStore: async () => store });
    const base = deps.fetchHistory;
    deps.fetchHistory = vi.fn(async (req) => { await gate; return base(req); });
    const rt = new LabRuntime(deps);
    const p = rt.start(cfg());
    await vi.advanceTimersByTimeAsync(0);
    rt.stop();
    release();
    await p.catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(store.close).toHaveBeenCalled();
  });

  it('desconectar a conta apaga os payouts (empate e margem voltam a null)', async () => {
    const { deps } = makeDeps();
    const rt = new LabRuntime(deps);
    const engine = await rt.start(cfg());
    rt.setAccount(true);
    await vi.advanceTimersByTimeAsync(300 * 20);
    const withPayout = engine.getView().syms['R_100'].contracts.find(c => c.payout !== null);
    expect(withPayout).toBeDefined();
    rt.setAccount(false);
    for (const m of MARKETS) for (const c of engine.getView().syms[m.sym].contracts) expect(c.payout).toBeNull();
  });

  it('updateConfig chamado antes do engine existir é aplicado quando ele nasce', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const { deps } = makeDeps({ openStore: async () => { await gate; return memoryTickStore(); } });
    const rt = new LabRuntime(deps);
    const p = rt.start(cfg());
    rt.updateConfig({ windowSize: 200 });
    release();
    const engine = await p;
    expect(engine.getConfig().windowSize).toBe(200);
  });

  it('onChange avisa mudanças de status', async () => {
    const { deps } = makeDeps();
    const rt = new LabRuntime(deps);
    const cb = vi.fn();
    rt.onChange(cb);
    await rt.start(cfg());
    expect(cb).toHaveBeenCalled();
  });

  it('recarrega o saldo e o log de papel gravados no store', async () => {
    const store = memoryTickStore();
    await store.setState('bb2_lab_paper', {
      start: 100, balance: 103.5, nextId: 2,
      records: [{
        id: 1, t: '2026-11-28T15:00:00.000Z', mode: 'PAPEL', sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0,
        baseStake: 1, stake: 1, payout: 0.2, entryDigit: 0, exitDigit: 7, result: 'WIN', profit: 3.5, balance: 103.5,
        meta: { kind: 'padrao', origins: ['manual'], status: null, rank: null, patternLen: 4, wilson: null, margin: null, marginKind: 'estimada', expectationPer1: null, windowSize: 300, validationEntries: null, llr: null, costPer1: null, costRank: null },
      }],
    });
    const { deps } = makeDeps({ openStore: async () => store });
    const rt = new LabRuntime(deps);
    const engine = await rt.start(cfg());
    expect(engine.getView().paper.balance).toBeCloseTo(103.5, 10);
    expect(engine.getView().paper.records).toHaveLength(1);
  });
});
