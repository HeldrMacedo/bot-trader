import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { LabRuntime, type LabRuntimeDeps } from '../app/services/patternLab/labRuntime';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { MARKETS } from '../app/services/bearbot2.types';
import * as discoveryRunner from '../app/services/patternLab/discoveryRunner';
import * as digitRunner from '../app/services/digitLab/digitRunner';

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

  // Dívida 49: desligar e religar rápido não pode derrubar os jobs do laboratório novo.
  it('os workers do runtime antigo são soltos já no stop, antes de outro começar', async () => {
    const digits = vi.spyOn(digitRunner, 'disposeDigitWorker'), found = vi.spyOn(discoveryRunner, 'disposeDiscoveryWorker');
    const calls = () => [digits.mock.calls.length, found.mock.calls.length];
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const slow = memoryTickStore();
    const setState = slow.setState.bind(slow);
    let hold = false, stores = 0;
    const { deps } = makeDeps({ openStore: async () => (stores++ ? memoryTickStore() : { ...slow, setState: async (k: string, v: unknown) => { if (hold) await gate; await setState(k, v); } }) });
    const rt = new LabRuntime(deps);
    const old = await rt.start(cfg());
    old.resetPaper(); // algo a gravar no desligamento
    hold = true;
    const before = calls();
    rt.stop();
    const after = calls();
    expect(after).toEqual(before.map(n => n + 1));
    await rt.start(cfg());
    release(); // a gravação antiga só termina com o novo já rodando
    await vi.advanceTimersByTimeAsync(10);
    expect(calls()).toEqual(after);
    digits.mockRestore(); found.mockRestore();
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

  it('LIMPAR durante a carga: a resposta pedida antes não devolve o histórico; só conta o que chega depois', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const store = memoryTickStore();
    const { deps, emit } = makeDeps({ openStore: async () => store });
    const base = deps.fetchHistory;
    deps.fetchHistory = vi.fn(async (req) => { await gate; return base(req); });
    const rt = new LabRuntime(deps);
    const p = rt.start(cfg());
    await vi.advanceTimersByTimeAsync(0);
    const first = MARKETS[0].sym, last = MARKETS[MARKETS.length - 1].sym;
    emit({ sym: first, epoch: 1001, quote: 1007 });
    await rt.engine!.clearData({ sym: first });
    emit({ sym: first, epoch: 1002, quote: 1008 });
    release();
    const engine = await p;
    expect(engine.getDigits(first)).toEqual([8]);
    expect((await store.last(first, 10)).map(t => t.epoch).filter(e => e <= 1001)).toEqual([]);
    expect(engine.getView().syms[last].historyCount).toBe(400);
  });

  it('LIMPAR no meio da gravação e desligar em seguida: os ticks apagados não voltam ao store', async () => {
    const store = memoryTickStore();
    const first = MARKETS[0].sym;
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const replace = store.replace.bind(store);
    const { deps } = makeDeps({
      openStore: async () => ({ ...store, replace: async (s: string, t: Parameters<typeof replace>[1]) => { await replace(s, t); await gate; } }),
      fetchHistory: async (req) => {
        const end = req.end === 'latest' ? 9000 : req.end;
        const times = Array.from({ length: req.count }, (_, i) => end - req.count + 1 + i);
        return { times, prices: times };
      },
      nowEpoch: () => 9000,
    });
    const rt = new LabRuntime(deps);
    const p = rt.start(cfg({ historyMax: 6000 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(await store.last(first, 9000)).toHaveLength(2000); // a primeira página já está gravada
    await rt.engine!.clearData({ sym: first });
    rt.stop();
    release();
    await p.catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(await store.last(first, 9000)).toEqual([]);
  });

  it('desligar durante a última limpeza não volta o runtime para pronto', async () => {
    const store = memoryTickStore();
    const last = MARKETS[MARKETS.length - 1].sym;
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    let hold = false;
    const { deps } = makeDeps({ openStore: async () => ({ ...store, clear: async (s?: string) => { await store.clear(s); if (hold) await gate; } }) });
    const base = deps.fetchHistory;
    const rt = new LabRuntime(deps);
    deps.fetchHistory = vi.fn(async (req) => {
      if (req.sym === last) { await rt.engine!.clearData({ sym: last }); hold = true; }
      return base(req);
    });
    const p = rt.start(cfg());
    await vi.advanceTimersByTimeAsync(0);
    expect(hold).toBe(true);
    rt.stop();
    release();
    await p.catch(() => {});
    expect(rt.status.phase).toBe('idle');
  });

  it('LIMPAR enquanto o histórico salvo é lido: os ticks apagados não aparecem', async () => {
    const store = memoryTickStore();
    const first = MARKETS[0].sym;
    await store.append([{ sym: first, epoch: 900, digit: 3 }]);
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const last = store.last.bind(store);
    const { deps } = makeDeps({ openStore: async () => ({ ...store, last: async (s: string, n: number) => { const a = await last(s, n); await gate; return a; } }), fetchHistory: () => new Promise(() => {}) });
    const rt = new LabRuntime(deps);
    void rt.start(cfg());
    await vi.advanceTimersByTimeAsync(0);
    await rt.engine!.clearData({ sym: first });
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(rt.engine!.getDigits(first)).toEqual([]);
  });

  it('contrato desativado no meio do gale segue com o payout renovado até o ciclo acabar', async () => {
    const { deps } = makeDeps();
    const rt = new LabRuntime(deps);
    rt.setAccount(true);
    const engine = await rt.start(cfg());
    const op = (engine as unknown as { operator: { selection: unknown; galeLevel: number } }).operator;
    op.selection = { sym: 'R_100', key: 'over:1', pattern: 'LLLL' };
    op.galeLevel = 1;
    rt.updateConfig({ contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: false }, { id: 'c2', kind: 'under', digit: 7, enabled: true }] });
    const send = deps.sendProposal as ReturnType<typeof vi.fn>;
    send.mockClear();
    send.mockResolvedValue({ proposal: { ask_price: 1, payout: 1.3 } });
    await vi.advanceTimersByTimeAsync(130_000);
    expect(send.mock.calls.some(([r]) => r.contract_type === 'DIGITOVER' && r.underlying_symbol === 'R_100')).toBe(true);
    expect(engine.getPayout('R_100', 'over:1')).toBeCloseTo(0.3);
    rt.stop();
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

  it('troca direta de conta: o payout da anterior não vale e a coleta recomeça já', async () => {
    const { deps } = makeDeps();
    const rt = new LabRuntime(deps);
    rt.setAccount(true, 'CR1');
    const engine = await rt.start(cfg());
    await vi.advanceTimersByTimeAsync(300 * 20);
    expect(engine.getPayout('R_100', 'over:1')).toBeCloseTo(0.2);
    const send = deps.sendProposal as ReturnType<typeof vi.fn>;
    send.mockResolvedValue({ proposal: { ask_price: 1, payout: 1.1 } });
    rt.setAccount(true, 'CR1'); // a mesma conta não muda nada
    expect(engine.getPayout('R_100', 'over:1')).toBeCloseTo(0.2);
    rt.setAccount(true, 'CR2');
    expect(engine.getPayout('R_100', 'over:1')).toBeNull();
    await vi.advanceTimersByTimeAsync(300 * 20);
    expect(engine.getPayout('R_100', 'over:1')).toBeCloseTo(0.1);
    rt.stop();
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

describe('LabRuntime — lacuna com o laboratório ligado (D12)', () => {
  /** Histórico da Deriv: 1 tick por segundo até `end`; o dígito é o último do epoch. */
  function world(over: Partial<LabRuntimeDeps> = {}) {
    let clock = 1000;
    const store = memoryTickStore();
    const t = makeDeps({
      openStore: async () => store,
      nowEpoch: () => clock,
      fetchHistory: vi.fn(async (req: { sym: string; end: number | 'latest'; count: number }) => {
        const end = req.end === 'latest' ? clock : req.end;
        const times = Array.from({ length: Math.min(req.count, 2000) }, (_, i) => end - Math.min(req.count, 2000) + 1 + i);
        return { times, prices: times };
      }),
      ...over,
    });
    const at = (sym: string, epoch: number) => { clock = Math.max(clock, epoch); t.emit({ sym, epoch, quote: epoch }); };
    return { ...t, store, at };
  }
  const epochs = (rt: LabRuntime, sym: string) => (rt.engine as unknown as { history: Record<string, { epoch: number }[]> }).history[sym].map(x => x.epoch);
  const contiguous = (es: number[]) => es.every((e, i) => i === 0 || e === es[i - 1] + 1);

  it('depois de uma queda busca só a lacuna daquela volatilidade; ticks da espera entram uma vez', async () => {
    const t = world();
    const rt = new LabRuntime(t.deps);
    await rt.start(cfg());
    const fetch = t.deps.fetchHistory as ReturnType<typeof vi.fn>;
    fetch.mockClear();
    t.at('R_100', 1001);
    t.at('R_100', 1030);
    t.at('R_100', 1031);
    t.at('R_75', 1001);
    await vi.advanceTimersByTimeAsync(0);
    t.at('R_100', 1032);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toMatchObject({ sym: 'R_100' });
    const es = epochs(rt, 'R_100');
    expect(es[es.length - 1]).toBe(1032);
    expect(contiguous(es)).toBe(true);
    await rt.engine!.flush();
    expect((await t.store.last('R_100', 40)).map(x => x.epoch)).toEqual(es.slice(-40));
    rt.stop();
  });

  it('ritmo normal (1 a 2 s) não pede histórico', async () => {
    const t = world();
    const rt = new LabRuntime(t.deps);
    await rt.start(cfg());
    (t.deps.fetchHistory as ReturnType<typeof vi.fn>).mockClear();
    for (let e = 1002; e < 1040; e += 2) t.at('R_100', e);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.deps.fetchHistory).not.toHaveBeenCalled();
    rt.stop();
  });

  it('pedido que falha não para a coleta: os ticks ao vivo seguem', async () => {
    const t = world();
    const rt = new LabRuntime(t.deps);
    await rt.start(cfg());
    (t.deps.fetchHistory as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('x'));
    t.at('R_100', 1030);
    await vi.advanceTimersByTimeAsync(0);
    t.at('R_100', 1031);
    const es = epochs(rt, 'R_100');
    expect(es.slice(-2)).toEqual([1030, 1031]);
    expect(es).toContain(1000);
    rt.stop();
  });

  it('LIMPAR durante a busca: o histórico apagado não volta', async () => {
    let release: () => void = () => {};
    const t = world();
    const rt = new LabRuntime(t.deps);
    await rt.start(cfg());
    const base = (t.deps.fetchHistory as ReturnType<typeof vi.fn>).getMockImplementation() as LabRuntimeDeps['fetchHistory'];
    const gate = new Promise<void>(r => { release = r; });
    (t.deps.fetchHistory as ReturnType<typeof vi.fn>).mockImplementation(async (r) => { await gate; return base(r); });
    t.at('R_100', 1030);
    await vi.advanceTimersByTimeAsync(0);
    await rt.engine!.clearData({ sym: 'R_100' });
    t.at('R_100', 1031);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(epochs(rt, 'R_100')).toEqual([1031]);
    expect((await t.store.last('R_100', 10)).map(x => x.epoch).filter(e => e < 1031)).toEqual([]);
    rt.stop();
  });

  it('papel com entrada aberta liquida com o primeiro tick da lacuna, e nada abre com tick recuperado', async () => {
    const t = world();
    const rt = new LabRuntime(t.deps);
    const engine = await rt.start(cfg());
    engine.setPayout('R_100', 'over:1', 0.2);
    // dígito = último do epoch: 1001 → 1 (L) ... 1010 → 0 (L), 1011 → 1 (L), 1012 → 2 (W)
    for (let e = 1001; e <= 1008; e++) t.at('R_100', e);
    expect(engine.selectManual({ sym: 'R_100', key: 'over:1', pattern: 'WWLL' }).ok).toBe(true);
    for (let e = 1009; e <= 1011; e++) t.at('R_100', e); // 9 W, 0 L, 1 L: com o 8 W completa WWLL
    expect(engine.getView().paper.phase).toBe('pending');
    t.at('R_100', 1040);                                  // queda: 1012 era o tick da entrada
    await vi.advanceTimersByTimeAsync(0);
    const p = engine.getView().paper;
    expect(p.records[0]).toMatchObject({ exitDigit: 2, result: 'WIN' });
    expect(p.records).toHaveLength(1);
    expect(p.phase).toBe('waiting');
    rt.stop();
  });
});

describe('LabRuntime — lacuna: corridas com LIMPAR e com a carga', () => {
  const history = (rt: LabRuntime, sym: string) => rt.engine!.getTicks(sym).map(x => x.epoch);

  it('um tick perdido (4 s num mercado de 2 s) já é lacuna', async () => {
    const { deps, emit } = makeDeps();
    const rt = new LabRuntime(deps);
    await rt.start(cfg());
    (deps.fetchHistory as ReturnType<typeof vi.fn>).mockClear();
    emit({ sym: 'R_100', epoch: 1002, quote: 2 });
    emit({ sym: 'R_100', epoch: 1006, quote: 6 });
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.fetchHistory).toHaveBeenCalledTimes(1);
    rt.stop();
  });

  it('tick que chega durante a busca e não vem na resposta entra uma vez, na tela e no store', async () => {
    const store = memoryTickStore();
    const { deps, emit } = makeDeps({ openStore: async () => store });
    const rt = new LabRuntime(deps);
    await rt.start(cfg());
    let answer: (v: { times: number[]; prices: number[] }) => void = () => {};
    deps.fetchHistory = () => new Promise(r => { answer = r; });
    emit({ sym: 'R_100', epoch: 1010, quote: 0 });
    await vi.advanceTimersByTimeAsync(0);
    emit({ sym: 'R_100', epoch: 1012, quote: 2 });
    const times = [1002, 1004, 1006, 1008, 1010];
    answer({ times, prices: times });
    await vi.advanceTimersByTimeAsync(0);
    expect(history(rt, 'R_100').slice(-7)).toEqual([1000, ...times, 1012]);
    expect((await store.last('R_100', 7)).map(t => t.epoch)).toEqual([1000, ...times, 1012]);
    rt.stop();
  });

  it('LIMPAR durante a leitura final do store: o histórico apagado não volta', async () => {
    const store = memoryTickStore();
    const last = store.last.bind(store);
    let hold: Promise<void> | null = null;
    const { deps, emit } = makeDeps({ openStore: async () => ({ ...store, last: async (s: string, n: number) => { const a = await last(s, n); if (hold && n > 1) await hold; return a; } }) });
    const rt = new LabRuntime(deps);
    await rt.start(cfg());
    let release: () => void = () => {};
    hold = new Promise<void>(r => { release = r; });
    emit({ sym: 'R_100', epoch: 1030, quote: 0 });
    await vi.advanceTimersByTimeAsync(0);
    await rt.engine!.clearData({ sym: 'R_100' });
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(history(rt, 'R_100')).toEqual([]);
    rt.stop();
  });

  it('lacuna depois do LIMPAR: a busca pede com folga, mas o que foi apagado não volta', async () => {
    const store = memoryTickStore();
    let clock = 1000;
    const { deps, emit } = makeDeps({
      openStore: async () => store, nowEpoch: () => clock,
      fetchHistory: async (req) => { const times = Array.from({ length: req.count }, (_, i) => clock - req.count + 1 + i); return { times, prices: times }; },
    });
    const rt = new LabRuntime(deps);
    await rt.start(cfg());
    await rt.engine!.clearData({ sym: 'R_100' });
    for (const e of [1001, 1010]) { clock = e; emit({ sym: 'R_100', epoch: e, quote: e }); }
    await vi.advanceTimersByTimeAsync(0);
    const expected = Array.from({ length: 10 }, (_, i) => 1001 + i);
    expect(history(rt, 'R_100')).toEqual(expected);
    expect((await store.last('R_100', 100)).map(t => t.epoch)).toEqual(expected);
    rt.stop();
  });

  it('queda durante a carga inicial: a fila também passa pela detecção de lacuna', async () => {
    let clock = 1000;
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    const first = MARKETS[0].sym;
    let calls = 0;
    const { deps, emit } = makeDeps({
      nowEpoch: () => clock,
      fetchHistory: async (req) => {
        const end = clock; // a resposta é de antes da queda
        if (req.sym === first && calls++ === 0) await gate;
        const n = Math.min(req.count, 2000);
        const times = Array.from({ length: n }, (_, i) => end - n + 1 + i);
        return { times, prices: times };
      },
    });
    const rt = new LabRuntime(deps);
    const p = rt.start(cfg({ historyMax: 600 }));
    await vi.advanceTimersByTimeAsync(0);
    clock = 1031;
    emit({ sym: first, epoch: 1030, quote: 0 });
    emit({ sym: first, epoch: 1031, quote: 1 });
    release();
    await p;
    await vi.advanceTimersByTimeAsync(0);
    const es = history(rt, first);
    expect(es[es.length - 1]).toBe(1031);
    expect(es.every((e, i) => i === 0 || e === es[i - 1] + 1)).toBe(true);
    rt.stop();
  });
});

describe('LabRuntime — segunda queda durante a busca', () => {
  it('a lacuna entre os ticks que esperavam também é preenchida', async () => {
    const store = memoryTickStore();
    let hold: Promise<void> | null = null;
    const append = store.append.bind(store);
    let clock = 1000;
    const { deps, emit } = makeDeps({
      openStore: async () => ({ ...store, append: async (t: Parameters<typeof append>[0]) => { if (hold) await hold; await append(t); } }),
      nowEpoch: () => clock,
      fetchHistory: vi.fn(async (req: { count: number }) => {
        const end = clock - (clock % 2);
        const times = Array.from({ length: Math.min(req.count, 400) }, (_, i, n = Math.min(req.count, 400)) => end - 2 * (n - 1 - i));
        return { times, prices: times };
      }),
    });
    const rt = new LabRuntime(deps);
    await rt.start(cfg());
    let release: () => void = () => {};
    clock = 1010;
    emit({ sym: 'R_100', epoch: 1010, quote: 1010 });
    await vi.advanceTimersByTimeAsync(0);             // nada pendente a gravar: a resposta já veio até 1010
    hold = new Promise<void>(r => { release = r; });
    clock = 1020;
    emit({ sym: 'R_100', epoch: 1020, quote: 1020 }); // outra busca, presa na gravação
    await vi.advanceTimersByTimeAsync(0);
    clock = 1028;
    emit({ sym: 'R_100', epoch: 1022, quote: 1022 });
    emit({ sym: 'R_100', epoch: 1028, quote: 1028 }); // 1024 e 1026 perdidos durante a espera
    hold = null;
    release();
    await vi.advanceTimersByTimeAsync(0);
    const es = rt.engine!.getTicks('R_100').map(t => t.epoch);
    expect(es[es.length - 1]).toBe(1028);
    expect(es.filter(e => e >= 1000)).toEqual(Array.from({ length: 15 }, (_, i) => 1000 + 2 * i));
    rt.stop();
  });

  it('Deriv sem os ticks que faltam: não fica pedindo sem parar', async () => {
    const { deps, emit } = makeDeps();
    const rt = new LabRuntime(deps);
    await rt.start(cfg());
    const fetch = deps.fetchHistory as ReturnType<typeof vi.fn>;
    fetch.mockClear();
    emit({ sym: 'R_100', epoch: 1030, quote: 0 });    // a resposta para em 1000
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(2);
    expect(rt.engine!.getTicks('R_100').at(-1)!.epoch).toBe(1030);
    rt.stop();
  });
});

describe('LabRuntime — LIMPAR e nova queda durante a busca', () => {
  it('a lacuna entre os ticks de depois do LIMPAR também é preenchida', async () => {
    let clock = 1000;
    let hold: Promise<void> | null = null;
    const { deps, emit } = makeDeps({
      nowEpoch: () => clock,
      fetchHistory: async (req) => {
        if (hold) await hold;
        const n = Math.min(req.count, 400);
        const times = Array.from({ length: n }, (_, i) => clock - 2 * (n - 1 - i));
        return { times, prices: times };
      },
    });
    const rt = new LabRuntime(deps);
    await rt.start(cfg());
    let release: () => void = () => {};
    hold = new Promise<void>(r => { release = r; });
    clock = 1010;
    emit({ sym: 'R_100', epoch: 1010, quote: 1010 });
    await vi.advanceTimersByTimeAsync(0);
    await rt.engine!.clearData({ sym: 'R_100' });
    clock = 1028;
    for (const e of [1020, 1022, 1028]) emit({ sym: 'R_100', epoch: e, quote: e });
    hold = null;
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(rt.engine!.getTicks('R_100').map(t => t.epoch)).toEqual([1020, 1022, 1024, 1026, 1028]);
    rt.stop();
  });
});
