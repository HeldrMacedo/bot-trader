// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const store: Record<string, string> = {};
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => { store[k] = String(v); },
    removeItem: (k: string) => { delete store[k]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
  },
});

const mockSend = vi.fn();
const listeners: Record<string, Function[]> = {};
const mockOn = vi.fn((event: string, cb: Function) => {
  (listeners[event] ??= []).push(cb);
  return `${event}#${listeners[event].length}`;
});
const mockRemoveById = vi.fn((id: string) => {
  const [ev, n] = id.split('#');
  if (listeners[ev]) listeners[ev][Number(n) - 1] = () => {};
});

vi.mock('../app/services/DerivService', () => ({
  DerivService: {
    getInstance: () => ({
      send: mockSend,
      subscribe: vi.fn().mockResolvedValue({}),
      observerInstance: { on: mockOn, removeById: mockRemoveById },
    }),
  },
}));

import { useBearPatternLab } from '../app/hooks/useBearPatternLab';
import { LAB_CONFIG_KEY } from '../app/services/patternLab/persistence';
import { MARKETS } from '../app/services/bearbot2.types';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';

const historyReply = async (req: any) => {
  if (req.ticks_history) {
    const times = Array.from({ length: 50 }, (_, i) => 1000 - 49 + i);
    return { history: { times, prices: times.map(t => t + 0.12) } };
  }
  if (req.proposal) return { proposal: { ask_price: 1, payout: 1.2 } };
  return {};
};

beforeEach(() => {
  localStorage.clear();
  for (const k of Object.keys(listeners)) delete listeners[k];
  mockSend.mockReset();
  mockSend.mockImplementation(historyReply);
  mockOn.mockClear();
  mockRemoveById.mockClear();
});
afterEach(() => { localStorage.clear(); });

describe('useBearPatternLab', () => {
  it('com labOn desligado não abre nada: nenhuma requisição, nenhuma escuta de ticks', async () => {
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: true }));
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    expect(result.current.config.labOn).toBe(false);
    expect(result.current.view).toBeNull();
    expect(result.current.status.phase).toBe('idle');
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockOn).not.toHaveBeenCalled();
  });

  it('com labOn salvo: pede ticks_history de cada volatilidade e passa a ter view', async () => {
    localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: false }));
    await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
    const hist = mockSend.mock.calls.map(c => c[0]).filter((r: any) => r.ticks_history);
    expect(hist).toHaveLength(MARKETS.length);
    expect(hist.map((r: any) => r.ticks_history).sort()).toEqual(MARKETS.map(m => m.sym).sort());
    expect(hist[0]).toMatchObject({ style: 'ticks', end: 'latest' });
    await waitFor(() => expect(result.current.view).not.toBeNull());
    expect(result.current.view!.syms['R_100'].historyCount).toBe(50);
    // sem conta: nenhum proposal
    expect(mockSend.mock.calls.some(c => (c[0] as any).proposal)).toBe(false);
  });

  it('a view aparece durante a carga (cards em "Coletando"), sem esperar as 7 volatilidades', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(r => { release = r; });
    mockSend.mockImplementation(async (req: any) => {
      if (req.ticks_history && req.ticks_history !== 'R_100') await gate; // só R_100 responde de imediato
      return historyReply(req);
    });
    localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: false }));
    await waitFor(() => expect(result.current.view).not.toBeNull(), { timeout: 3000 });
    expect(result.current.status.phase).toBe('loading');
    await waitFor(() => expect(result.current.view!.syms['R_100'].historyCount).toBe(50), { timeout: 3000 });
    expect(result.current.view!.syms['R_100'].collecting).toEqual({ have: 50, need: 301 });
    release();
    await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
  });

  it('ligar pelo updateConfig persiste e inicia; desligar para e esquece o engine', async () => {
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: false }));
    await act(async () => { await new Promise(r => setTimeout(r, 10)); });
    act(() => { result.current.updateConfig({ labOn: true }); });
    expect(JSON.parse(localStorage.getItem(LAB_CONFIG_KEY)!).labOn).toBe(true);
    await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
    act(() => { result.current.updateConfig({ labOn: false }); });
    await waitFor(() => expect(result.current.status.phase).toBe('idle'));
    expect(result.current.view).toBeNull();
    expect(JSON.parse(localStorage.getItem(LAB_CONFIG_KEY)!).labOn).toBe(false);
  });

  it('ticks ao vivo (deriv.tick) chegam ao engine', async () => {
    localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: false }));
    await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
    await act(async () => {
      listeners['deriv.tick']?.forEach(cb => cb({ tick: { symbol: 'R_100', quote: 123.45, epoch: 1001 } }));
      await new Promise(r => setTimeout(r, 400));
    });
    expect(result.current.view!.syms['R_100'].lastEpoch).toBe(1001);
    expect(result.current.view!.syms['R_100'].historyCount).toBe(51);
  });

  it('tick malformado é ignorado sem erro', async () => {
    localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: false }));
    await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
    expect(() => listeners['deriv.tick']?.forEach(cb => {
      cb({}); cb({ tick: null }); cb({ tick: { symbol: 'R_100' } }); cb({ tick: { symbol: 'R_100', quote: 'x', epoch: 1 } });
    })).not.toThrow();
  });

  it('com conta conectada coleta payout pelo canal de trading', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
      const { result } = renderHook(() => useBearPatternLab({ hasAccount: true }));
      await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
      await act(async () => { await vi.advanceTimersByTimeAsync(300 * 14 + 100); });
      const proposals = mockSend.mock.calls.map(c => c[0] as any).filter(r => r.proposal);
      expect(proposals.length).toBeGreaterThanOrEqual(14);
      expect('subscribe' in proposals[0]).toBe(false);
      expect(result.current.status.pollerOn).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('desmontar para a escuta de ticks', async () => {
    localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
    const { result, unmount } = renderHook(() => useBearPatternLab({ hasAccount: false }));
    await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
    unmount();
    expect(mockRemoveById).toHaveBeenCalled();
  });

  it('config corrompida no storage sobe com os padrões', async () => {
    localStorage.setItem(LAB_CONFIG_KEY, '{quebrado');
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: true }));
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    expect(result.current.config.labOn).toBe(false);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('getDigitView: null no modo W/L e sem laboratório; no modo dígitos lê o histórico do sym', async () => {
    const off = renderHook(() => useBearPatternLab({ hasAccount: false }));
    expect(off.result.current.getDigitView('R_100')).toBeNull();
    off.unmount();

    localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: false }));
    await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
    expect(result.current.getDigitView('R_100')).toBeNull(); // modo W/L: não calcula
    act(() => { result.current.updateConfig({ analysisMode: 'digits', digitPayout: 0.23 }); });
    const v = result.current.getDigitView('R_100');
    expect(v).toMatchObject({ sym: 'R_100', ticks: 50, payoutSource: 'fixo' });
    expect(result.current.getDigitView('R_100', true)?.ticks).toBe(50);
  });

  it('getRngHealth devolve a leitura do histórico do sym', async () => {
    localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: false }));
    await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
    expect(result.current.getRngHealth('R_100')?.n).toBe(50);
    expect(result.current.getRngHealth('R_100')?.ready).toBe(false);
  });

  it('ações do papel: antes de ligar recusam sem lançar; ligado, travam e zeram', async () => {
    const { result } = renderHook(() => useBearPatternLab({ hasAccount: true }));
    expect(result.current.actions.selectManual({ sym: 'R_100', key: 'over:1', pattern: 'WWWL' })).toMatchObject({ ok: false });
    expect(result.current.actions.clearManual()).toMatchObject({ ok: false });
    expect(result.current.actions.exportCsv()).toBe('');
    expect(() => result.current.actions.resetPaper()).not.toThrow();

    localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
    const on = renderHook(() => useBearPatternLab({ hasAccount: true }));
    await waitFor(() => expect(on.result.current.status.phase).toBe('ready'), { timeout: 3000 });
    expect(on.result.current.actions.selectManual({ sym: 'R_100', key: 'over:1', pattern: 'WWWL' }).ok).toBe(true);
    await waitFor(() => expect(on.result.current.view!.paper.selection).toMatchObject({ sym: 'R_100', pattern: 'WWWL' }));
    expect(on.result.current.actions.exportCsv().split('\n')[0]).toContain('volatilidade');
    act(() => { on.result.current.actions.resetPaper(); });
    await waitFor(() => expect(on.result.current.view!.paper.balance).toBe(100));
  });

  it('grava o estado ao esconder/fechar a aba (pagehide e visibilitychange)', async () => {
    localStorage.setItem(LAB_CONFIG_KEY, JSON.stringify({ labOn: true }));
    const spy = vi.spyOn(PatternLabEngine.prototype, 'flush');
    const { result, unmount } = renderHook(() => useBearPatternLab({ hasAccount: false }));
    await waitFor(() => expect(result.current.status.phase).toBe('ready'), { timeout: 3000 });
    spy.mockClear();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(spy).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(spy).toHaveBeenCalledTimes(2);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    unmount();
    spy.mockClear();
    window.dispatchEvent(new Event('pagehide'));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
