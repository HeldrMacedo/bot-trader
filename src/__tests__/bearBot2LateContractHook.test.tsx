// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useBearBot } from '../app/hooks/useBearBot2';

// Mock de AudioContext
class MockAudioContext {
  createOscillator() {
    return {
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      type: 'sine',
      frequency: { value: 440 }
    };
  }
  createGain() {
    return {
      connect: vi.fn(),
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn()
      }
    };
  }
  destination = {};
  currentTime = 0;
  state = 'running';
  resume = vi.fn();
}
(window as any).AudioContext = MockAudioContext;

// Mock do DerivService
let registeredListeners: Record<string, Function[]> = {};
const mockSend = vi.fn().mockResolvedValue({});
const mockSubscribe = vi.fn().mockResolvedValue({ subscription: { id: 'test_sub' } });
const mockSwitchAccount = vi.fn().mockResolvedValue({});
const mockGetStorageDerivAccount = vi.fn().mockReturnValue([
  {
    activeToken: 'vrtc_token',
    tokens: [
      { token: 'vrtc_token', is_virtual: true, balance: 10000 },
      { token: 'real_token', is_virtual: false, balance: 0 }
    ]
  }
]);

const mockOn = vi.fn().mockImplementation((event: string, callback: Function) => {
  if (!registeredListeners[event]) registeredListeners[event] = [];
  registeredListeners[event].push(callback);
  return `${event}_${registeredListeners[event].length}`;
});

const mockRemoveById = vi.fn();

vi.mock('../app/services/DerivService', () => {
  return {
    DerivService: {
      getInstance: () => ({
        send: mockSend,
        subscribe: mockSubscribe,
        switchAccount: mockSwitchAccount,
        getStorageDerivAccount: mockGetStorageDerivAccount,
        isMarketConnected: true,
        observerInstance: {
          on: mockOn,
          removeById: mockRemoveById,
        },
      }),
    },
  };
});


beforeEach(() => { registeredListeners = {}; mockSend.mockClear(); mockSend.mockResolvedValue({}); persistMock.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

const persistMock = vi.fn();
vi.mock('../app/services/botOperationPersistence', () => ({ persistBotOperation: (...a: unknown[]) => persistMock(...a) }));

describe('useBearBot.executeTrade devolve o contrato (#38)', () => {
  it('devolve o contract_id comprado e o TradeLog da liquidação o carrega', async () => {
    mockSend.mockImplementation(async (req: any) => (req.buy ? { buy: { contract_id: 779 } } : {}));
    const { result } = renderHook(() => useBearBot());
    act(() => { result.current.updateConfig({ paperMode: false, activeSym: 'R_100', mode: 'under', digit: 7, stake: 1 }); });
    let id: unknown;
    await act(async () => { id = await result.current.executeTrade('under'); });
    expect(id).toBe(779);
    act(() => (registeredListeners['deriv.proposal_open_contract'] ?? []).forEach(cb => cb({
      proposal_open_contract: { contract_id: 779, status: 'won', is_sold: 1, profit: '0.20', exit_spot: '100.07' },
    })));
    expect(result.current.state.trades[0]).toMatchObject({ mercado: 'R_100', contractId: 779 });
  });

  it('compra sem contract_id devolve null', async () => {
    mockSend.mockImplementation(async () => ({}));
    const { result } = renderHook(() => useBearBot());
    act(() => { result.current.updateConfig({ paperMode: false, activeSym: 'R_100', stake: 1 }); });
    let id: unknown = 'x';
    await act(async () => { id = await result.current.executeTrade('under'); });
    expect(id).toBeNull();
  });
});

describe('contrato que liquida depois do timeout de 30 s (#33)', () => {
  const poc = (over: Record<string, unknown> = {}) => ({
    contract_id: 901, status: 'won', is_sold: 1, profit: '0.20', buy_price: '1.00', exit_spot: '100.07', ...over,
  });
  const emit = (c: unknown) => (registeredListeners['deriv.proposal_open_contract'] ?? []).forEach(cb => cb({ proposal_open_contract: c }));

  async function openThenTimeout() {
    vi.useFakeTimers();
    mockSend.mockImplementation(async (req: any) => (req.buy ? { buy: { contract_id: 901 } } : {}));
    const hook = renderHook(() => useBearBot());
    act(() => { hook.result.current.updateConfig({ paperMode: false, activeSym: 'R_100', mode: 'under', digit: 7, stake: 1 }); });
    await act(async () => { await hook.result.current.executeTrade('under'); });
    expect(hook.result.current.state.tradeLock).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
    expect(hook.result.current.state.tradeLock).toBe(false);
    expect(hook.result.current.state.trades).toHaveLength(0);
    return hook;
  }

  it('o resultado tardio entra no PnL, no log, no gale e no banco (persistBotOperation)', async () => {
    const { result } = await openThenTimeout();
    expect(result.current.hasLateContract()).toBe(true);
    act(() => emit(poc()));
    const st = result.current.state;
    expect(st.trades[0]).toMatchObject({ mercado: 'R_100', alvo: 7, resultado: 'WIN', stake: '1.00', lucro: '0.20' });
    expect(st.pnl).toBeCloseTo(0.2, 6);
    expect(persistMock).toHaveBeenCalledTimes(1);
    expect(result.current.hasLateContract()).toBe(false);
    expect(st.trades[0].contractId).toBe(901);
  });

  it('com a trava do laboratório, abortar e ligar o Paper não largam o contrato aberto (I2)', async () => {
    mockSend.mockImplementation(async (req: any) => (req.buy ? { buy: { contract_id: 920 } } : {}));
    const { result } = renderHook(() => useBearBot());
    act(() => { result.current.updateConfig({ paperMode: false, activeSym: 'R_100', mode: 'under', digit: 7, stake: 1 }); });
    await act(async () => { await result.current.executeTrade('under'); });
    act(() => { result.current.setExternalHold('Ciclo REAL do laboratório em andamento.'); });
    let aborted: boolean | undefined;
    act(() => { aborted = result.current.abortOp(); });
    expect(aborted).toBe(false);
    act(() => { result.current.updateConfig({ paperMode: true }); });
    expect(result.current.config.paperMode).toBe(false);
    expect(result.current.state.tradeLock).toBe(true);
    act(() => emit(poc({ contract_id: 920 })));
    expect(result.current.state.trades[0]).toMatchObject({ mercado: 'R_100', alvo: 7, resultado: 'WIN', paper: false });
    expect(result.current.state.trades[0].late).toBeFalsy();
  });

  it('derrota tardia sobe o gale do clássico', async () => {
    const { result } = await openThenTimeout();
    act(() => emit(poc({ status: 'lost', profit: '-1.00' })));
    expect(result.current.state.galeLevel).toBe(1);
  });

  it('o mesmo POC não conta duas vezes', async () => {
    const { result } = await openThenTimeout();
    act(() => { emit(poc()); emit(poc()); });
    expect(result.current.state.trades).toHaveLength(1);
    expect(persistMock).toHaveBeenCalledTimes(1);
  });

  it('POC ainda aberto (não terminal) é ignorado e o contrato segue esperado', async () => {
    const { result } = await openThenTimeout();
    act(() => emit(poc({ status: 'open', is_sold: 0 })));
    expect(result.current.state.trades).toHaveLength(0);
    expect(result.current.hasLateContract()).toBe(true);
  });

  it('contrato tardio some da espera depois de 10 min', async () => {
    const { result } = await openThenTimeout();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000 + 1000); });
    expect(result.current.hasLateContract()).toBe(false);
    act(() => emit(poc()));
    expect(result.current.state.trades).toHaveLength(0);
  });

  it('TradeLog tardio sai marcado (late) e como real mesmo se o Paper foi ligado na espera', async () => {
    const { result } = await openThenTimeout();
    act(() => { result.current.updateConfig({ paperMode: true }); });
    act(() => emit(poc()));
    expect(result.current.state.trades[0]).toMatchObject({ late: true, paper: false });
  });

  it('o prazo de 10 min vale no próprio POC (sem ninguém chamar hasLateContract)', async () => {
    await openThenTimeout();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000 + 1000); });
    persistMock.mockClear();
    act(() => emit(poc()));
    expect(persistMock).not.toHaveBeenCalled();
  });

  it('combo tardio: as duas pernas viram UM trade com o líquido e um só passo de gale', async () => {
    vi.useFakeTimers();
    let id = 950;
    mockSend.mockImplementation(async (req: any) => (req.buy ? { buy: { contract_id: id++ } } : {}));
    const { result } = renderHook(() => useBearBot());
    act(() => { result.current.updateConfig({ paperMode: false, mode: 'combo', stake: 1, comboOver: 5, comboUnder: 4 }); });
    await act(async () => { await result.current.executeTrade('combo'); });
    expect(result.current.state.tradeLock).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
    expect(result.current.state.tradeLock).toBe(false);
    act(() => emit(poc({ contract_id: 950, status: 'won', profit: '0.90', buy_price: '1.00' })));
    expect(result.current.state.trades).toHaveLength(0);         // espera a outra perna
    act(() => emit(poc({ contract_id: 951, status: 'lost', profit: '-1.00', buy_price: '1.00' })));
    const st = result.current.state;
    expect(st.trades).toHaveLength(1);
    expect(st.trades[0]).toMatchObject({ modo: 'COMBO', resultado: 'LOSS', lucro: '-0.10', stake: '2.00', late: true });
    expect(st.galeLevel).toBe(1);
    expect(persistMock).toHaveBeenCalledTimes(2);                 // cada contrato vai ao banco uma vez
  });

  describe('combo com uma perna liquidada antes do timeout (R07)', () => {
    async function comboThenFirst(first: Record<string, unknown>, stakeDepois?: number) {
      vi.useFakeTimers();
      let id = 960;
      mockSend.mockImplementation(async (req: any) => (req.buy ? { buy: { contract_id: id++ } } : {}));
      const hook = renderHook(() => useBearBot());
      act(() => { hook.result.current.updateConfig({ paperMode: false, mode: 'combo', stake: 1, comboOver: 5, comboUnder: 4 }); });
      await act(async () => { await hook.result.current.executeTrade('combo'); });
      act(() => emit(poc(first)));
      if (stakeDepois) act(() => { hook.result.current.updateConfig({ stake: stakeDepois }); });
      expect(hook.result.current.state.trades).toHaveLength(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
      expect(hook.result.current.state.tradeLock).toBe(false);
      return hook.result;
    }
    const WIN = { status: 'won', profit: '0.90', buy_price: '1.00', exit_spot: '100.07' };
    const LOST = { status: 'lost', profit: '-1.00', buy_price: '1.00', exit_spot: '100.03' };

    it.each([
      ['ganho antes, perda depois', { contract_id: 960, ...WIN }, { contract_id: 961, ...LOST }],
      ['perda antes, ganho depois', { contract_id: 961, ...LOST }, { contract_id: 960, ...WIN }],
    ])('%s: um trade com o líquido, um passo de gale, cada contrato gravado uma vez', async (_n, first, second) => {
      const result = await comboThenFirst(first);
      act(() => { emit(poc(first)); emit(poc(second)); emit(poc(second)); emit(poc(first)); });
      const st = result.current.state;
      expect(st.trades).toHaveLength(1);
      expect(st.trades[0]).toMatchObject({ modo: 'COMBO', resultado: 'LOSS', lucro: '-0.10', stake: '2.00', late: true });
      expect(st.pnl).toBeCloseTo(-0.1, 6);
      expect(st.galeLevel).toBe(1);
      expect(persistMock.mock.calls.map(([c]) => c.contract_id)).toEqual([first.contract_id, second.contract_id]);
    });

    it('stake editado com a ordem aberta não muda o stake do trade, nem sem buy_price na perna tardia', async () => {
      const result = await comboThenFirst({ contract_id: 960, ...WIN }, 5);
      act(() => emit(poc({ contract_id: 961, ...LOST, buy_price: undefined })));
      expect(result.current.state.trades[0]).toMatchObject({ lucro: '-0.10', stake: '2.00' });
    });

    it('só uma perna abriu: segue como operação simples', async () => {
      vi.useFakeTimers();
      let n = 0;
      mockSend.mockImplementation(async (req: any) => { if (!req.buy) return {}; if (n++) throw new Error('recusada'); return { buy: { contract_id: 970 } }; });
      const { result } = renderHook(() => useBearBot());
      act(() => { result.current.updateConfig({ paperMode: false, mode: 'combo', stake: 1, comboOver: 5, comboUnder: 4 }); });
      await act(async () => { await result.current.executeTrade('combo'); });
      await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
      act(() => emit(poc({ contract_id: 970, ...LOST })));
      expect(result.current.state.trades).toHaveLength(1);
      expect(result.current.state.trades[0]).toMatchObject({ modo: 'OVER', contractId: 970, lucro: '-1.00', stake: '1.00', late: true });
      expect(result.current.state.galeLevel).toBe(1);
      expect(persistMock.mock.calls.map(([c]) => c.contract_id)).toEqual([970]);
    });
  });

  it('erro de compra (sem contrato aberto) não deixa contrato tardio', async () => {
    mockSend.mockImplementation(async (req: any) => { if (req.buy) throw new Error('boom'); return {}; });
    const { result } = renderHook(() => useBearBot());
    act(() => { result.current.updateConfig({ paperMode: false, stake: 1 }); });
    await act(async () => { await result.current.executeTrade('under'); });
    expect(result.current.hasLateContract()).toBe(false);
  });
});
