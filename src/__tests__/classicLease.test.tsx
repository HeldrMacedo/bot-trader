// @vitest-environment jsdom
// Lado do clássico na posse do REAL (exec-plan 2026-12-15, execução REAL, R08).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup, waitFor } from '@testing-library/react';
import { RealLease } from '../app/services/realLease';
import { fakeLocks } from './helpers/fakeLocks';

const ctx = vi.hoisted(() => ({ classic: null as unknown as import('../app/services/realLease').RealLease }));
vi.mock('../app/hooks/realLeases', () => ({ classicLease: () => ctx.classic }));
const send = vi.hoisted(() => vi.fn());
vi.mock('../app/services/DerivService', () => ({
  DerivService: {
    getInstance: () => ({
      send, subscribe: vi.fn().mockResolvedValue({}), getStorageDerivAccount: () => [], isMarketConnected: true,
      observerInstance: { on: () => 'id', removeById: () => {} },
    }),
  },
}));

import { useBearBot } from '../app/hooks/useBearBot2';
import { useClassicTradingLock } from '../app/hooks/useClassicTradingLock';

let locks: ReturnType<typeof fakeLocks>;
let lab: RealLease;
const buys = () => send.mock.calls.filter(c => c[0].buy);
beforeEach(() => {
  locks = fakeLocks();
  ctx.classic = new RealLease(locks.mgr, 'shared');
  lab = new RealLease(locks.mgr, 'exclusive');
  send.mockReset();
  send.mockImplementation(async (req: { buy?: unknown }) => (req.buy ? { buy: { contract_id: 779 } } : {}));
});
afterEach(cleanup);

async function fire(paperMode: boolean) {
  const { result } = renderHook(() => useBearBot());
  act(() => { result.current.updateConfig({ paperMode, activeSym: 'R_100', mode: 'under', digit: 7, stake: 1 }); });
  await act(async () => { await result.current.executeTrade('under'); });
  return result;
}

describe('clássico e a posse do REAL', () => {
  it('com o laboratório dono da posse, a compra REAL não sai e o log diz por quê', async () => {
    expect(await lab.acquire()).toBe(true);
    const r = await fire(false);
    expect(buys()).toHaveLength(0);
    expect(r.current.state.tradeLock).toBe(false);
    expect(JSON.stringify(r.current.state.logLines)).toMatch(/Laboratório W\/L operando REAL em outra aba/);
  });

  it('livre, compra e fica com a posse: o laboratório não liga', async () => {
    await fire(false);
    expect(buys()).toHaveLength(1);
    expect(await lab.acquire()).toBe(false);
  });

  it('em papel não pede a posse', async () => {
    await fire(true);
    expect(locks.count()).toBe(0);
  });

  it('sem Web Locks o clássico compra como antes', async () => {
    ctx.classic = new RealLease(null, 'shared');
    await fire(false);
    expect(buys()).toHaveLength(1);
  });

  it('sair da página enquanto a posse não chega: nada é comprado e a posse não fica presa', async () => {
    const { result, unmount } = renderHook(() => useBearBot());
    act(() => { result.current.updateConfig({ paperMode: false, activeSym: 'R_100', mode: 'under', digit: 7, stake: 1 }); });
    await act(async () => {
      const p = result.current.executeTrade('under');
      unmount();
      await p;
    });
    expect(buys()).toHaveLength(0);
    expect(locks.count()).toBe(0);
  });

  it('compra recusada na hora: a posse é solta e o laboratório pode ligar', async () => {
    send.mockImplementation(async (req: { buy?: unknown }) => { if (req.buy) throw { message: 'Saldo insuficiente' }; return {}; });
    const r = await fire(false);
    expect(buys()).toHaveLength(1);
    expect(r.current.state.tradeLock).toBe(false);
    expect(await lab.acquire()).toBe(true);
  });

  it('compra parada na fila da conexão deixa de valer quando o clássico sai ou perde a posse', async () => {
    const { result, unmount } = renderHook(() => useBearBot());
    act(() => { result.current.updateConfig({ paperMode: false, activeSym: 'R_100', mode: 'under', digit: 7, stake: 1 }); });
    await act(async () => { await result.current.executeTrade('under'); });
    const stillValid = buys()[0][1] as () => boolean;
    expect(stillValid()).toBe(true);
    ctx.classic.release();
    expect(stillValid()).toBe(false);
    await ctx.classic.acquire();
    unmount();
    expect(stillValid()).toBe(false);
  });

  it('robô ligado em REAL segura a posse e solta ao parar', async () => {
    const props = { realActive: true, setExternalHold: vi.fn() };
    const { rerender } = renderHook((p: typeof props) => useClassicTradingLock(p), { initialProps: props });
    await waitFor(() => expect(ctx.classic.held()).toBe(true));
    rerender({ ...props, realActive: false });
    await waitFor(() => expect(locks.count()).toBe(0));
  });
});
