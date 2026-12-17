import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createPayoutPoller } from '../app/services/patternLab/payoutPoller';

const SYMS = ['R_100', 'R_75', 'R_50', 'R_25', 'R_10', 'RDBEAR', 'RDBULL'];
const KEYS = ['over:1', 'under:7'];
const ok = async (_req?: unknown) => ({ proposal: { ask_price: 1, payout: 1.2 } });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('payoutPoller', () => {
  it('7×2 pares: 14 envios em 14×300 ms, um por vez, sem subscribe', async () => {
    const send = vi.fn(ok);
    const onPayout = vi.fn();
    const p = createPayoutPoller({ send, onPayout });
    p.setTargets(SYMS, KEYS);
    p.start();
    await vi.advanceTimersByTimeAsync(300 * 14);
    expect(send).toHaveBeenCalledTimes(14);
    const reqs = send.mock.calls.map(c => c[0] as any);
    expect(new Set(reqs.map(r => `${r.underlying_symbol}|${r.contract_type}|${r.barrier}`)).size).toBe(14);
    for (const r of reqs) {
      expect(r).toMatchObject({ proposal: 1, amount: 1, basis: 'stake', duration: 1, duration_unit: 't', currency: 'USD' });
      expect('subscribe' in r).toBe(false);
    }
    expect(reqs[0]).toMatchObject({ underlying_symbol: 'R_100', contract_type: 'DIGITOVER', barrier: '1' });
    expect(onPayout).toHaveBeenCalledTimes(14);
    expect(onPayout.mock.calls[0][2]).toBeCloseTo(0.2, 6);
    p.stop();
  });

  it('não reenvia antes do refresh e reenvia depois', async () => {
    const send = vi.fn(ok);
    const p = createPayoutPoller({ send, onPayout: vi.fn(), refreshMs: 10_000 });
    p.setTargets(['R_10'], ['over:1']);
    p.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(send).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('erro da API, rejeição e timeout viram payout null', async () => {
    const onPayout = vi.fn();
    const answers: Array<(r?: unknown) => Promise<any>> = [
      async () => ({ error: { code: 'X', message: 'ruim' } }),
      async () => { throw new Error('offline'); },
      () => new Promise(() => { /* nunca responde */ }),
    ];
    let i = 0;
    const p = createPayoutPoller({ send: (r: any) => answers[i++ % 3](r), onPayout, timeoutMs: 1000 });
    p.setTargets(['R_10'], ['over:1', 'over:2', 'over:3']);
    p.start();
    await vi.advanceTimersByTimeAsync(300 * 3 + 1500);
    expect(onPayout).toHaveBeenCalledTimes(3);
    expect(onPayout.mock.calls.map(c => c[2])).toEqual([null, null, null]);
    p.stop();
  });

  it('proposta sem payout maior que o preço vira null', async () => {
    const onPayout = vi.fn();
    const p = createPayoutPoller({ send: async (_req?: unknown) => ({ proposal: { ask_price: 1, payout: 1 } }), onPayout });
    p.setTargets(['R_10'], ['over:1']);
    p.start();
    await vi.advanceTimersByTimeAsync(400);
    expect(onPayout.mock.calls[0][2]).toBeNull();
    p.stop();
  });

  it('stop() para os envios e ignora respostas atrasadas', async () => {
    const send = vi.fn(ok);
    const onPayout = vi.fn();
    const p = createPayoutPoller({ send, onPayout });
    p.setTargets(SYMS, KEYS);
    p.start();
    await vi.advanceTimersByTimeAsync(300 * 2);
    p.stop();
    const n = send.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(send).toHaveBeenCalledTimes(n);
  });

  it('setTargets troca a lista: pares removidos deixam de ser pedidos', async () => {
    const send = vi.fn(ok);
    const p = createPayoutPoller({ send, onPayout: vi.fn() });
    p.setTargets(['R_10'], ['over:1']);
    p.start();
    await vi.advanceTimersByTimeAsync(400);
    p.setTargets(['R_50'], ['under:3']);
    await vi.advanceTimersByTimeAsync(400);
    const last = send.mock.calls[send.mock.calls.length - 1][0] as any;
    expect(last).toMatchObject({ underlying_symbol: 'R_50', contract_type: 'DIGITUNDER', barrier: '3' });
    p.stop();
  });

  it('start duas vezes não duplica o timer; sem alvos não envia', async () => {
    const send = vi.fn(ok);
    const p = createPayoutPoller({ send, onPayout: vi.fn() });
    p.start(); p.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).not.toHaveBeenCalled();
    p.setTargets(['R_10'], ['over:1']);
    await vi.advanceTimersByTimeAsync(400);
    expect(send).toHaveBeenCalledTimes(1);
    p.stop();
  });
});

describe('payoutPoller — contrato desativado com pedido em trânsito', () => {
  it('a resposta antiga não sobrescreve a nova nem ressuscita o payout de contrato desativado', async () => {
    const waiting: Array<(v: unknown) => void> = [];
    const onPayout = vi.fn();
    const p = createPayoutPoller({ send: () => new Promise(r => { waiting.push(r); }), onPayout });
    const answer = (payout: number) => ({ proposal: { ask_price: 1, payout } });
    p.setTargets(['R_10'], ['over:1']);
    p.start();
    await vi.advanceTimersByTimeAsync(300);
    p.setTargets(['R_10'], []);
    p.setTargets(['R_10'], ['over:1']);
    await vi.advanceTimersByTimeAsync(300);
    expect(waiting).toHaveLength(2);
    waiting[1](answer(1.2));
    await vi.advanceTimersByTimeAsync(0);
    waiting[0](answer(1.25));
    await vi.advanceTimersByTimeAsync(0);
    expect(onPayout.mock.calls.map(c => +c[2].toFixed(2))).toEqual([0.2]);
    p.stop();
  });
});

describe('payoutPoller — contrato que continua desativado', () => {
  it('a resposta que chega depois não devolve o payout dele', async () => {
    let answer: (v: unknown) => void = () => {};
    const onPayout = vi.fn();
    const p = createPayoutPoller({ send: () => new Promise(r => { answer = r; }), onPayout });
    p.setTargets(['R_10'], ['over:1']);
    p.start();
    await vi.advanceTimersByTimeAsync(300);
    p.setTargets(['R_10'], []);
    answer({ proposal: { ask_price: 1, payout: 1.2 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(onPayout).not.toHaveBeenCalled();
    p.stop();
  });
});
