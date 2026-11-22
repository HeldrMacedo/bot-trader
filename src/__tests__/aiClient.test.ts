// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  aiClient, AiClientError, PRE_TRADE_CLIENT_MARGIN_MS,
} from '../app/services/aiClient';
import { BearBot2AiConfigSchema } from '../app/services/ai/shared/aiConfig.schema';
import type { AiSnapshot } from '../app/services/ai/shared/jevState';

const snapshot: AiSnapshot = {
  symbol: 'R_100', displayName: 'Volatilidade 100', kind: 'over', barrier: 2,
  opportunityScore: 80, virtualLossCount: 2, virtualLossTrigger: 2,
  digitFreqDeviation: 0.05, crossMarketSync: 40, recentVirtualAccuracy: 0.7,
  sessionVirtualAccuracy: 0.65, sessionDrawdown: 0.01, consecutiveLosses: 0,
  candidate: 'single', isPaper: false,
};

const json = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const preTradeBody = {
  decisionId: '11111111-1111-4111-8111-111111111111',
  decision: { action: 'approve', approveEntry: 0.82, riskAboveMax: 0.1, recommendedMode: null, fallbackApplied: false },
  source: 'system_credits',
  latencyMs: 210,
  model: 'jev-1.14.0',
  fallbackApplied: false,
};

describe('aiClient', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let store: Record<string, string> = {};

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    store = { access_token: 'jwt-abc' };
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
      clear: () => { store = {}; },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const lastCall = () => fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  const bodyOf = (call: any[]) => JSON.parse(call[1].body);

  it('envia o JWT do usuário no Authorization e o cookie (same-origin)', async () => {
    fetchMock.mockResolvedValue(json(200, { config: {}, activeUnlocked: false }));
    await aiClient.getSettings();
    const [url, init] = lastCall();
    expect(url).toBe('/api/ai/settings');
    expect(init.method).toBe('GET');
    expect(init.headers.Authorization).toBe('Bearer jwt-abc');
    expect(init.credentials).toBe('same-origin');
  });

  it('saveSettings faz PUT com a config e devolve o corpo', async () => {
    const config = BearBot2AiConfigSchema.parse({ mode: 'shadow' });
    fetchMock.mockResolvedValue(json(200, { config, activeUnlocked: false }));
    const res = await aiClient.saveSettings(config);
    expect(lastCall()[0]).toBe('/api/ai/settings');
    expect(lastCall()[1].method).toBe('PUT');
    expect(bodyOf(lastCall())).toEqual(config);
    expect(res.config.mode).toBe('shadow');
  });

  it('getSettings/saveSettings/getBalance lançam AiClientError com status em resposta não-200', async () => {
    fetchMock.mockResolvedValue(json(403, { error: 'active_not_unlocked' }));
    await expect(aiClient.saveSettings(BearBot2AiConfigSchema.parse({}))).rejects.toMatchObject({
      status: 403, body: { error: 'active_not_unlocked' },
    });
    fetchMock.mockResolvedValue(json(401, { error: 'Não autorizado' }));
    await expect(aiClient.getBalance()).rejects.toBeInstanceOf(AiClientError);
  });

  it('getBalance passa sessionId na query', async () => {
    fetchMock.mockResolvedValue(json(200, { credits: 1, balanceMilli: '1000', blocked: false }));
    await aiClient.getBalance('abc 1');
    expect(lastCall()[0]).toBe('/api/ai/credits/balance?sessionId=abc%201');
    await aiClient.getBalance();
    expect(lastCall()[0]).toBe('/api/ai/credits/balance');
  });

  it('startSession envia mode/isPaper e devolve sessionId; falha vira null', async () => {
    fetchMock.mockResolvedValue(json(200, { sessionId: 's-1', config: { mode: 'shadow' } }));
    const res = await aiClient.startSession({ mode: 'shadow', isPaper: true });
    expect(lastCall()[0]).toBe('/api/ai/session/start');
    expect(bodyOf(lastCall())).toEqual({ mode: 'shadow', isPaper: true });
    expect(res?.sessionId).toBe('s-1');

    fetchMock.mockResolvedValue(json(503, { error: 'db_unavailable' }));
    expect(await aiClient.startSession({ mode: 'shadow', isPaper: false })).toBeNull();
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await aiClient.startSession({ mode: 'shadow', isPaper: false })).toBeNull();
  });

  it('heartbeat e endSession nunca lançam e sinalizam sessão perdida', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    expect(await aiClient.heartbeat('s-1')).toEqual({ ok: true, sessionLost: false });
    expect(bodyOf(lastCall())).toEqual({ sessionId: 's-1' });

    fetchMock.mockResolvedValue(json(404, { error: 'session_not_found' }));
    expect(await aiClient.heartbeat('s-1')).toEqual({ ok: false, sessionLost: true });

    fetchMock.mockRejectedValue(new TypeError('offline'));
    expect(await aiClient.heartbeat('s-1')).toEqual({ ok: false, sessionLost: false });

    fetchMock.mockResolvedValue(json(200, { ok: true }));
    expect(await aiClient.endSession('s-1', 'stop_win')).toBe(true);
    expect(lastCall()[0]).toBe('/api/ai/session/end');
    expect(bodyOf(lastCall())).toEqual({ sessionId: 's-1', reason: 'stop_win' });
    fetchMock.mockRejectedValue(new TypeError('offline'));
    expect(await aiClient.endSession('s-1', 'manual')).toBe(false);
  });

  it('preTrade envia sessionId + snapshot e devolve a decisão do servidor', async () => {
    fetchMock.mockResolvedValue(json(200, preTradeBody));
    const res = await aiClient.preTrade('s-1', snapshot);
    expect(lastCall()[0]).toBe('/api/ai/jev/pre-trade');
    expect(bodyOf(lastCall())).toEqual({ sessionId: 's-1', snapshot });
    expect(res).toMatchObject({
      decisionId: preTradeBody.decisionId,
      decision: preTradeBody.decision,
      source: 'system_credits',
      latencyMs: 210,
      model: 'jev-1.14.0',
      fallbackApplied: false,
      circuitOpen: false,
      local: false,
      sessionLost: false,
    });
  });

  it('preTrade repassa circuitOpen e o motivo do fallback do servidor', async () => {
    fetchMock.mockResolvedValue(json(200, {
      ...preTradeBody,
      decision: { action: 'approve', fallbackApplied: true, reason: 'circuit_open' },
      fallbackApplied: true, reason: 'circuit_open', circuitOpen: true,
    }));
    const res = await aiClient.preTrade('s-1', snapshot);
    expect(res.circuitOpen).toBe(true);
    expect(res.fallbackApplied).toBe(true);
    expect(res.reason).toBe('circuit_open');
    expect(res.local).toBe(false);
  });

  it('erro de rede vira decisão de fallback local (nunca lança)', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const res = await aiClient.preTrade('s-1', snapshot);
    expect(res.decisionId).toBeNull();
    expect(res.local).toBe(true);
    expect(res.fallbackApplied).toBe(true);
    expect(res.decision).toEqual({ action: 'approve', fallbackApplied: true, reason: 'network' });
  });

  it('fallback local segue a fallbackPolicy da config (skip_entry → veto)', async () => {
    fetchMock.mockResolvedValue(json(500, { error: 'boom' }));
    const config = BearBot2AiConfigSchema.parse({ fallbackPolicy: 'skip_entry' });
    const res = await aiClient.preTrade('s-1', snapshot, config);
    expect(res.decision).toEqual({ action: 'veto', fallbackApplied: true, reason: 'network' });
  });

  it('404 session_not_found vira fallback local com sessionLost', async () => {
    fetchMock.mockResolvedValue(json(404, { error: 'session_not_found' }));
    const res = await aiClient.preTrade('s-1', snapshot);
    expect(res.local).toBe(true);
    expect(res.sessionLost).toBe(true);
  });

  it('JSON inválido ou sem decisão vira fallback local', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } });
    expect((await aiClient.preTrade('s-1', snapshot)).local).toBe(true);
    fetchMock.mockResolvedValue(json(200, { decisionId: 'x' }));
    expect((await aiClient.preTrade('s-1', snapshot)).local).toBe(true);
  });

  it('timeout do cliente = jevTimeoutMs + 300 ms (AbortController) → fallback local', async () => {
    vi.useFakeTimers();
    expect(PRE_TRADE_CLIENT_MARGIN_MS).toBe(300);
    let aborted = false;
    fetchMock.mockImplementation((_url: string, init: any) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('aborted', 'AbortError'));
      });
    }));
    const config = BearBot2AiConfigSchema.parse({ jevTimeoutMs: 400 });
    let settled: any = null;
    aiClient.preTrade('s-1', snapshot, config).then((r) => { settled = r; });

    await vi.advanceTimersByTimeAsync(699);
    expect(aborted).toBe(false);
    expect(settled).toBeNull();

    await vi.advanceTimersByTimeAsync(1);
    expect(aborted).toBe(true);
    expect(settled).toMatchObject({ local: true, fallbackApplied: true, decision: { reason: 'network' } });
  });

  it('recordDecision envia o desfecho e nunca lança', async () => {
    fetchMock.mockResolvedValue(json(200, { stored: true }));
    const payload = { decisionId: 'd-1', contractId: 7000, realOutcome: 'won' as const, stake: 0.35, payout: 0.68 };
    expect(await aiClient.recordDecision(payload)).toEqual({ ok: true, stored: true });
    expect(lastCall()[0]).toBe('/api/ai/decisions');
    expect(bodyOf(lastCall())).toEqual(payload);

    fetchMock.mockResolvedValue(json(404, { error: 'decision_not_found' }));
    expect(await aiClient.recordDecision(payload)).toEqual({ ok: false, stored: false });
    fetchMock.mockRejectedValue(new TypeError('offline'));
    expect(await aiClient.recordDecision(payload)).toEqual({ ok: false, stored: false });
  });

  it('credenciais BYOK: GET lista, POST envia a chave uma vez, DELETE e test por provider', async () => {
    fetchMock.mockResolvedValue(json(200, { byokAvailable: true, credentials: [] }));
    expect(await aiClient.getCredentials()).toEqual({ byokAvailable: true, credentials: [] });
    expect(lastCall()[0]).toBe('/api/ai/credentials');
    expect(lastCall()[1].method).toBe('GET');

    fetchMock.mockResolvedValue(json(200, { provider: 'typesafe', hasKey: true, last4: 'abcd' }));
    expect(await aiClient.saveCredential('typesafe', 'sk-xyz-abcd')).toEqual({ provider: 'typesafe', hasKey: true, last4: 'abcd' });
    expect(lastCall()[1].method).toBe('POST');
    expect(bodyOf(lastCall())).toEqual({ provider: 'typesafe', apiKey: 'sk-xyz-abcd' });

    fetchMock.mockResolvedValue(json(200, { provider: 'typesafe', hasKey: false, last4: null }));
    await aiClient.deleteCredential('typesafe');
    expect(lastCall()[0]).toBe('/api/ai/credentials?provider=typesafe');
    expect(lastCall()[1].method).toBe('DELETE');

    fetchMock.mockResolvedValue(json(200, { ok: true, latencyMs: 120 }));
    expect(await aiClient.testCredential('typesafe')).toEqual({ ok: true, latencyMs: 120 });
    expect(lastCall()[0]).toBe('/api/ai/credentials/test');
    expect(bodyOf(lastCall())).toEqual({ provider: 'typesafe' });

    fetchMock.mockResolvedValue(json(503, { error: 'byok_unavailable' }));
    await expect(aiClient.saveCredential('typesafe', 'k')).rejects.toBeInstanceOf(AiClientError);
  });

  it('sem token no localStorage não envia Authorization (cookie ainda vale)', async () => {
    localStorage.clear();
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await aiClient.heartbeat('s-1');
    expect(lastCall()[1].headers.Authorization).toBeUndefined();
    expect(lastCall()[1].credentials).toBe('same-origin');
  });
});
