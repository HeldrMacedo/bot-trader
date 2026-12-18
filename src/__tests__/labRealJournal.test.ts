// Registro durável e conferência das ordens REAL (exec-plan 2026-12-15, persistência): R03, R06, dívida 47.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { memoryRealTradeStore, openRealTradeStore, LEGACY_ACCOUNT, type PendingReal, type RealTradeStore } from '../app/services/patternLab/realTradeStore';
import { PROFIT_LIMIT, RealJournal, matchProfitRow, tradeOf, type Lookup } from '../app/services/patternLab/realJournal';
import type { RealEntryRequest } from '../app/services/patternLab/decision';
import type { SettledContract } from '../app/services/patternLab/realExecutor';
import type { LabTradeMeta } from '../app/services/patternLab/types';

const META: LabTradeMeta = { kind: 'padrao', origins: ['digitos'], status: 'aprovado', rank: 1, patternLen: 3, wilson: 0.9, margin: 0.02, marginKind: 'validada', expectationPer1: 0.01, windowSize: 300, validationEntries: 150, llr: 3, costPer1: -0.04, costRank: 1 };
const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: '587', galeLevel: 1, kind: 'over', barrier: 1, payout: 0.2, stake: 2.1, baseStake: 1, meta: META };
const T0 = Date.UTC(2026, 11, 15, 12);
const settled = (profit: number): SettledContract => ({ profit, buyPrice: 2.1, entryDigit: 7, exitDigit: 0, raw: { profit } });
const trade = (id: number, profit = -1) => tradeOf(REQ, id, settled(profit), T0);
let n = 0;

describe.each([
  ['IndexedDB', () => openRealTradeStore(`real_test_${++n}`)],
  ['memória', async () => memoryRealTradeStore()],
] as [string, () => Promise<RealTradeStore>][])('RealTradeStore — %s', (_name, make) => {
  it('o mesmo contrato conta uma vez por conta; contas não se misturam', async () => {
    const s = await make();
    expect(await s.settle('CR1', trade(10))).toBe(true);
    expect(await s.settle('CR1', trade(10, 5))).toBe(false);
    expect(await s.settle('CR2', trade(10))).toBe(true);
    expect((await s.list('CR1')).map(t => t.profit)).toEqual([-1]);
    expect(await s.list('CR3')).toEqual([]);
  });

  it('liquidar apaga a pendência, mesmo quando o contrato já estava gravado', async () => {
    const s = await make();
    const p: PendingReal = { id: 'a', account: 'CR1', contractId: 10, openedAt: T0, req: REQ };
    await s.putPending(p);
    expect(await s.listPending('CR1')).toEqual([p]);
    expect(await s.listPending('CR2')).toEqual([]);
    await s.settle('CR1', trade(10));
    await s.settle('CR1', trade(10), 'a');
    expect(await s.listPending('CR1')).toEqual([]);
  });
});

it('duas abas no mesmo banco gravando em ordem inversa: as duas liquidações ficam', async () => {
  const a = await openRealTradeStore('real_two_tabs'), b = await openRealTradeStore('real_two_tabs');
  await Promise.all([b.settle('CR1', trade(2)), a.settle('CR1', trade(1)), b.settle('CR1', trade(1))]);
  expect((await a.list('CR1')).map(t => t.contractId)).toEqual([1, 2]);
});

describe('RealJournal', () => {
  function setup(lookup: (p: PendingReal, known: Set<number>) => Promise<Lookup> = async () => ({ kind: 'none' })) {
    let now = T0;
    const store = memoryRealTradeStore();
    const persist = vi.fn(), changed = vi.fn();
    const mk = () => new RealJournal({ store: async () => store, lookup, persist, now: () => now, changed });
    return { store, persist, changed, j: mk(), reload: mk, tick: (ms: number) => { now += ms; } };
  }
  const noClaim = () => null;

  it('a gravação leva o usuário que comprou, mesmo se outro entrou antes da liquidação ou da volta', async () => {
    const store = memoryRealTradeStore(), persist = vi.fn();
    let buyer = { owner: 7, name: 'A', virtual: false };
    const mk = () => new RealJournal({ store: async () => store, lookup: async (p) => ({ kind: 'settled', contractId: p.contractId!, c: settled(1) }), persist, now: () => T0, changed: () => {}, buyer: () => buyer });
    const j = mk();
    const a = await j.open('CR1', REQ), b = await j.open('CR1', REQ);
    await j.bought(b, 21);
    buyer = { owner: 8, name: 'B', virtual: true };
    await j.settle(a, 'CR1', REQ, 20, settled(1));
    await mk().sync('CR1', noClaim, () => {});
    expect(persist.mock.calls.map(c => [c[1], c[2]])).toEqual(Array(2).fill(['CR1', { owner: 7, name: 'A', virtual: false }]));
  });

  it('sem identificar quem compra a ordem não é registrada (e sem registro não há compra)', async () => {
    const store = memoryRealTradeStore();
    const j = new RealJournal({ store: async () => store, lookup: async () => ({ kind: 'none' }), persist: vi.fn(), now: () => T0, changed: () => {}, buyer: () => null });
    await expect(j.open('CR1', REQ)).rejects.toThrow(/Conta da compra/);
    expect(await store.listPending('CR1')).toEqual([]);
  });

  it('ordem de outra aba, liquidada por ela durante a consulta: gravada uma vez, com quem comprou', async () => {
    const store = memoryRealTradeStore();
    const deps = { store: async () => store, persist: vi.fn(), now: () => T0, changed: () => {}, buyer: () => ({ owner: 7, name: 'A', virtual: false }) };
    const a = new RealJournal({ ...deps, lookup: async () => ({ kind: 'none' }) });
    const id = await a.open('CR1', REQ);
    await a.bought(id, 30);
    const b = new RealJournal({ ...deps, lookup: async () => { await a.settle(id, 'CR1', REQ, 30, settled(1)); return { kind: 'settled', contractId: 30, c: settled(1) }; } });
    await b.sync('CR1', noClaim, () => {});
    expect(deps.persist.mock.calls).toEqual([[{ profit: 1 }, 'CR1', { owner: 7, name: 'A', virtual: false }]]);
  });

  it('falha ao ler a pendência não liquida sem saber quem comprou: fica para a próxima conferência', async () => {
    const store = memoryRealTradeStore(), persist = vi.fn();
    const j = new RealJournal({ store: async () => store, lookup: async () => ({ kind: 'none' }), persist, now: () => T0, changed: () => {}, buyer: () => ({ owner: 7, name: 'A', virtual: false }) });
    const id = await j.open('CR1', REQ);
    const list = store.listPending;
    store.listPending = async () => { throw new Error('banco ocupado'); };
    await expect(j.settle(id, 'CR1', REQ, 40, settled(1))).rejects.toThrow('banco ocupado');
    store.listPending = list;
    expect(await store.listPending('CR1')).toHaveLength(1);
    await j.settle(id, 'CR1', REQ, 40, settled(1));
    expect(persist).toHaveBeenCalledWith({ profit: 1 }, 'CR1', { owner: 7, name: 'A', virtual: false });
  });

  it('sem carga o REAL espera; carregado e sem pendência, libera', async () => {
    const t = setup();
    expect(t.j.block('CR1')).toMatch(/Carregando/);
    await t.store.settle(LEGACY_ACCOUNT, trade(-3));
    await t.store.settle('CR1', trade(5));
    expect((await t.j.load('CR1')).map(x => x.contractId)).toEqual([-3, 5]);
    const seen: number[] = [];
    await t.j.sync('CR1', noClaim, (r) => { seen.push(r.length); expect(t.j.block('CR1')).not.toBeNull(); });
    expect(seen).toEqual([2, 2]);
    expect(t.j.block('CR1')).toBeNull();
  });

  it('página fechada com contrato vivo: na volta o resultado é achado, contado e gravado uma vez', async () => {
    const t = setup(async (p) => ({ kind: 'settled', contractId: p.contractId!, c: settled(-2.1) }));
    const id = await t.j.open('CR1', REQ);
    await t.j.bought(id, 77);
    const back = t.reload();
    expect(await back.sync('CR1', noClaim, () => {})).toBe(0);
    expect(await back.sync('CR1', noClaim, () => {})).toBe(0);
    const rows = await back.load('CR1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ contractId: 77, profit: -2.1, baseStake: 1, stake: 2.1, payout: 0.2, galeLevel: 1 });
    expect(t.persist).toHaveBeenCalledTimes(1);
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it('evento terminal repetido não conta nem grava de novo', async () => {
    const t = setup();
    const id = await t.j.open('CR1', REQ);
    expect(await t.j.settle(id, 'CR1', REQ, 8, settled(-2.1))).toBe(true);
    expect(await t.j.settle(id, 'CR1', REQ, 8, settled(-2.1))).toBe(false);
    expect(t.persist).toHaveBeenCalledTimes(1);
  });

  it('compra sem resposta: segura o REAL por 2 min e some se a Deriv não a conhece', async () => {
    const t = setup();
    await t.j.open('CR1', REQ);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(1);
    expect(t.j.block('CR1')).toMatch(/Conferindo 1 ordem/);
    t.tick(2 * 60_000 + 1);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(0);
    expect(t.j.block('CR1')).toBeNull();
  });

  it('resposta ambígua: continua pendente, até 24 h', async () => {
    const t = setup(async () => ({ kind: 'ambiguous' }));
    await t.j.open('CR1', REQ);
    t.tick(60 * 60_000);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(1);
    t.tick(24 * 60 * 60_000);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(0);
  });

  it('sem resposta da Deriv a ordem nunca é descartada, nem depois de 24 h', async () => {
    let online = false;
    const t = setup(async (p) => { if (!online) throw new Error('rede'); return { kind: 'settled', contractId: p.contractId!, c: settled(-2.1) }; });
    await t.j.bought(await t.j.open('CR1', REQ), 77);
    t.tick(3 * 24 * 60 * 60_000);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(1);
    online = true;
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(0);
    expect(await t.j.load('CR1')).toEqual([expect.objectContaining({ contractId: 77, profit: -2.1 })]);
  });

  it('ordem sem id não pode ficar com o contrato de outra pendência', async () => {
    const seen: number[][] = [];
    const t = setup(async (_p, known) => { seen.push([...known]); return { kind: 'open' }; });
    await t.j.open('CR1', REQ);
    await t.j.bought(await t.j.open('CR1', REQ), 88);
    t.tick(60_000);
    await t.j.sync('CR1', noClaim, () => {});
    expect(seen).toEqual([[88], [88]]);
  });

  it('a pendência de outra conta não é conferida nem bloqueia esta', async () => {
    const lookup = vi.fn(async (): Promise<Lookup> => ({ kind: 'open' }));
    const t = setup(lookup);
    await t.j.open('CR1', REQ);
    expect(await t.j.sync('CR2', noClaim, () => {})).toBe(0);
    expect(lookup).not.toHaveBeenCalled();
    expect(t.j.block('CR2')).toBeNull();
  });

  it('contrato que o executor ainda acompanha é entregue a ele', async () => {
    const t = setup(async () => ({ kind: 'settled', contractId: 9, c: settled(0.42) }));
    const id = await t.j.open('CR1', REQ);
    await t.j.bought(id, 9);
    const claim = vi.fn(async () => true);
    await t.j.sync('CR1', claim, () => {});
    expect(claim).toHaveBeenCalledWith(expect.objectContaining({ id }), 9, settled(0.42));
    expect(await t.j.load('CR1')).toEqual([]); // quem grava é o executor
  });

  it('executor que não conseguiu gravar a liquidação mantém a porta fechada', async () => {
    const t = setup(async () => ({ kind: 'settled', contractId: 9, c: settled(-1) }));
    await t.j.bought(await t.j.open('CR1', REQ), 9);
    expect(await t.j.sync('CR1', async () => false, () => {})).toBe(1);
    expect(t.j.block('CR1')).toMatch(/Conferindo 1/);
  });

  it('a compra responde durante a conferência: o palpite do extrato é largado e vale o contrato dela', async () => {
    let answer = async () => {};
    const t = setup(async () => { await answer(); return { kind: 'settled', contractId: 444, c: settled(0.42) }; });
    const id = await t.j.open('CR1', REQ);
    t.tick(60_000);
    answer = () => t.j.bought(id, 555);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(1);
    expect(await t.j.load('CR1')).toEqual([]);
    expect(await t.store.listPending('CR1')).toEqual([expect.objectContaining({ contractId: 555 })]);
  });

  it('a compra responde durante a conferência que não achou nada: a ordem não é descartada', async () => {
    let answer = async () => {};
    const t = setup(async () => { await answer(); return { kind: 'none' }; });
    const id = await t.j.open('CR1', REQ);
    t.tick(5 * 60_000);
    answer = () => t.j.bought(id, 555);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(1);
    expect(await t.store.listPending('CR1')).toEqual([expect.objectContaining({ contractId: 555 })]);
  });

  it('compra que ainda pode responder não é procurada no extrato', async () => {
    const lookup = vi.fn(async (): Promise<Lookup> => ({ kind: 'settled', contractId: 444, c: settled(0.42) }));
    const t = setup(lookup);
    await t.j.open('CR1', REQ);
    t.tick(29_000);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(1);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('contrato que a Deriv confirma aberto nunca é descartado', async () => {
    const t = setup(async () => ({ kind: 'open' }));
    await t.j.bought(await t.j.open('CR1', REQ), 77);
    t.tick(48 * 60 * 60_000);
    expect(await t.j.sync('CR1', noClaim, () => {})).toBe(1);
  });

  it('conferência antiga não reabre a porta fechada depois que ela começou', async () => {
    let release: (() => void) | null = null;
    const t = setup(() => new Promise<Lookup>(r => { release = () => r({ kind: 'none' }); }));
    await t.j.open('CR1', REQ);
    t.tick(5 * 60_000);
    const old = t.j.sync('CR1', noClaim, () => {});
    await vi.waitFor(() => expect(release).not.toBeNull());
    t.j.hold();
    release!();
    await old;
    expect(t.j.block('CR1')).toMatch(/Carregando/);
    await t.j.sync('CR1', noClaim, () => {});
    expect(t.j.block('CR1')).toBeNull();
  });

  it('id da compra gravado junto com a liquidação não ressuscita a ordem', async () => {
    const store = await openRealTradeStore('real_bought_race');
    const j = new RealJournal({ store: async () => store, lookup: async () => ({ kind: 'none' }), persist: () => {}, now: () => T0, changed: () => {} });
    const id = await j.open('CR1', REQ);
    await Promise.all([j.bought(id, 5), j.settle(id, 'CR1', REQ, 5, settled(-1))]);
    expect(await store.listPending('CR1')).toEqual([]);
  });

  it('sem armazenamento durável não há ordem', async () => {
    const j = new RealJournal({ store: async () => memoryRealTradeStore(true), lookup: async () => ({ kind: 'none' }), persist: () => {}, now: () => T0, changed: () => {} });
    await expect(j.open('CR1', REQ)).rejects.toThrow(/armazenamento durável/);
  });
});

describe('matchProfitRow', () => {
  const p: PendingReal = { id: 'a', account: 'CR1', contractId: null, openedAt: T0, req: REQ };
  const row = (over = {}) => ({ contract_id: 50, contract_type: 'DIGITOVER', underlying_symbol: 'R_100', buy_price: 2.1, sell_price: 2.52, purchase_time: T0 / 1000 + 1, sell_time: T0 / 1000 + 3, ...over });

  it('acha a compra sem id por mercado, tipo, stake e horário, com o lucro líquido', () => {
    expect(matchProfitRow(p, [row(), row({ contract_id: 51, underlying_symbol: 'R_75' })], new Set())).toMatchObject({ kind: 'settled', contractId: 50, c: { profit: 0.42, buyPrice: 2.1 } });
  });
  it.each([
    ['outro stake', { buy_price: 1 }], ['outro tipo', { contract_type: 'DIGITUNDER' }], ['fora do horário', { purchase_time: T0 / 1000 + 600 }], ['ainda aberto', { sell_time: null }],
  ])('%s não é a nossa', (_n, over) => {
    expect(matchProfitRow(p, [row(over)], new Set())).toEqual({ kind: 'none' });
  });
  it('contrato já contado é ignorado; dois candidatos são ambíguos', () => {
    expect(matchProfitRow(p, [row()], new Set([50]))).toEqual({ kind: 'none' });
    expect(matchProfitRow(p, [row(), row({ contract_id: 51 })], new Set())).toEqual({ kind: 'ambiguous' });
  });
  it('página cheia que não cobre a janela da compra é ambígua, com ou sem candidato', () => {
    const page = (last: number) => Array.from({ length: PROFIT_LIMIT }, (_, i) => row({ contract_id: 1000 + i, buy_price: 9, purchase_time: i === PROFIT_LIMIT - 1 ? last : T0 / 1000 }));
    expect(matchProfitRow(p, page(T0 / 1000 + 5), new Set())).toEqual({ kind: 'ambiguous' });
    expect(matchProfitRow(p, [row(), ...page(T0 / 1000 + 5).slice(1)], new Set())).toEqual({ kind: 'ambiguous' });
    expect(matchProfitRow(p, page(T0 / 1000 + 600), new Set())).toEqual({ kind: 'none' });
  });
  it.each([null, undefined, 'x'])('linha sem preço de venda válido (%s) não vira resultado', (sell_price) => {
    expect(matchProfitRow({ ...p, contractId: 50 }, [row({ sell_price })], new Set())).toEqual({ kind: 'none' });
  });
  it('o extrato basta para gravar a operação quando o POC não vem', () => {
    const r = matchProfitRow(p, [row()], new Set());
    expect(r.kind === 'settled' && r.c.raw).toMatchObject({ contract_id: 50, underlying_symbol: 'R_100', contract_type: 'DIGITOVER', buy_price: 2.1, profit: 0.42, barrier: '1', currency: 'USD' });
  });
  it('com o id conhecido, vale só o id', () => {
    expect(matchProfitRow({ ...p, contractId: 60 }, [row(), row({ contract_id: 60, buy_price: 9, sell_price: 0 })], new Set())).toMatchObject({ kind: 'settled', contractId: 60, c: { profit: -9 } });
  });
});
