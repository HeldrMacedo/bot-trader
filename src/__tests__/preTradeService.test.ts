import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runPreTrade, AiSnapshotSchema, type PreTradeDeps } from '@/server/ai/preTradeService';
import { createPendingDecisionStore } from '@/server/ai/pendingDecisions';
import { createCircuitBreaker } from '@/server/ai/circuitBreaker';
import { FakeJevClient } from '@/server/ai/jev/FakeJevClient';
import {
  JevTimeoutError, JevUpstreamError, JevRateLimitedError, JevBadRequestError, JevResponseFormatError, JevAuthError,
} from '@/server/ai/jev/JevClient';
import { BearBot2AiConfigSchema } from '@/app/services/ai/shared/aiConfig.schema';
import { buildJevState, type AiSnapshot } from '@/app/services/ai/shared/jevState';
import { QUESTIONS_VERSION } from '@/app/services/ai/shared/jevQuestions';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const snapshot: AiSnapshot = {
  symbol: '1HZ100V', displayName: 'Volatility 100 (1s)', kind: 'differ', barrier: 3,
  opportunityScore: 82, virtualLossCount: 2, virtualLossTrigger: 2, digitFreqDeviation: 0.01,
  crossMarketSync: 70, recentVirtualAccuracy: 0.6, sessionVirtualAccuracy: 0.55, sessionDrawdown: 0,
  consecutiveLosses: 0, candidate: 'single', isPaper: false,
};

// Respostas que aprovam com config padrão (minApproval 0.75, maxRisk 2).
const approveAnswers = {
  approve_entry: { type: 'noul', noul: 0.9 },
  market_risk: { type: 'score', score: 0.5, probabilities: { 0: 0.6, 1: 0.3, 2: 0.05, 3: 0.03, 4: 0.02 }, confidence: 0.6 },
  recommended_mode: { type: 'choice', choice: 'single', probabilities: { single: 0.8, combo: 0.1, skip: 0.1 }, confidence: 0.8 },
  any_mode_fits: { type: 'noul', noul: 0.9 },
};

function session(over: Record<string, unknown> = {}) {
  return {
    id: 's1', userId: 7, mode: 'shadow', accessSource: 'system_credits', jevModel: 'jev-1.14.0', isPaper: false,
    jevCalls: 0, llmCalls: 0, spentMilli: BigInt(0), startedAt: 0, lastSeenAt: 0, maxJevCalls: 500, maxLlmCalls: 20,
    ...over,
  };
}

let deps: PreTradeDeps;
let jev: FakeJevClient;
let m: Record<string, any>;

function setup(opts: { jev?: FakeJevClient; config?: Record<string, unknown>; session?: any } = {}) {
  jev = opts.jev ?? new FakeJevClient({ answers: approveAnswers });
  m = {
    get: vi.fn().mockResolvedValue(opts.session === undefined ? session() : opts.session),
    reserveJevCall: vi.fn().mockResolvedValue({ ok: true }),
    addSpent: vi.fn().mockResolvedValue(true),
    allow: vi.fn().mockReturnValue(true),
    resolve: vi.fn().mockResolvedValue({ ok: true, apiKey: 'sys-key', source: 'system_credits', chargeable: true }),
    debit: vi.fn().mockResolvedValue({ ok: true, priceMilli: 1000, balanceAfterMilli: BigInt(9000) }),
    loadConfig: vi.fn().mockResolvedValue(BearBot2AiConfigSchema.parse({ mode: 'shadow', ...(opts.config ?? {}) })),
    log: vi.fn(),
  };
  deps = {
    registry: { get: m.get, reserveJevCall: m.reserveJevCall, addSpent: m.addSpent },
    breaker: createCircuitBreaker(),
    rateLimiter: { allow: m.allow },
    resolveCredentials: m.resolve,
    creditService: { debit: m.debit },
    getJevClient: () => jev,
    loadConfig: m.loadConfig,
    pending: createPendingDecisionStore(),
    log: m.log,
  };
}

const run = (snap: AiSnapshot = snapshot) => runPreTrade({ userId: 7, sessionId: 's1', snapshot: snap }, deps);

async function ok200(snap?: AiSnapshot) {
  const r = await run(snap);
  expect(r.status).toBe(200);
  if (r.status !== 200) throw new Error('unreachable');
  return r.body;
}

beforeEach(() => setup());

describe('runPreTrade', () => {
  it('404 when session not found/not owned (no Jev call)', async () => {
    setup({ session: null });
    const r = await run();
    expect(r.status).toBe(404);
    expect(jev.calls).toHaveLength(0);
    expect(m.get).toHaveBeenCalledWith('s1', 7);
  });

  it('success: calls Jev with server-built state, debits, adds spent, responds decision', async () => {
    const b = await ok200();
    expect(b.decisionId).toMatch(UUID_RE);
    expect(b.decision.action).toBe('approve');
    expect(b.fallbackApplied).toBe(false);
    expect(b.decision.fallbackApplied).toBe(false);
    expect(b.source).toBe('system_credits');
    expect(b.model).toBe('jev-1.14.0');
    expect(typeof b.latencyMs).toBe('number');
    expect(b.reason).toBeUndefined();
    expect(jev.calls).toHaveLength(1);
    const req = jev.calls[0];
    expect(req.state).toEqual(buildJevState(snapshot));
    expect(req.timeoutMs).toBe(400);
    expect(req.retries).toBe(0);
    expect(req.apiKey).toBe('sys-key');
    expect(req.model).toBe('jev-1.14.0');
    expect(Object.keys(req.questions).sort()).toEqual(['any_mode_fits', 'approve_entry', 'market_risk', 'recommended_mode']);
    expect(m.resolve).toHaveBeenCalledWith({ userId: 7, accessSource: 'system_credits', provider: 'typesafe', feature: 'jev_pre_trade' });
    expect(m.debit).toHaveBeenCalledWith({ userId: 7, feature: 'jev_pre_trade', sessionId: 's1' });
    expect(m.addSpent).toHaveBeenCalledWith('s1', BigInt(1000));
    expect(m.allow).toHaveBeenCalledWith({ userId: 7, source: 'system_credits' });
  });

  it('uses config.jevTimeoutMs from server config', async () => {
    setup({ config: { jevTimeoutMs: 700 } });
    await ok200();
    expect(jev.calls[0].timeoutMs).toBe(700);
    expect(m.loadConfig).toHaveBeenCalledWith(7);
  });

  it('veto decision from rules still debits', async () => {
    setup({ jev: new FakeJevClient({ answers: { ...approveAnswers, approve_entry: { type: 'noul', noul: 0.1 } } }) });
    const b = await ok200();
    expect(b.decision.action).toBe('veto');
    expect(b.decision.reason).toBe('low_approval');
    expect(b.fallbackApplied).toBe(false);
    expect(m.debit).toHaveBeenCalledTimes(1);
  });

  it('BYOK path: no debit, no addSpent, source own_api_key', async () => {
    setup({ session: session({ accessSource: 'own_api_key' }) });
    m.resolve.mockResolvedValue({ ok: true, apiKey: 'user-key', source: 'own_api_key', chargeable: false });
    const b = await ok200();
    expect(b.source).toBe('own_api_key');
    expect(b.fallbackApplied).toBe(false);
    expect(jev.calls[0].apiKey).toBe('user-key');
    expect(m.debit).not.toHaveBeenCalled();
    expect(m.addSpent).not.toHaveBeenCalled();
    expect(m.allow).toHaveBeenCalledWith({ userId: 7, source: 'own_api_key' });
  });

  it('timeout: fallback, no debit, breaker incremented', async () => {
    setup({ jev: new FakeJevClient({ error: new JevTimeoutError() }) });
    const b = await ok200();
    expect(b.fallbackApplied).toBe(true);
    expect(b.reason).toBe('timeout');
    expect(b.decision).toEqual({ action: 'approve', fallbackApplied: true, reason: 'timeout' });
    expect(b.circuitOpen).toBeUndefined();
    expect(m.debit).not.toHaveBeenCalled();
    expect(m.addSpent).not.toHaveBeenCalled();
    expect(deps.breaker.isOpen('s1', 1)).toBe(true);
    expect(deps.breaker.isOpen('s1', 2)).toBe(false);
  });

  it('fallbackPolicy skip_entry -> veto fallback', async () => {
    setup({ jev: new FakeJevClient({ error: new JevTimeoutError() }), config: { fallbackPolicy: 'skip_entry' } });
    const b = await ok200();
    expect(b.decision).toEqual({ action: 'veto', fallbackApplied: true, reason: 'timeout' });
  });

  it.each([
    [new JevUpstreamError('x', 500), 'upstream'],
    [new JevResponseFormatError(), 'upstream'],
    [new JevRateLimitedError(529), 'rate_limited'],
    [new JevBadRequestError(), 'bad_request'],
  ])('Jev error %s -> fallback %s, breaker++', async (err, reason) => {
    setup({ jev: new FakeJevClient({ error: err as Error }) });
    const b = await ok200();
    expect(b.reason).toBe(reason);
    expect(b.fallbackApplied).toBe(true);
    expect(m.debit).not.toHaveBeenCalled();
    expect(deps.breaker.isOpen('s1', 1)).toBe(true);
  });

  it('breaker opens after maxConsecutiveApiErrors failures -> circuitOpen true', async () => {
    setup({ jev: new FakeJevClient({ error: new JevTimeoutError() }), config: { maxConsecutiveApiErrors: 2 } });
    expect((await ok200()).circuitOpen).toBeUndefined();
    const b = await ok200();
    expect(b.reason).toBe('timeout');
    expect(b.circuitOpen).toBe(true);
  });

  it('breaker open: fallback circuit_open without calling Jev or reserving', async () => {
    for (let i = 0; i < 3; i++) deps.breaker.recordFailure('s1');
    const b = await ok200();
    expect(b.reason).toBe('circuit_open');
    expect(b.fallbackApplied).toBe(true);
    expect(b.circuitOpen).toBe(true);
    expect(jev.calls).toHaveLength(0);
    expect(m.reserveJevCall).not.toHaveBeenCalled();
    expect(m.debit).not.toHaveBeenCalled();
  });

  it('success resets breaker count', async () => {
    deps.breaker.recordFailure('s1');
    await ok200();
    expect(deps.breaker.isOpen('s1', 1)).toBe(false);
  });

  it('session cap: fallback session_cap without Jev', async () => {
    m.reserveJevCall.mockResolvedValue({ ok: false, reason: 'session_cap' });
    const b = await ok200();
    expect(b.reason).toBe('session_cap');
    expect(b.fallbackApplied).toBe(true);
    expect(jev.calls).toHaveLength(0);
    expect(m.allow).not.toHaveBeenCalled();
  });

  it('reserve says session_not_found (race) -> 404', async () => {
    m.reserveJevCall.mockResolvedValue({ ok: false, reason: 'session_not_found' });
    expect((await run()).status).toBe(404);
  });

  it('rate limited: fallback rate_limited without Jev', async () => {
    m.allow.mockReturnValue(false);
    const b = await ok200();
    expect(b.reason).toBe('rate_limited');
    expect(jev.calls).toHaveLength(0);
    expect(m.resolve).not.toHaveBeenCalled();
  });

  it.each(['no_credits', 'invalid_key', 'byok_unavailable', 'system_key_missing'])(
    'credentials %s -> fallback with that reason, no Jev, no breaker',
    async (reason) => {
      m.resolve.mockResolvedValue({ ok: false, reason });
      const b = await ok200();
      expect(b.reason).toBe(reason);
      expect(b.fallbackApplied).toBe(true);
      expect(jev.calls).toHaveLength(0);
      expect(deps.breaker.isOpen('s1', 1)).toBe(false);
    },
  );

  it('resolveAiCredentials throws (PricingNotFoundError) -> fallback internal_error', async () => {
    m.resolve.mockRejectedValue(new Error('Preço não configurado'));
    const b = await ok200();
    expect(b.reason).toBe('internal_error');
    expect(b.fallbackApplied).toBe(true);
    expect(jev.calls).toHaveLength(0);
  });

  it('loadConfig throws -> fallback internal_error with default policy', async () => {
    m.loadConfig.mockRejectedValue(new Error('db down'));
    const b = await ok200();
    expect(b.reason).toBe('internal_error');
    expect(b.decision.action).toBe('approve');
  });

  it('debit no_credits after success (race): inference discarded, fallback no_credits, pending action fallback', async () => {
    setup({ jev: new FakeJevClient({ answers: { ...approveAnswers, approve_entry: { type: 'noul', noul: 0.1 } } }) });
    m.debit.mockResolvedValue({ ok: false, reason: 'no_credits' });
    const b = await ok200();
    expect(b.fallbackApplied).toBe(true);
    expect(b.reason).toBe('no_credits');
    expect(b.decision).toEqual({ action: 'approve', fallbackApplied: true, reason: 'no_credits' });
    expect(b.decision.approveEntry).toBeUndefined();
    expect(m.addSpent).not.toHaveBeenCalled();
    expect(m.log).toHaveBeenCalled();
    expect(deps.pending.get(b.decisionId, 7)).toMatchObject({ action: 'fallback', answers: {} });
  });

  it('debit throws after success: inference discarded, fallback internal_error, no addSpent', async () => {
    m.debit.mockRejectedValue(new Error('db'));
    const b = await ok200();
    expect(b.fallbackApplied).toBe(true);
    expect(b.reason).toBe('internal_error');
    expect(m.addSpent).not.toHaveBeenCalled();
    expect(deps.pending.get(b.decisionId, 7)).toMatchObject({ action: 'fallback' });
  });

  it('addSpent throws after successful debit: decision still returned, accurate log', async () => {
    m.addSpent.mockRejectedValue(new Error('x'));
    const b = await ok200();
    expect(b.fallbackApplied).toBe(false);
    expect(b.decision.action).toBe('approve');
    expect(m.log.mock.calls.some((c: any[]) => /spentMilli/.test(c[0]))).toBe(true);
    expect(m.log.mock.calls.some((c: any[]) => /debitar/.test(c[0]))).toBe(false);
  });

  it('JevAuthError (401/403) -> fallback invalid_key, no debit, breaker NOT incremented', async () => {
    setup({ jev: new FakeJevClient({ error: new JevAuthError(401) }), config: { maxConsecutiveApiErrors: 1 } });
    const b = await ok200();
    expect(b.reason).toBe('invalid_key');
    expect(b.fallbackApplied).toBe(true);
    expect(b.circuitOpen).toBeUndefined();
    expect(m.debit).not.toHaveBeenCalled();
    expect(deps.breaker.isOpen('s1', 1)).toBe(false);
  });

  it('stored mode normal -> fallback disabled (approve), no reserve, no credentials, no Jev, no debit', async () => {
    setup({ config: { mode: 'normal', fallbackPolicy: 'skip_entry' } });
    const b = await ok200();
    expect(b.reason).toBe('disabled');
    expect(b.decision).toEqual({ action: 'approve', fallbackApplied: true, reason: 'disabled' });
    expect(jev.calls).toHaveLength(0);
    expect(m.reserveJevCall).not.toHaveBeenCalled();
    expect(m.resolve).not.toHaveBeenCalled();
    expect(m.debit).not.toHaveBeenCalled();
  });

  it('loadConfig is called exactly once per request', async () => {
    await ok200();
    expect(m.loadConfig).toHaveBeenCalledTimes(1);
  });

  it('jev disabled in config -> fallback disabled, no Jev call', async () => {
    setup({ config: { jevEnabled: false } });
    const b = await ok200();
    expect(b.reason).toBe('disabled');
    expect(jev.calls).toHaveLength(0);
    expect(m.reserveJevCall).not.toHaveBeenCalled();
  });

  it.each([{ jevEnabled: false }, { preTradeGateEnabled: false }])(
    'disabled always approves even with skip_entry (%o)',
    async (patch) => {
      setup({ config: { ...patch, fallbackPolicy: 'skip_entry' } });
      const b = await ok200();
      expect(b.decision).toEqual({ action: 'approve', fallbackApplied: true, reason: 'disabled' });
      expect(b.fallbackApplied).toBe(true);
    },
  );

  it('stores a pending record for success (server state/answers)', async () => {
    setup({ session: session({ isPaper: true, mode: 'active' }) });
    const b = await ok200();
    const rec = deps.pending.get(b.decisionId, 7);
    expect(rec).toMatchObject({
      userId: 7, sessionId: 's1', mode: 'active', isPaper: true, questionsVersion: QUESTIONS_VERSION,
      model: 'jev-1.14.0', action: 'approve', state: buildJevState(snapshot),
    });
    expect(rec.answers).toMatchObject({ approve_entry: { noul: 0.9 } });
    expect(deps.pending.get(b.decisionId, 8)).toBeNull();
  });

  it('stores a pending record for fallback (action fallback, answers {})', async () => {
    m.allow.mockReturnValue(false);
    const b = await ok200();
    const rec = deps.pending.get(b.decisionId, 7);
    expect(rec).toMatchObject({ action: 'fallback', answers: {}, sessionId: 's1' });
  });

  it('every response has the typed shape', async () => {
    const keys = ['decisionId', 'decision', 'source', 'latencyMs', 'model', 'fallbackApplied'];
    m.allow.mockReturnValue(false);
    const b = await ok200();
    for (const k of keys) expect(b).toHaveProperty(k);
  });
});

describe('AiSnapshotSchema', () => {
  it('accepts a valid snapshot', () => {
    expect(AiSnapshotSchema.safeParse(snapshot).success).toBe(true);
  });
  it.each([
    { barrier: 12 }, { kind: 'rise' }, { opportunityScore: NaN }, { consecutiveLosses: -1 }, { symbol: 1 },
  ])('rejects %o', (patch) => {
    expect(AiSnapshotSchema.safeParse({ ...snapshot, ...patch }).success).toBe(false);
  });
});
