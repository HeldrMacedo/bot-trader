// @vitest-environment jsdom
// Ponte do executor REAL próprio com a Deriv (exec-plans 2026-12-10, módulo próprio, e 2026-12-15).
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup, waitFor } from '@testing-library/react';

type Handler = (data?: any) => void;
const ACC = { name: 'Conta', activeToken: 'a', tokens: [{ token: 'a', acct: 'CR1', is_virtual: false }, { token: 'b', acct: 'CR2', is_virtual: false }] };
const fake = {
  tradingAccount: 'CR1' as string | null,
  getTradingAccountId: () => fake.tradingAccount,
  handlers: new Map<string, { ev: string; fn: Handler }>(),
  seq: 0,
  send: vi.fn(async (_p: any): Promise<any> => ({})),
  subscribe: vi.fn(async (_p: any) => ({ subscription: { id: 's' } })),
  getStorageDerivAccount: () => [ACC],
  observerInstance: {
    on(ev: string, fn: Handler) { const id = `h${++fake.seq}`; fake.handlers.set(id, { ev, fn }); return id; },
    removeById(id: string) { fake.handlers.delete(id); },
  },
  emit(ev: string, data?: any) { for (const h of [...fake.handlers.values()]) if (h.ev === ev) h.fn(data); },
};
vi.mock('../app/services/DerivService', () => ({ DerivService: { getInstance: () => fake } }));
const persist = vi.fn();
vi.mock('../app/services/botOperationPersistence', () => ({ persistBotOperation: (...a: unknown[]) => persist(...a), operationOwner: () => 7 }));

import { useLabRealExecution, resetSharedStore } from '../app/hooks/useLabRealExecution';
import { TRADING_LOCK_KEY } from '../app/services/tradingLock';
import { openRealTradeStore } from '../app/services/patternLab/realTradeStore';
import { REAL_ACCOUNT_CHANGED, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import type { RealEntryRequest } from '../app/services/patternLab/decision';
import { fakeLocks } from './helpers/fakeLocks';

const META = { kind: 'padrao', origins: ['digitos'] } as unknown as RealEntryRequest['meta'];
const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0, kind: 'over', barrier: 1, payout: 0.2, stake: 1.5, baseStake: 1.5, meta: META };
/** POC no formato da API Options: números em texto, sem `*_display_value`. */
const poc = (id: number, over: Record<string, unknown> = {}) => ({
  proposal_open_contract: { contract_id: id, is_sold: 1, status: 'won', profit: '0.30', buy_price: '1.50', underlying_symbol: 'R_100', entry_spot: '1234.56', exit_spot: '1234.70', ...over },
});

let locks: ReturnType<typeof fakeLocks>;
beforeEach(() => {
  (globalThis as any).indexedDB = new IDBFactory();
  resetSharedStore();
  locks = fakeLocks();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks.mgr });
  fake.tradingAccount = 'CR1';
  fake.handlers.clear();
  fake.send.mockReset();
  fake.send.mockImplementation(async (p: any) => (p.buy ? { buy: { contract_id: 555 } } : p.profit_table ? { profit_table: { transactions: [] } } : {}));
  fake.subscribe.mockClear();
  persist.mockClear();
  localStorage.clear();
});
afterEach(cleanup);

type Props = Parameters<typeof useLabRealExecution>[0];
function mount(over: Partial<Props> = {}) {
  const a = {
    setRealBridge: vi.fn(), recordRealResult: vi.fn(), realAborted: vi.fn(), recordLateRealResult: vi.fn(), revokeReal: vi.fn(),
    realEntryBlock: vi.fn((): string | null => null), realLimits: vi.fn(() => ({ stopWin: 20, stopLoss: 20, pnlToday: 0 })), legacyRealTrades: vi.fn(() => []), loadRealTrades: vi.fn(),
  };
  const props: Props = { enabled: true, ready: true, accountInfo: ACC, actions: a as unknown as Props['actions'], mode: 'REAL', ...over };
  const r = renderHook((p: Props) => useLabRealExecution(p), { initialProps: props });
  const bridge = (): RealBridge => a.setRealBridge.mock.calls.filter(c => c[0])[0][0];
  return { ...r, a, props, bridge, open: () => waitFor(() => expect(bridge().gate()).toBeNull()) };
}
const buys = () => fake.send.mock.calls.filter(c => c[0].buy);

describe('useLabRealExecution', () => {
  it('registra o executor como ponte e solta ao desmontar', () => {
    const { a, unmount } = mount();
    expect(a.setRealBridge).toHaveBeenCalledWith(expect.objectContaining({ fire: expect.any(Function) }));
    unmount();
    expect(a.setRealBridge).toHaveBeenLastCalledWith(null);
    expect(fake.handlers.size).toBe(0);
  });

  it('desligado não registra nada', () => {
    const { a } = mount({ enabled: false });
    expect(a.setRealBridge).not.toHaveBeenCalled();
  });

  it('compra no formato da API Options, liquida pelo POC do contrato e lê os dígitos de saída', async () => {
    const { a, bridge, open } = mount();
    await open();
    expect(bridge().fire(REQ)).toBe(true);
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalledWith({ proposal_open_contract: 1, contract_id: 555 }));
    expect(buys()).toEqual([[{
      buy: 1, price: 1.5,
      parameters: { amount: 1.5, basis: 'stake', contract_type: 'DIGITOVER', currency: 'USD', duration: 1, duration_unit: 't', underlying_symbol: 'R_100', barrier: '1' },
    }]]);
    act(() => fake.emit('deriv.proposal_open_contract', poc(999)));       // contrato de outro módulo
    act(() => fake.emit('deriv.proposal_open_contract', poc(555, { is_sold: 0, status: 'open' }))); // ainda aberto
    expect(a.recordRealResult).not.toHaveBeenCalled();
    act(() => fake.emit('deriv.proposal_open_contract', poc(555)));
    expect(a.recordRealResult).toHaveBeenCalledWith({ win: true, profit: 0.3, stake: 1.5, account: 'CR1', contractId: 555, entryDigit: 6, exitDigit: 0 });
    await waitFor(() => expect(persist).toHaveBeenCalledWith(poc(555).proposal_open_contract, expect.objectContaining({ tokens: [expect.objectContaining({ is_virtual: false })] }), 7));
  });

  it('erro da Deriv na compra devolve a entrada com o texto da Deriv', async () => {
    const { a, bridge, open } = mount();
    await open();
    // o `send` do DerivService rejeita com o objeto `data.error` (não um Error)
    fake.send.mockRejectedValueOnce({ code: 'InsufficientBalance', message: 'Saldo insuficiente' });
    bridge().fire(REQ);
    await waitFor(() => expect(a.realAborted).toHaveBeenCalledWith({ late: false, reason: 'Saldo insuficiente' }));
  });

  it('sem conta o REAL não está disponível', () => {
    const { bridge } = mount({ accountInfo: null });
    expect(bridge().available()).toBe('Conecte uma conta para operar no real.');
  });

  it('o stop é lido no engine na hora da porta, sem depender de a tela redesenhar', async () => {
    const { a, bridge, open } = mount();
    await open();
    a.realLimits.mockReturnValue({ stopWin: 20, stopLoss: 1, pnlToday: -1 });
    expect(bridge().gate()).toBe('Stop Loss do REAL do laboratório atingido.');
  });
});

describe('conta (R01)', () => {
  it('trocar ou desconectar a conta revoga o REAL, mesmo com a tela ainda em PAPEL', () => {
    const { rerender, props, a } = mount({ mode: 'PAPEL' });
    expect(a.revokeReal).not.toHaveBeenCalled();
    rerender({ ...props, accountInfo: { ...ACC, activeToken: 'b' } });
    expect(a.revokeReal).toHaveBeenCalledWith(REAL_ACCOUNT_CHANGED);
    rerender({ ...props, accountInfo: null });
    expect(a.revokeReal).toHaveBeenCalledTimes(2);
  });

  it('canal de trading já em outra conta, ou fechado: nada é enviado, mesmo com a tela na conta confirmada', async () => {
    const { bridge, open } = mount();
    await open();
    for (const other of ['CR2', null]) {
      fake.tradingAccount = other;
      expect(bridge().account()).toBeNull();
      expect(bridge().gate()).not.toBeNull();
      expect(bridge().fire(REQ)).toBe(false);
    }
    expect(buys()).toEqual([]);
  });

  it('token renovado da mesma conta não derruba o REAL', () => {
    const { rerender, props, a } = mount();
    rerender({ ...props, accountInfo: { ...ACC, activeToken: 'a2', tokens: [{ token: 'a2', acct: 'CR1', is_virtual: false }] } });
    expect(a.revokeReal).not.toHaveBeenCalled();
  });
});

describe('posse exclusiva (R08)', () => {
  it('em REAL segura a posse e o aviso entre módulos; de volta ao papel solta os dois', async () => {
    const { rerender, props, open } = mount();
    await open();
    expect(locks.count()).toBe(1);
    expect(JSON.parse(localStorage.getItem(TRADING_LOCK_KEY)!)).toMatchObject({ owner: 'laboratorio' });
    rerender({ ...props, mode: 'PAPEL' });
    await waitFor(() => expect(locks.count()).toBe(0));
    expect(localStorage.getItem(TRADING_LOCK_KEY)).toBeNull();
  });

  it('duas abas em REAL ao mesmo tempo: uma volta ao papel e não envia nada', async () => {
    const one = mount(), two = mount();
    await one.open();
    await waitFor(() => expect(two.a.revokeReal).toHaveBeenCalledWith(expect.stringMatching(/operando REAL/)));
    expect(one.a.revokeReal).not.toHaveBeenCalled();
    expect(two.bridge().fire(REQ)).toBe(false);
    expect(buys()).toEqual([]);
  });

  it('navegador sem Web Locks: REAL indisponível com motivo', () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    expect(mount().bridge().available()).toMatch(/trava exclusiva/);
  });

  it('clássico operando REAL em outra aba aparece como motivo', () => {
    localStorage.setItem(TRADING_LOCK_KEY, JSON.stringify({ owner: 'classico', tabId: 'outra', reason: 'Bot clássico operando REAL em outra aba.', expires: Date.now() + 60_000 }));
    expect(mount().bridge().available()).toBe('Bot clássico operando REAL em outra aba.');
  });
});

describe('contrato que liquida longe da tela (R06, dívida 47)', () => {
  it('a Deriv não responde à conferência (queda no meio): a próxima não fica presa', async () => {
    const db = await openRealTradeStore();
    await db.putPending({ id: 'z', account: 'CR1', contractId: 701, openedAt: Date.now() - 5_000, req: REQ });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fake.send.mockImplementation(() => new Promise(() => {}));
      const t = mount();
      await waitFor(() => expect(fake.send).toHaveBeenCalled());
      fake.send.mockImplementation(async (p: any) => (p.proposal_open_contract ? poc(701, { status: 'lost', profit: '-1.50' }) : {}));
      act(() => fake.emit('open'));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(t.bridge().gate()).toBeNull();
      expect(t.a.loadRealTrades).toHaveBeenLastCalledWith('CR1', [expect.objectContaining({ contractId: 701, profit: -1.5 })]);
    } finally { vi.useRealTimers(); }
  });

  it('aba que assume o REAL depois confere a ordem da que fechou, e a perda fecha o stop', async () => {
    const one = mount(), two = mount({ mode: 'PAPEL' });
    // PnL do dia = soma do que o laboratório carregou, como no engine
    two.a.realLimits.mockImplementation(() => ({ stopWin: 20, stopLoss: 1.5, pnlToday: ((two.a.loadRealTrades.mock.lastCall as any)?.[1] ?? []).reduce((s: number, t: any) => s + t.profit, 0) }));
    await one.open();
    await waitFor(() => expect(two.a.loadRealTrades).toHaveBeenCalledTimes(2)); // já conferida, com PnL zero
    one.bridge().fire(REQ);
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled());
    one.unmount();
    two.rerender({ ...two.props, mode: 'REAL' });
    await waitFor(() => expect(two.bridge().gate()).toMatch(/Conferindo 1 ordem/));
    act(() => fake.emit('deriv.proposal_open_contract', poc(555, { status: 'lost', profit: '-1.50' })));
    await waitFor(() => expect(two.bridge().gate()).toBe('Stop Loss do REAL do laboratório atingido.'));
  });

  it('POC terminal sem lucro válido não liquida: espera o que traz o número', async () => {
    const { a, bridge, open } = mount();
    await open();
    bridge().fire(REQ);
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled());
    for (const profit of [undefined, null, 'x']) act(() => fake.emit('deriv.proposal_open_contract', poc(555, { profit })));
    expect(a.recordRealResult).not.toHaveBeenCalled();
    act(() => fake.emit('deriv.proposal_open_contract', poc(555, { status: 'lost', profit: '-1.50' })));
    expect(a.recordRealResult).toHaveBeenCalledWith(expect.objectContaining({ profit: -1.5 }));
  });

  it('antes de o engine existir nada é carregado nem liberado', async () => {
    const t = mount({ ready: false });
    act(() => fake.emit('open'));
    await new Promise(r => setTimeout(r, 30));
    expect(t.a.loadRealTrades).not.toHaveBeenCalled();
    expect(t.bridge().gate()).toMatch(/Carregando/);
    t.rerender({ ...t.props, ready: true });
    await t.open();
  });

  it('voltar a uma conta já conferida fecha a porta até recarregar o resultado dela', async () => {
    const { rerender, props, open, bridge } = mount();
    await open();
    fake.tradingAccount = 'CR2';
    rerender({ ...props, accountInfo: { ...ACC, activeToken: 'b' } });
    await open();
    fake.tradingAccount = 'CR1';
    rerender(props);
    expect(bridge().gate()).toMatch(/Carregando/);
    await open();
  });

  it('sair da página durante a compra: na volta a perda aparece uma vez', async () => {
    const first = mount();
    await first.open();
    first.bridge().fire(REQ);
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled());
    first.unmount();
    act(() => fake.emit('deriv.proposal_open_contract', poc(555, { status: 'lost', profit: '-1.50' })));
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    const back = mount();
    await back.open();
    expect(back.a.loadRealTrades).toHaveBeenLastCalledWith('CR1', [expect.objectContaining({ contractId: 555, profit: -1.5, result: 'LOSS' })]);
  });

  it('recarga com contrato aberto: a Deriv é consultada e a porta só abre depois', async () => {
    const db = await openRealTradeStore();
    await db.putPending({ id: 'x', account: 'CR1', contractId: 700, openedAt: Date.now() - 5_000, req: REQ });
    fake.send.mockImplementation(async (p: any) => (p.proposal_open_contract ? poc(700, { status: 'lost', profit: '-1.50' }) : {}));
    const t = mount();
    expect(t.bridge().gate()).not.toBeNull();
    await t.open();
    expect(t.a.loadRealTrades).toHaveBeenLastCalledWith('CR1', [expect.objectContaining({ contractId: 700, profit: -1.5 })]);
    expect(await db.listPending('CR1')).toEqual([]);
  });

  it('canal em outra conta durante a conferência: a ordem não é descartada por "não achei"', async () => {
    const db = await openRealTradeStore();
    await db.putPending({ id: 'y', account: 'CR1', contractId: null, openedAt: Date.now() - 3_600_000, req: REQ });
    fake.send.mockImplementation(async (p: any) => { if (p.profit_table) { fake.tradingAccount = 'CR2'; return { profit_table: { transactions: [] } }; } return {}; });
    const t = mount();
    await waitFor(() => expect(t.a.loadRealTrades).toHaveBeenCalledTimes(4)); // abertura e posse: duas conferências
    expect(await db.listPending('CR1')).toHaveLength(1);
    fake.tradingAccount = 'CR1';
    expect(t.bridge().gate()).toMatch(/Conferindo 1 ordem/);
  });

  it('queda da conexão perde o POC: na reconexão o resultado é buscado e segue o ciclo', async () => {
    const t = mount();
    await t.open();
    t.bridge().fire(REQ);
    await waitFor(() => expect(fake.subscribe).toHaveBeenCalled());
    fake.send.mockImplementation(async (p: any) => (p.proposal_open_contract ? poc(555, { status: 'lost', profit: '-1.50' }) : {}));
    act(() => fake.emit('open'));
    await waitFor(() => expect(t.a.recordRealResult).toHaveBeenCalledWith(expect.objectContaining({ win: false, contractId: 555 })));
    act(() => fake.emit('deriv.proposal_open_contract', poc(555, { status: 'lost', profit: '-1.50' }))); // evento tardio repetido
    expect(t.a.recordRealResult).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
  });
});
