// @vitest-environment jsdom
// Home: a queda do canal no meio da carga encerra o laço antigo; só o da reconexão continua.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import React from 'react';

const fake = vi.hoisted(() => ({
  isMarketConnected: true,
  sent: [] as { sym: string; resolve: (v: unknown) => void; reject: (e: unknown) => void }[],
  on: {} as Record<string, ((d?: unknown) => void)[]>,
}));
vi.mock('@/app/services/DerivService', () => ({
  DerivService: {
    getInstance: () => ({
      get isMarketConnected() { return fake.isMarketConnected; },
      observerInstance: { on: (ev: string, cb: () => void) => { (fake.on[ev] ??= []).push(cb); return ev; }, removeById: () => {} },
      send: (p: { ticks_history?: string }) => (p.ticks_history
        ? new Promise((resolve, reject) => { fake.sent.push({ sym: p.ticks_history!, resolve, reject }); }) : Promise.resolve({})),
      updateVolatility: () => {}, setAccountData: () => {}, getStorageDerivAccount: () => [],
    }),
  },
}));
vi.mock('@/app/services/userService', () => ({ getUser: async () => null }));
vi.mock('../app/(withSidebar)/home/components/TicksGraph', () => ({ default: () => null }));
vi.mock('../app/(withSidebar)/home/components/Authentication', () => ({ default: () => null }));
vi.mock('../app/(withSidebar)/home/components/buyTable', () => ({ default: () => null }));

import { TicksTest } from '../app/(withSidebar)/home/components/TicksTest';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Home — histórico de ticks na reconexão', () => {
  it('não deixa dois laços pedindo os mesmos mercados', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<TicksTest />);
    expect(fake.sent.map(s => s.sym)).toEqual(['R_100']);
    await act(async () => { fake.isMarketConnected = false; fake.sent[0].reject({ code: 'Disconnected' }); });
    expect(fake.sent).toHaveLength(1);
    await act(async () => { fake.isMarketConnected = true; fake.on['market.open'].forEach(cb => cb()); });
    await act(async () => { fake.sent[1].resolve({}); });
    expect(fake.sent.map(s => s.sym)).toEqual(['R_100', 'R_100', 'R_75']);
  });
});
