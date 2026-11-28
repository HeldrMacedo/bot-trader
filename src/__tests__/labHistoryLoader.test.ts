import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { planHistoryRequests, mergeHistory, loadHistory, HISTORY_PAGE } from '../app/services/patternLab/historyLoader';
import { memoryTickStore } from '../app/services/patternLab/tickStore';

/** Fonte falsa: um tick por epoch de 1..lastEpoch; preço = epoch, dígito = epoch % 10. */
function fakeSource(lastEpoch: number) {
  return vi.fn(async (req: { sym: string; end: number | 'latest'; count: number }) => {
    const end = req.end === 'latest' ? lastEpoch : Math.min(req.end, lastEpoch);
    const start = Math.max(1, end - req.count + 1);
    const times: number[] = [], prices: number[] = [];
    for (let e = start; e <= end; e++) { times.push(e); prices.push(e); }
    return { times, prices };
  });
}
const toDigit = (price: number) => price % 10;

describe('planHistoryRequests', () => {
  it('sem histórico: páginas para trás até historyMax', () => {
    expect(planHistoryRequests(null, 100, 20000)).toEqual({
      replace: true,
      requests: [
        { end: 'latest', count: 5000 },
        { end: 'before-oldest', count: 5000 },
        { end: 'before-oldest', count: 5000 },
        { end: 'before-oldest', count: 5000 },
      ],
    });
    expect(planHistoryRequests(null, 100, 12000).requests.map(r => r.count)).toEqual([5000, 5000, 2000]);
    expect(planHistoryRequests(null, 100, 500).requests).toEqual([{ end: 'latest', count: 500 }]);
  });
  it('com histórico: uma requisição só para a lacuna', () => {
    expect(planHistoryRequests(1000, 1030, 5000)).toEqual({ replace: false, requests: [{ end: 'latest', count: 35 }] });
  });
  it('lacuna maior que uma página recarrega tudo (evita buraco no histórico)', () => {
    const plan = planHistoryRequests(1000, 1000 + HISTORY_PAGE + 100, 5000);
    expect(plan.replace).toBe(true);
    expect(plan.requests[0]).toEqual({ end: 'latest', count: 5000 });
  });
  it('lastEpoch igual ou depois de agora ainda pede o mínimo', () => {
    expect(planHistoryRequests(1000, 1000, 5000).requests[0].count).toBe(5);
    expect(planHistoryRequests(1000, 900, 5000).requests[0].count).toBe(1);
  });
});

describe('mergeHistory', () => {
  const t = (epoch: number, digit = 0) => ({ sym: 'R_10', epoch, digit });
  it('dedupe por epoch, ordena e mantém os mais novos', () => {
    const m = mergeHistory([t(1), t(2), t(3)], [t(3), t(4), t(0)], 4);
    expect(m.map(x => x.epoch)).toEqual([1, 2, 3, 4]);
  });
  it('mantém o existente quando o epoch repete', () => {
    expect(mergeHistory([t(1, 5)], [t(1, 9)], 10)[0].digit).toBe(5);
  });
});

describe('loadHistory', () => {
  it('20000 ticks em 4 páginas, contíguos e sem duplicar', async () => {
    const store = memoryTickStore();
    const fetch = fakeSource(30000);
    const r = await loadHistory('R_10', { fetch, store, toDigit, nowEpoch: () => 30000 }, { historyMax: 20000 });
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(r).toHaveLength(20000);
    expect(r[0].epoch).toBe(10001);
    expect(r[r.length - 1].epoch).toBe(30000);
    for (let i = 1; i < r.length; i++) expect(r[i].epoch).toBe(r[i - 1].epoch + 1);
    expect(r[0].digit).toBe(1);
  });

  it('historyMax abaixo do buffer da janela ainda guarda 508 ticks (janela 500 + padrão 8)', async () => {
    const store = memoryTickStore();
    const r = await loadHistory('R_10', { fetch: fakeSource(3000), store, toDigit, nowEpoch: () => 3000 }, { historyMax: 500 });
    expect(r).toHaveLength(508);
    expect(await store.last('R_10', 10000)).toHaveLength(508);
  });

  it('reconexão: busca só a lacuna e não duplica', async () => {
    const store = memoryTickStore();
    await loadHistory('R_10', { fetch: fakeSource(1000), store, toDigit, nowEpoch: () => 1000 }, { historyMax: 5000 });
    const fetch2 = fakeSource(1030);
    const r = await loadHistory('R_10', { fetch: fetch2, store, toDigit, nowEpoch: () => 1030 }, { historyMax: 5000 });
    expect(fetch2).toHaveBeenCalledTimes(1);
    expect(fetch2.mock.calls[0][0]).toMatchObject({ end: 'latest', count: 35 });
    expect(r).toHaveLength(1030);
    expect(new Set(r.map(x => x.epoch)).size).toBe(r.length);
    expect(r[r.length - 1].epoch).toBe(1030);
  });

  it('a paginação para quando a página volta menor que o pedido', async () => {
    const store = memoryTickStore();
    const fetch = fakeSource(3000); // só 3000 ticks existem
    const r = await loadHistory('R_10', { fetch, store, toDigit, nowEpoch: () => 3000 }, { historyMax: 20000 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(r).toHaveLength(3000);
  });

  it('descarta ticks cujo dígito não pôde ser calculado', async () => {
    const store = memoryTickStore();
    const r = await loadHistory('R_10', {
      fetch: fakeSource(10), store, toDigit: (p) => (p === 5 ? null : p % 10), nowEpoch: () => 10,
    }, { historyMax: 500 });
    expect(r.map(x => x.epoch)).not.toContain(5);
    expect(r).toHaveLength(9);
  });

  it('erro de rede não derruba: devolve o que já está no store', async () => {
    const store = memoryTickStore();
    await store.append([{ sym: 'R_10', epoch: 1, digit: 1 }]);
    const fetch = vi.fn(async () => { throw new Error('offline'); });
    const r = await loadHistory('R_10', { fetch, store, toDigit, nowEpoch: () => 5 }, { historyMax: 500 });
    expect(r).toHaveLength(1);
  });

  it('respeita historyMax menor que o armazenado', async () => {
    const store = memoryTickStore();
    await loadHistory('R_10', { fetch: fakeSource(2000), store, toDigit, nowEpoch: () => 2000 }, { historyMax: 2000 });
    const r = await loadHistory('R_10', { fetch: fakeSource(2000), store, toDigit, nowEpoch: () => 2000 }, { historyMax: 1000 });
    expect(r).toHaveLength(1000);
    expect(await store.last('R_10', 5000)).toHaveLength(1000); // aparado no store
  });
});
