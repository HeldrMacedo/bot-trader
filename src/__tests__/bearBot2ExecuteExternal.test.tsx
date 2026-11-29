// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { createEngine } from '../app/services/BearBot2Engine';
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


beforeEach(() => { registeredListeners = {}; mockSend.mockClear(); mockSend.mockResolvedValue({}); });

describe('useBearBot.executeExternal (#30/#31)', () => {
  it('compra o contrato pedido sem mexer em activeSym/mode/digit da tela', async () => {
    mockSend.mockImplementation(async (req: any) => (req.buy ? { buy: { contract_id: 777 } } : {}));
    const { result } = renderHook(() => useBearBot());
    act(() => { result.current.updateConfig({ paperMode: false, activeSym: 'R_100', mode: 'under', digit: 7, stake: 1 }); });
    await act(async () => { await result.current.executeExternal({ sym: 'R_50', kind: 'over', barrier: 3 }); });
    const buy = mockSend.mock.calls.map(c => c[0]).find((r: any) => r.buy);
    expect(buy).toMatchObject({ buy: 1, parameters: { contract_type: 'DIGITOVER', underlying_symbol: 'R_50', barrier: '3' } });
    expect(result.current.config).toMatchObject({ activeSym: 'R_100', mode: 'under', digit: 7 });
    expect(result.current.state.tradeLock).toBe(true);
  });

  it('o executeTrade normal segue usando a config da tela', async () => {
    mockSend.mockImplementation(async (req: any) => (req.buy ? { buy: { contract_id: 778 } } : {}));
    const { result } = renderHook(() => useBearBot());
    act(() => { result.current.updateConfig({ paperMode: false, activeSym: 'R_100', mode: 'under', digit: 7, stake: 1 }); });
    await act(async () => { await result.current.executeTrade('under'); });
    const buy = mockSend.mock.calls.map(c => c[0]).find((r: any) => r.buy);
    expect(buy.parameters).toMatchObject({ contract_type: 'DIGITUNDER', underlying_symbol: 'R_100', barrier: '7' });
  });
});
