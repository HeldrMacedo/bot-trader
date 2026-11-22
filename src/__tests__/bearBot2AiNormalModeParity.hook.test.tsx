// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useBearBot } from '../app/hooks/useBearBot2';
import { useBearBotAi } from '../app/hooks/useBearBotAi';
import { BearBot2AiConfigSchema } from '../app/services/ai/shared/aiConfig.schema';
import type { BotConfig } from '../app/services/bearbot2.types';

/**
 * Invariante 2 (ARQUITETURA_IA.md seção 1), versão com o hook montado (Task 1.13):
 * a mesma sequência de ticks, com e sem useBearBotAi em mode 'normal', gera os
 * mesmos trades, e nenhum fetch acontece.
 */

vi.mock('../app/services/botOperationPersistence', () => ({ persistBotOperation: vi.fn() }));

(window as any).AudioContext = class {
  createOscillator() { return { connect: vi.fn(), start: vi.fn(), stop: vi.fn(), frequency: { value: 0 } }; }
  createGain() { return { connect: vi.fn(), gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } }; }
  destination = {};
  currentTime = 0;
  state = 'running';
  resume = vi.fn();
};

let listeners: Record<string, Function[]> = {};
vi.mock('../app/services/DerivService', () => ({
  DerivService: {
    getInstance: () => ({
      send: vi.fn().mockResolvedValue({}),
      subscribe: vi.fn().mockResolvedValue({}),
      switchAccount: vi.fn().mockResolvedValue({}),
      getStorageDerivAccount: () => [],
      isMarketConnected: true,
      observerInstance: {
        on: (event: string, cb: Function) => {
          (listeners[event] ||= []).push(cb);
          return `${event}_${listeners[event].length}`;
        },
        removeById: vi.fn(),
      },
    }),
  },
}));

const T0 = new Date('2026-11-22T12:00:00.000Z').getTime();

function digits(n: number, seed: number): number[] {
  let x = seed >>> 0;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out.push((x >>> 16) % 10);
  }
  return out;
}

const normalConfig = BearBot2AiConfigSchema.parse({ mode: 'normal' });

function useOnlyBot() {
  return useBearBot();
}

function useBotWithAi() {
  const bot = useBearBot();
  useBearBotAi({ bridge: bot.aiBridge, config: normalConfig, running: bot.config.autoOn, isPaper: bot.config.paperMode, sessionBase: 100 });
  return bot;
}

async function run(useHook: () => ReturnType<typeof useBearBot>, config: Partial<BotConfig>, seq: number[]) {
  listeners = {};
  vi.setSystemTime(T0);
  const { result, unmount } = renderHook(useHook);
  act(() => {
    result.current.updateConfig({
      exec: 'auto', paperMode: true, tradeCooldownMs: 0, stopLoss: 1000, stopWin: 1000, maxTradesHour: 100000, ...config,
    } as Partial<BotConfig>);
  });
  act(() => { result.current.startBot(); });
  for (const d of seq) {
    act(() => {
      (listeners['deriv.tick'] || []).forEach((fn) => fn({ tick: { symbol: 'R_100', quote: 100 + d / 100 } }));
    });
    await act(async () => { vi.advanceTimersByTime(1000); });
  }
  const out = { trades: result.current.state.trades, pnl: result.current.state.pnl };
  unmount();
  return out;
}

const SCENARIOS: Array<{ name: string; config: Partial<BotConfig> }> = [
  { name: 'over + VL consecutivo', config: { mode: 'over', digit: 2, vlOn: true, vlQty: 2 } },
  { name: 'under + VL acumulado', config: { mode: 'under', digit: 7, vlOn: true, vlMode: 'accum', vlQty: 3, vlWindow: 10 } },
  { name: 'differ dígito dinâmico', config: { mode: 'differ', differDynamicDigit: true, vlOn: true, vlQty: 1 } },
];

describe('useBearBot2 + useBearBotAi(normal) — paridade com o hook montado', () => {
  let fetchStub: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    fetchStub = vi.fn();
    vi.stubGlobal('fetch', fetchStub);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  for (const sc of SCENARIOS) {
    it(`mesmos trades com e sem useBearBotAi(normal) e zero fetch · ${sc.name}`, async () => {
      const seq = digits(300, 42);
      const plain = await run(useOnlyBot, sc.config, seq);
      const withAi = await run(useBotWithAi, sc.config, seq);

      expect(plain.trades.length).toBeGreaterThan(0);
      expect(withAi.trades).toEqual(plain.trades);
      expect(withAi.pnl).toBe(plain.pnl);
      expect(fetchStub).not.toHaveBeenCalled();
    });
  }
});
