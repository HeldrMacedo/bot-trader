// @vitest-environment jsdom
// Ponte do executor REAL próprio com a Deriv (exec-plan 2026-12-10, módulo próprio, Tarefa 3.2).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup, waitFor } from '@testing-library/react';

type Handler = (data?: any) => void;
const fake = {
  tradingAccount: 'CR1' as string | null,
  getTradingAccountId: () => fake.tradingAccount,
  handlers: new Map<string, { ev: string; fn: Handler }>(),
  seq: 0,
  send: vi.fn(async (_p: any): Promise<any> => ({ buy: { contract_id: 555 } })),
  subscribe: vi.fn(async (_p: any) => ({ subscription: { id: 's' } })),
  observerInstance: {
    on(ev: string, fn: Handler) { const id = `h${++fake.seq}`; fake.handlers.set(id, { ev, fn }); return id; },
    removeById(id: string) { fake.handlers.delete(id); },
  },
  emit(ev: string, data?: any) { for (const h of [...fake.handlers.values()]) if (h.ev === ev) h.fn(data); },
};
vi.mock('../app/services/DerivService', () => ({ DerivService: { getInstance: () => fake } }));
const persist = vi.fn();
vi.mock('../app/services/botOperationPersistence', () => ({ persistBotOperation: (...a: unknown[]) => persist(...a) }));

import { useLabRealExecution } from '../app/hooks/useLabRealExecution';
import { TRADING_LOCK_KEY } from '../app/services/tradingLock';
import { REAL_ACCOUNT_CHANGED } from '../app/services/patternLab/PatternLabEngine';
import { fakeLocks } from './helpers/fakeLocks';
import type { RealBridge } from '../app/services/patternLab/PatternLabEngine';
import type { RealEntryRequest } from '../app/services/patternLab/decision';

const ACC = { name: 'Conta', activeToken: 'a', tokens: [{ token: 'a', acct: 'CR1', is_virtual: false }, { token: 'b', acct: 'CR2', is_virtual: false }] };
const META = { kind: 'padrao', origins: ['manual'] } as unknown as RealEntryRequest['meta'];
const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0, kind: 'over', barrier: 1, payout: 0.2, stake: 1.5, baseStake: 1.5, meta: META };

function actions() {
  return {
    setRealBridge: vi.fn(), recordRealResult: vi.fn(), realAborted: vi.fn(), recordLateRealResult: vi.fn(),
    revokeReal: vi.fn(), realLimits: vi.fn(() => ({ stopWin: 20, stopLoss: 20, pnlToday: 0 })),
  };
}
type Props = Parameters<typeof useLabRealExecution>[0];
function mount(over: Partial<Props> = {}) {
  const a = actions();
  const props: Props = {
    enabled: true, accountInfo: ACC, actions: a as unknown as Props['actions'], mode: 'REAL', ...over,
  };
  const r = renderHook((p: Props) => useLabRealExecution(p), { initialProps: props });
  const bridge = (): RealBridge => a.setRealBridge.mock.calls.filter(c => c[0])[0][0];
  return { ...r, a, props, bridge, open: () => waitFor(() => expect(bridge().gate()).toBeNull()) };
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
const poc = (id: number, over: Record<string, unknown> = {}) => ({
  proposal_open_contract: {
    contract_id: id, is_sold: 1, status: 'won', profit: 0.3, buy_price: 1.5, underlying: 'R_100',
    entry_tick_display_value: '1234.56', exit_tick_display_value: '1234.70', ...over,
  },
});

let locks: ReturnType<typeof fakeLocks>;
beforeEach(() => {
  locks = fakeLocks();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks.mgr });
  fake.tradingAccount = 'CR1';
  fake.handlers.clear();
  fake.send.mockClear();
  fake.subscribe.mockClear();
  persist.mockClear();
  localStorage.clear();
});
afterEach(cleanup);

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

  it('compra pelo canal de trading no formato da API Options e liquida pelo POC do contrato', async () => {
    const { a, bridge, open } = mount();
    await open();
    expect(bridge().fire(REQ)).toBe(true);
    expect(fake.send).toHaveBeenCalledWith({
      buy: 1, price: 1.5,
      parameters: { amount: 1.5, basis: 'stake', contract_type: 'DIGITOVER', currency: 'USD', duration: 1, duration_unit: 't', underlying_symbol: 'R_100', barrier: '1' },
    });
    await flush();
    expect(fake.subscribe).toHaveBeenCalledWith({ proposal_open_contract: 1, contract_id: 555 });
    act(() => fake.emit('deriv.proposal_open_contract', poc(999)));       // contrato de outro módulo
    act(() => fake.emit('deriv.proposal_open_contract', poc(555, { is_sold: 0, status: 'open' }))); // ainda aberto
    expect(a.recordRealResult).not.toHaveBeenCalled();
    act(() => fake.emit('deriv.proposal_open_contract', poc(555)));
    expect(a.recordRealResult).toHaveBeenCalledWith({ win: true, profit: 0.3, stake: 1.5, entryDigit: 6, exitDigit: 0 });
    expect(persist).toHaveBeenCalledWith(poc(555).proposal_open_contract, ACC);
  });

  it('erro da Deriv na compra devolve a entrada com o texto da Deriv', async () => {
    // o `send` do DerivService rejeita com o objeto `data.error` (não um Error)
    fake.send.mockRejectedValueOnce({ code: 'InsufficientBalance', message: 'Saldo insuficiente' });
    const { a, bridge, open } = mount();
    await open();
    bridge().fire(REQ);
    await flush();
    expect(a.realAborted).toHaveBeenCalledWith({ late: false, reason: 'Saldo insuficiente' });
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
    expect(fake.send).not.toHaveBeenCalled();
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
    expect(fake.send).not.toHaveBeenCalled();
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
