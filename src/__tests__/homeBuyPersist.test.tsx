// @vitest-environment jsdom
// Home: a operação manual é gravada pela conta em que foi comprada, também no login que só tem conta real.
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import React from 'react';

const REAL = { token: 'r', acct: 'CR1', is_virtual: false }, DEMO = { token: 'd', acct: 'VRTC1', is_virtual: true };
const fake = vi.hoisted(() => ({ account: null as any, on: [] as ((d: any) => void)[], persist: vi.fn() }));
vi.mock('react-toastify', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/app/services/botOperationPersistence', () => ({ persistBotOperation: fake.persist }));
vi.mock('@/app/services/DerivService', () => ({
  DerivService: {
    getInstance: () => ({
      hasAuthorized: true, currentDigits: 3,
      observerInstance: { on: (_: string, cb: (d: any) => void) => { fake.on.push(cb); return cb; }, removeById: (cb: any) => { fake.on = fake.on.filter(x => x !== cb); } },
      getStorageDerivAccount: () => [structuredClone(fake.account)],
      send: async (p: any) => (p.buy ? { buy: { contract_id: 5 }, echo_req: { buy: 1 } } : {}),
      subscribe: async () => ({}), setAccountData: () => {}, saveAccount: () => {}, updateDigits: () => {},
    }),
  },
}));

import BuyTable from '../app/(withSidebar)/home/components/buyTable';

afterEach(() => { cleanup(); fake.persist.mockClear(); fake.on = []; });

it('conta real comprada; trocar para a demo antes do resultado não descarta a operação', async () => {
  const base = { name: 'Conta', volatility: 'R_100', digits: 3, amount: 1, finishedTradeList: [], results: { wins: 0, loss: 0, result: 0 }, tokens: [REAL, DEMO] };
  fake.account = { ...base, activeToken: 'r' };
  render(<BuyTable multiplicadorProp={() => {}} onPurchaseStatusChange={() => {}} />);
  await act(async () => { fireEvent.click(screen.getAllByRole('button').find(b => /acima/i.test(b.textContent!))!); });
  fake.account = { ...base, activeToken: 'd' };
  const poc = { contract_id: 5, is_sold: 1, status: 'won', profit: 0.2, audit_details: { all_ticks: [{ epoch: 1, tick: 1.1, tick_display_value: '1.10' }, { epoch: 2, tick: 1.2, tick_display_value: '1.25' }, { epoch: 3, tick: 1.3, tick_display_value: '1.37' }] } };
  act(() => { fake.on.forEach(cb => cb({ proposal_open_contract: poc, subscription: { id: 's' } })); });
  expect(fake.persist).toHaveBeenCalledTimes(1);
  expect(fake.persist).toHaveBeenCalledWith(poc, expect.objectContaining({ name: 'Conta', activeToken: 'r' }));
});
