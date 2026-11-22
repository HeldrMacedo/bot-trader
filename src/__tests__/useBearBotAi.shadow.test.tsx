// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useBearBot } from '../app/hooks/useBearBot2';
import { useBearBotAi, PAPER_LOG_MAX, HEARTBEAT_INTERVAL_MS } from '../app/hooks/useBearBotAi';
import { BearBot2AiConfigSchema, type BearBot2AiConfig } from '../app/services/ai/shared/aiConfig.schema';

/**
 * Task 1.13 — useBearBotAi em modo Shadow (ARQUITETURA_IA.md 5.1, 8.3, 8.4).
 * A IA observa em paralelo: a compra nunca espera a resposta do pre-trade.
 */

const persistMock = vi.fn();
vi.mock('../app/services/botOperationPersistence', () => ({
  persistBotOperation: (...args: unknown[]) => persistMock(...args),
}));

(window as any).AudioContext = class {
  createOscillator() { return { connect: vi.fn(), start: vi.fn(), stop: vi.fn(), frequency: { value: 0 } }; }
  createGain() { return { connect: vi.fn(), gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } }; }
  destination = {};
  currentTime = 0;
  state = 'running';
  resume = vi.fn();
};

let listeners: Record<string, Function[]> = {};
const mockSend = vi.fn();

vi.mock('../app/services/DerivService', () => ({
  DerivService: {
    getInstance: () => ({
      send: mockSend,
      subscribe: vi.fn().mockResolvedValue({}),
      switchAccount: vi.fn().mockResolvedValue({}),
      getStorageDerivAccount: () => [{
        name: 'Fulano', activeToken: 'real_token',
        tokens: [{ token: 'vrtc', is_virtual: true }, { token: 'real_token', is_virtual: false }],
      }],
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

const emit = (event: string, data: unknown) => (listeners[event] || []).forEach((fn) => fn(data));
const emitPoc = (poc: Record<string, unknown>) =>
  emit('deriv.proposal_open_contract', { msg_type: 'proposal_open_contract', proposal_open_contract: poc });
const soldPoc = (contractId: number, profit: number) => ({
  contract_id: contractId, is_sold: 1, status: profit < 0 ? 'lost' : 'won', profit,
  buy_price: '0.35', payout: '0.65', exit_spot: '1234.56',
});
const feedTicks = (n: number) => {
  for (let i = 0; i < n; i++) emit('deriv.tick', { tick: { symbol: 'R_100', quote: 100 + (i % 10) / 100 } });
};

const DECISION_ID = '11111111-1111-4111-8111-111111111111';
const preTradeOk = {
  decisionId: DECISION_ID,
  decision: { action: 'approve', approveEntry: 0.82, riskAboveMax: 0.1, recommendedMode: null, fallbackApplied: false },
  source: 'system_credits', latencyMs: 210, model: 'jev-1.14.0', fallbackApplied: false,
};

const res = (status: number, body: unknown) => Promise.resolve({ ok: status === 200, status, json: async () => body });

type Call = { path: string; body: any };
let calls: Call[];
let preTradeImpl: () => Promise<any>;
let fetchMock: ReturnType<typeof vi.fn>;

const callsTo = (path: string) => calls.filter((c) => c.path === path);

function cfg(overrides: Partial<BearBot2AiConfig> = {}): BearBot2AiConfig {
  return BearBot2AiConfigSchema.parse({ mode: 'shadow', ...overrides });
}

function useBoth({ config }: { config: BearBot2AiConfig }) {
  const bot = useBearBot();
  const ai = useBearBotAi({
    bridge: bot.aiBridge,
    config,
    running: bot.config.autoOn,
    isPaper: bot.config.paperMode,
    sessionBase: 100,
  });
  return { bot, ai };
}

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

async function mountAndStart(config: BearBot2AiConfig, botConfig: Record<string, unknown> = {}, ticksBeforeStart = 0) {
  const hook = renderHook(useBoth, { initialProps: { config } });
  act(() => { hook.result.current.bot.updateConfig({ exec: 'auto', tradeCooldownMs: 0, ...botConfig } as any); });
  // Ticks com o robô desligado: o paper precisa de dígitos para simular, sem gatilho automático.
  act(() => { feedTicks(ticksBeforeStart); });
  act(() => { hook.result.current.bot.startBot(); });
  await flush();
  return hook;
}

/** O que o motor faz no processTick quando o sinal fecha (privado; chamado direto para isolar o hook). */
const fireAutoTrade = (hook: any) => (hook.result.current.bot.aiBridge.engine as any).triggerAutoTrade();

describe('useBearBotAi — modo Shadow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    listeners = {};
    calls = [];
    let nextId = 7000;
    mockSend.mockImplementation(async (payload: any) => (payload.buy ? { buy: { contract_id: nextId++ } } : {}));
    preTradeImpl = () => res(200, preTradeOk);
    fetchMock = vi.fn((url: string, init: any) => {
      const path = String(url).split('?')[0];
      calls.push({ path, body: init?.body ? JSON.parse(init.body) : undefined });
      switch (path) {
        case '/api/ai/session/start': return res(200, { sessionId: 's-1', config: cfg() });
        case '/api/ai/session/heartbeat': return res(200, { ok: true });
        case '/api/ai/session/end': return res(200, { ok: true });
        case '/api/ai/jev/pre-trade': return preTradeImpl();
        case '/api/ai/decisions': return res(200, { stored: true });
        default: return res(404, {});
      }
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('localStorage', { getItem: () => 'jwt', setItem: () => {}, removeItem: () => {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('session/start ao ligar o robô (mode shadow, isPaper da conta)', async () => {
    const hook = await mountAndStart(cfg());
    expect(callsTo('/api/ai/session/start')).toEqual([{ path: '/api/ai/session/start', body: { mode: 'shadow', isPaper: false } }]);
    expect(hook.result.current.ai.sessionId).toBe('s-1');
    expect(hook.result.current.ai.status).toBe('open');
  });

  it('não abre sessão antes de o robô ligar', () => {
    renderHook(useBoth, { initialProps: { config: cfg() } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('onAutoTrade chama preTrade e a compra acontece no mesmo tick sem esperar a resposta', async () => {
    preTradeImpl = () => new Promise(() => { }); // resposta nunca chega
    const hook = await mountAndStart(cfg());

    act(() => { fireAutoTrade(hook); });
    // snapshot capturado e preTrade disparado de forma síncrona, dentro do onAutoTrade
    expect(callsTo('/api/ai/jev/pre-trade')).toHaveLength(1);
    expect(callsTo('/api/ai/jev/pre-trade')[0].body).toMatchObject({
      sessionId: 's-1', snapshot: expect.objectContaining({ symbol: 'R_100', kind: 'over', isPaper: false }),
    });

    await act(async () => { vi.advanceTimersByTime(0); });
    expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ buy: expect.anything() }));
  });

  it('ao liquidar (conta real), envia decisions com contractId e resultado', async () => {
    const hook = await mountAndStart(cfg());
    act(() => { fireAutoTrade(hook); });
    await act(async () => { vi.advanceTimersByTime(0); });
    await flush();

    act(() => { emitPoc(soldPoc(7000, 0.3)); });
    await flush();

    expect(callsTo('/api/ai/decisions')).toEqual([{
      path: '/api/ai/decisions',
      body: { decisionId: DECISION_ID, contractId: 7000, realOutcome: 'won', stake: 0.35, payout: 0.65 },
    }]);
    expect(hook.result.current.ai.lastDecision).toMatchObject({
      action: 'approve', approveEntry: 0.82, riskAboveMax: 0.1, latencyMs: 210, fallbackApplied: false,
    });
  });

  it('decisions espera a resposta do preTrade quando a liquidação chega antes', async () => {
    let resolvePre: (v: any) => void = () => { };
    preTradeImpl = () => new Promise((r) => { resolvePre = r; });
    const hook = await mountAndStart(cfg());
    act(() => { fireAutoTrade(hook); });
    await act(async () => { vi.advanceTimersByTime(0); });

    act(() => { emitPoc(soldPoc(7000, -0.35)); });
    await flush();
    expect(callsTo('/api/ai/decisions')).toHaveLength(0);

    await act(async () => { resolvePre({ ok: true, status: 200, json: async () => preTradeOk }); });
    await flush();
    expect(callsTo('/api/ai/decisions')[0]?.body).toMatchObject({ contractId: 7000, realOutcome: 'lost' });
  });

  it('grava audit.ai na operação real quando a decisão já chegou', async () => {
    const hook = await mountAndStart(cfg());
    act(() => { fireAutoTrade(hook); });
    await act(async () => { vi.advanceTimersByTime(0); });
    await flush();
    act(() => { emitPoc(soldPoc(7000, 0.3)); });

    expect(persistMock).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      mode: 'shadow', accessSource: 'system_credits', sessionId: 's-1', jevModel: 'jev-1.14.0',
      approveEntry: 0.82, riskAboveMax: 0.1, action: 'approve', latencyMs: 210, fallbackApplied: false,
    });
  });

  it('persistAiMetadata=false: operação gravada sem audit.ai', async () => {
    const hook = await mountAndStart(cfg({ persistAiMetadata: false }));
    act(() => { fireAutoTrade(hook); });
    await act(async () => { vi.advanceTimersByTime(0); });
    await flush();
    act(() => { emitPoc(soldPoc(7000, 0.3)); });
    expect(persistMock.mock.calls[0]).toHaveLength(2);
  });

  it('trade manual não é ligado à decisão da IA', async () => {
    const hook = await mountAndStart(cfg());
    await act(async () => { hook.result.current.bot.manualFire('over'); });
    act(() => { emitPoc(soldPoc(7000, 0.3)); });
    await flush();
    expect(callsTo('/api/ai/jev/pre-trade')).toHaveLength(0);
    expect(callsTo('/api/ai/decisions')).toHaveLength(0);
  });

  it('em paper, mantém log local e não chama decisions', async () => {
    const hook = await mountAndStart(cfg(), { paperMode: true }, 5);
    expect(callsTo('/api/ai/session/start')[0].body).toEqual({ mode: 'shadow', isPaper: true });

    act(() => { fireAutoTrade(hook); });
    expect(callsTo('/api/ai/jev/pre-trade')).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(0); });
    await act(async () => { vi.advanceTimersByTime(800); });
    await flush();

    expect(callsTo('/api/ai/decisions')).toHaveLength(0);
    expect(hook.result.current.ai.paperLog).toHaveLength(1);
    expect(hook.result.current.ai.paperLog[0]).toMatchObject({
      decisionId: DECISION_ID, kind: 'over', action: 'approve', fallbackApplied: false,
      outcome: expect.stringMatching(/^(won|lost)$/),
    });
  });

  it('log paper é limitado a PAPER_LOG_MAX entradas', async () => {
    expect(PAPER_LOG_MAX).toBeGreaterThan(0);
    const hook = await mountAndStart(cfg(), { paperMode: true, stopWin: 100000, stopLoss: 100000, maxTradesHour: 100000 }, 5);
    for (let i = 0; i < PAPER_LOG_MAX + 3; i++) {
      act(() => { fireAutoTrade(hook); });
      await act(async () => { vi.advanceTimersByTime(0); });
      await act(async () => { vi.advanceTimersByTime(800); });
      await flush();
    }
    expect(hook.result.current.ai.paperLog).toHaveLength(PAPER_LOG_MAX);
  });

  it('em normal, não chama nada (nem session/start, nem preTrade, nem decisions)', async () => {
    const hook = await mountAndStart(cfg({ mode: 'normal' }));
    act(() => { fireAutoTrade(hook); });
    await act(async () => { vi.advanceTimersByTime(0); });
    act(() => { emitPoc(soldPoc(7000, 0.3)); });
    act(() => { hook.result.current.bot.stopBot(); });
    await act(async () => { vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 2); });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(persistMock.mock.calls[0]).toHaveLength(2);
  });

  it('heartbeat a cada 60 s enquanto o robô roda', async () => {
    expect(HEARTBEAT_INTERVAL_MS).toBe(60_000);
    const hook = await mountAndStart(cfg());
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(callsTo('/api/ai/session/heartbeat')).toEqual([{ path: '/api/ai/session/heartbeat', body: { sessionId: 's-1' } }]);
    act(() => { hook.result.current.bot.stopBot(); });
    await flush();
    await act(async () => { vi.advanceTimersByTime(120_000); });
    expect(callsTo('/api/ai/session/heartbeat')).toHaveLength(1);
  });

  it('session/end com reason manual ao desligar o robô', async () => {
    const hook = await mountAndStart(cfg());
    act(() => { hook.result.current.bot.stopBot(); });
    await flush();
    expect(callsTo('/api/ai/session/end')).toEqual([{ path: '/api/ai/session/end', body: { sessionId: 's-1', reason: 'manual' } }]);
    expect(hook.result.current.ai.status).toBe('idle');
  });

  it('session/end com reason stop_win quando o Stop Win é atingido, e para de chamar o Jev', async () => {
    const hook = await mountAndStart(cfg(), { stopWin: 0.2 });
    act(() => { fireAutoTrade(hook); });
    await act(async () => { vi.advanceTimersByTime(0); });
    await flush();
    act(() => { emitPoc(soldPoc(7000, 0.3)); });
    await flush();
    expect(callsTo('/api/ai/session/end')).toEqual([{ path: '/api/ai/session/end', body: { sessionId: 's-1', reason: 'stop_win' } }]);

    act(() => { fireAutoTrade(hook); });
    expect(callsTo('/api/ai/jev/pre-trade')).toHaveLength(1);
    act(() => { hook.result.current.bot.stopBot(); });
    await flush();
    expect(callsTo('/api/ai/session/end')).toHaveLength(1);
  });

  it('session/end com reason stop_loss quando o Stop Loss é atingido', async () => {
    const hook = await mountAndStart(cfg(), { stopLoss: 0.3 });
    act(() => { fireAutoTrade(hook); });
    await act(async () => { vi.advanceTimersByTime(0); });
    await flush();
    act(() => { emitPoc(soldPoc(7000, -0.35)); });
    await flush();
    expect(callsTo('/api/ai/session/end')[0]?.body).toEqual({ sessionId: 's-1', reason: 'stop_loss' });
  });

  it('circuitOpen: session/end com reason circuit e o resto da sessão segue sem Jev', async () => {
    preTradeImpl = () => res(200, {
      ...preTradeOk, decision: { action: 'approve', fallbackApplied: true, reason: 'circuit_open' },
      fallbackApplied: true, reason: 'circuit_open', circuitOpen: true,
    });
    const hook = await mountAndStart(cfg());
    act(() => { fireAutoTrade(hook); });
    await flush();
    expect(callsTo('/api/ai/session/end')).toEqual([{ path: '/api/ai/session/end', body: { sessionId: 's-1', reason: 'circuit' } }]);
    expect(hook.result.current.ai.status).toBe('circuit');
    expect(hook.result.current.ai.lastDecision).toMatchObject({ fallbackApplied: true, reason: 'circuit_open' });

    await act(async () => { vi.advanceTimersByTime(0); });
    act(() => { emitPoc(soldPoc(7000, 0.3)); });
    await act(async () => { vi.advanceTimersByTime(1000); });
    act(() => { fireAutoTrade(hook); });
    expect(callsTo('/api/ai/jev/pre-trade')).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS); });
    expect(callsTo('/api/ai/session/heartbeat')).toHaveLength(0);
  });

  it('erro de rede no preTrade: decisão local de fallback, compra segue', async () => {
    preTradeImpl = () => Promise.reject(new TypeError('offline'));
    const hook = await mountAndStart(cfg());
    act(() => { fireAutoTrade(hook); });
    await act(async () => { vi.advanceTimersByTime(0); });
    await flush();
    expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ buy: expect.anything() }));
    expect(hook.result.current.ai.lastDecision).toMatchObject({ action: 'approve', fallbackApplied: true, reason: 'network' });
    act(() => { emitPoc(soldPoc(7000, 0.3)); });
    await flush();
    // decisão local não tem decisionId no servidor
    expect(callsTo('/api/ai/decisions')).toHaveLength(0);
  });

  it('session/start falhando: o bot segue normal, sem preTrade', async () => {
    fetchMock.mockImplementation((url: string, init: any) => {
      calls.push({ path: String(url), body: init?.body ? JSON.parse(init.body) : undefined });
      return res(503, { error: 'db_unavailable' });
    });
    const hook = await mountAndStart(cfg());
    act(() => { fireAutoTrade(hook); });
    await act(async () => { vi.advanceTimersByTime(0); });
    expect(callsTo('/api/ai/jev/pre-trade')).toHaveLength(0);
    expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ buy: expect.anything() }));
  });

  it('desmontar com sessão aberta envia session/end manual', async () => {
    const hook = await mountAndStart(cfg());
    hook.unmount();
    await flush();
    expect(callsTo('/api/ai/session/end')[0]?.body).toEqual({ sessionId: 's-1', reason: 'manual' });
  });
});
