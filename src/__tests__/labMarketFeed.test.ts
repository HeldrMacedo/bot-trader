// @vitest-environment jsdom
// Fase 2 do módulo próprio: fora do Ultra 2 ninguém assina os ticks nem acompanha a conta por ele.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';

type Handler = (data?: any) => void;
const fake = {
  isMarketConnected: false,
  handlers: new Map<string, { ev: string; fn: Handler }>(),
  seq: 0,
  storage: null as any[] | null,
  subscribe: vi.fn(async (_p: any) => ({ subscription: { id: 'x' } })),
  observerInstance: {
    on(ev: string, fn: Handler) { const id = `h${++fake.seq}`; fake.handlers.set(id, { ev, fn }); return id; },
    removeById(id: string) { fake.handlers.delete(id); },
  },
  getStorageDerivAccount() { return fake.storage; },
  emit(ev: string, data?: any) { for (const h of [...fake.handlers.values()]) if (h.ev === ev) h.fn(data); },
};

vi.mock('../app/services/DerivService', () => ({ DerivService: { getInstance: () => fake } }));

import { useLabMarketFeed, useLabTicks } from '../app/hooks/useLabMarketFeed';
import { MARKETS } from '../app/services/derivMarkets';

const account = (active: string) => ({ activeToken: active, tokens: [{ token: 'a1', loginid: 'CR1' }] });

beforeEach(() => {
  fake.isMarketConnected = false;
  fake.handlers.clear();
  fake.storage = null;
  fake.subscribe.mockClear();
});
afterEach(cleanup);

describe('useLabMarketFeed', () => {
  it('acompanha a conexão do canal público sem assinar nada', () => {
    const { result } = renderHook(() => useLabMarketFeed());
    expect(result.current.connected).toBe(false);
    fake.isMarketConnected = true;
    act(() => fake.emit('market.open'));
    expect(result.current.connected).toBe(true);
    expect(fake.subscribe).not.toHaveBeenCalled();
  });

  it('useLabTicks: desligado não assina; ligado assina os sete mercados uma vez', () => {
    const { rerender } = renderHook((on: boolean) => useLabTicks(on), { initialProps: false });
    expect(fake.subscribe).not.toHaveBeenCalled();
    rerender(true);
    expect(fake.subscribe.mock.calls.map(c => c[0])).toEqual(MARKETS.map(m => ({ ticks: m.sym })));
    rerender(true);
    expect(fake.subscribe).toHaveBeenCalledTimes(MARKETS.length);
  });

  it('hasAccount segue a conta ativa (armazenada e por account.update)', () => {
    fake.storage = [account('zz')];
    const { result } = renderHook(() => useLabMarketFeed());
    expect(result.current.hasAccount).toBe(false);
    act(() => fake.emit('account.update', account('a1')));
    expect(result.current.hasAccount).toBe(true);
    expect(result.current.accountInfo).toEqual(account('a1'));
  });

  it('conta armazenada válida já conta como conectada', () => {
    fake.storage = [account('a1')];
    const { result } = renderHook(() => useLabMarketFeed());
    expect(result.current.hasAccount).toBe(true);
  });

  it('desmontar remove os ouvintes', () => {
    const { unmount } = renderHook(() => useLabMarketFeed());
    expect(fake.handlers.size).toBeGreaterThan(0);
    unmount();
    expect(fake.handlers.size).toBe(0);
  });
});
