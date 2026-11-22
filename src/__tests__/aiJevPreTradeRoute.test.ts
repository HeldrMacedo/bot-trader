// Rota POST /api/ai/jev/pre-trade ponta a ponta: registry/creditService/resolveAiCredentials reais
// sobre Prisma falso, FakeJevClient injetado. Sem rede.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FakeJevClient } from '@/server/ai/jev/FakeJevClient';
import { JevTimeoutError } from '@/server/ai/jev/JevClient';

const m = vi.hoisted(() => ({
  gate: vi.fn(),
  settingsFindUnique: vi.fn(),
  sessionCreate: vi.fn(),
  sessionUpdate: vi.fn(),
  balanceFindUnique: vi.fn(),
  balanceUpdateMany: vi.fn(),
  pricingFindUnique: vi.fn(),
  ledgerCreate: vi.fn(),
  allow: vi.fn(),
}));
const prisma = vi.hoisted(() => {
  const p: any = {
    userAiSettings: { findUnique: (...a: any[]) => m.settingsFindUnique(...a) },
    aiSession: { create: (...a: any[]) => m.sessionCreate(...a), update: (...a: any[]) => m.sessionUpdate(...a) },
    userCreditBalance: {
      findUnique: (...a: any[]) => m.balanceFindUnique(...a),
      updateMany: (...a: any[]) => m.balanceUpdateMany(...a),
    },
    aiPricing: { findUnique: (...a: any[]) => m.pricingFindUnique(...a) },
    creditLedger: { create: (...a: any[]) => m.ledgerCreate(...a) },
  };
  p.$transaction = async (fn: any) => fn(p);
  return p;
});
vi.mock('@/lib/prisma', () => ({ default: prisma }));
vi.mock('@/server/ai/requireAiUser', () => ({ requireAiUser: m.gate }));
vi.mock('@/server/ai/rateLimiter', async (orig) => {
  const mod: any = await orig();
  return { ...mod, rateLimiter: { allow: m.allow, size: () => 0 } };
});
vi.mock('@/server/ai/sessionRegistry', async (orig) => {
  const mod: any = await orig();
  const reg = mod.createSessionRegistry({ prisma });
  return { ...mod, getSessionRegistry: () => reg };
});

const { POST } = await import('../app/api/ai/jev/pre-trade/route');
const startRoute = (await import('../app/api/ai/session/start/route')).POST;
const { setJevClientForTests } = await import('@/server/ai/jev/jevClientFactory');
const { circuitBreaker } = await import('@/server/ai/circuitBreaker');

const req = (b: unknown) => new Request('http://x', { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b) }) as any;

const snapshot = {
  symbol: '1HZ100V', displayName: 'Volatility 100 (1s)', kind: 'differ', barrier: 3,
  opportunityScore: 82, virtualLossCount: 2, virtualLossTrigger: 2, digitFreqDeviation: 0.01,
  crossMarketSync: 70, recentVirtualAccuracy: 0.6, sessionVirtualAccuracy: 0.55, sessionDrawdown: 0,
  consecutiveLosses: 0, candidate: 'single', isPaper: false,
};
const approveAnswers = {
  approve_entry: { type: 'noul', noul: 0.9 },
  market_risk: { type: 'score', score: 0.5, probabilities: { 0: 0.6, 1: 0.3, 2: 0.05, 3: 0.03, 4: 0.02 }, confidence: 0.6 },
  recommended_mode: { type: 'choice', choice: 'single', probabilities: { single: 0.8, combo: 0.1, skip: 0.1 }, confidence: 0.8 },
  any_mode_fits: { type: 'noul', noul: 0.9 },
};

let jev: FakeJevClient;
let config: Record<string, unknown>;

async function newSession(): Promise<string> {
  const r = await startRoute(req({ mode: 'shadow', isPaper: false }));
  expect(r.status).toBe(200);
  return (await r.json()).sessionId;
}

const preTrade = async (sessionId: string, snap: unknown = snapshot) => POST(req({ sessionId, snapshot: snap }));

function expectTyped(j: any) {
  expect(j.decisionId).toMatch(/^[0-9a-f-]{36}$/);
  expect(['approve', 'veto']).toContain(j.decision.action);
  expect(typeof j.source).toBe('string');
  expect(typeof j.latencyMs).toBe('number');
  expect(j.model).toBe('jev-1.14.0');
  expect(typeof j.fallbackApplied).toBe('boolean');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('TYPESAFE_API_KEY', 'sys-key');
  config = { mode: 'shadow', accessSource: 'system_credits' };
  m.gate.mockResolvedValue({ ok: true, userId: 7 });
  m.settingsFindUnique.mockImplementation(async () => ({ config, activeUnlockedAt: null }));
  m.sessionCreate.mockResolvedValue({});
  m.sessionUpdate.mockResolvedValue({});
  m.pricingFindUnique.mockResolvedValue({ feature: 'jev_pre_trade', priceMilli: 1000 });
  m.balanceFindUnique.mockResolvedValue({ balanceMilli: BigInt(5000), blocked: false });
  m.balanceUpdateMany.mockResolvedValue({ count: 1 });
  m.ledgerCreate.mockResolvedValue({});
  m.allow.mockReturnValue(true);
  jev = new FakeJevClient({ answers: approveAnswers });
  setJevClientForTests(jev);
});
afterEach(() => {
  setJevClientForTests(null);
  vi.unstubAllEnvs();
});

describe('POST /api/ai/jev/pre-trade', () => {
  it('propagates gate failure', async () => {
    const { NextResponse } = await import('next/server');
    m.gate.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 401 }) });
    expect((await preTrade('x')).status).toBe(401);
  });

  it('400 on invalid body/snapshot; client cannot send state', async () => {
    const id = await newSession();
    expect((await POST(req('{bad'))).status).toBe(400);
    expect((await preTrade(id, { ...snapshot, barrier: 99 })).status).toBe(400);
    expect((await POST(req({ snapshot }))).status).toBe(400);
    expect(jev.calls).toHaveLength(0);
  });

  it('404 when session unknown or not owned', async () => {
    expect((await preTrade('nope')).status).toBe(404);
    const id = await newSession();
    m.gate.mockResolvedValue({ ok: true, userId: 8 });
    expect((await preTrade(id)).status).toBe(404);
  });

  it('success: debits credits (ledger usage, reference sessionId) and responds decision', async () => {
    const id = await newSession();
    const res = await preTrade(id);
    expect(res.status).toBe(200);
    const j = await res.json();
    expectTyped(j);
    expect(j.decision.action).toBe('approve');
    expect(j.fallbackApplied).toBe(false);
    expect(j.source).toBe('system_credits');
    expect(jev.calls).toHaveLength(1);
    expect(jev.calls[0].apiKey).toBe('sys-key');
    expect(jev.calls[0].timeoutMs).toBe(400);
    expect(jev.calls[0].retries).toBe(0);
    expect((jev.calls[0].state as any).opportunity).toBe('alta');
    expect(m.balanceUpdateMany).toHaveBeenCalledTimes(1);
    expect(m.ledgerCreate.mock.calls[0][0].data).toMatchObject({ kind: 'usage', feature: 'jev_pre_trade', reference: id });
  });

  it('timeout: fallback, no debit, breaker incremented', async () => {
    jev = new FakeJevClient({ error: new JevTimeoutError() });
    setJevClientForTests(jev);
    const id = await newSession();
    const res = await preTrade(id);
    expect(res.status).toBe(200);
    const j = await res.json();
    expectTyped(j);
    expect(j.fallbackApplied).toBe(true);
    expect(j.reason).toBe('timeout');
    expect(j.decision).toEqual({ action: 'approve', fallbackApplied: true, reason: 'timeout' });
    expect(m.balanceUpdateMany).not.toHaveBeenCalled();
    expect(m.ledgerCreate).not.toHaveBeenCalled();
    expect(circuitBreaker.isOpen(id, 1)).toBe(true);
    expect(circuitBreaker.isOpen(id, 2)).toBe(false);
  });

  it('breaker opens after maxConsecutiveApiErrors; then fallback circuit_open without calling Jev', async () => {
    config = { ...config, maxConsecutiveApiErrors: 2 };
    jev = new FakeJevClient({ error: new JevTimeoutError() });
    setJevClientForTests(jev);
    const id = await newSession();
    await preTrade(id);
    const second = await (await preTrade(id)).json();
    expect(second.circuitOpen).toBe(true);
    expect(jev.calls).toHaveLength(2);
    const third = await (await preTrade(id)).json();
    expectTyped(third);
    expect(third.reason).toBe('circuit_open');
    expect(third.circuitOpen).toBe(true);
    expect(jev.calls).toHaveLength(2);
  });

  it('session cap reached: fallback session_cap', async () => {
    config = { ...config, maxJevCallsPerSession: 1 };
    const id = await newSession();
    expect((await (await preTrade(id)).json()).fallbackApplied).toBe(false);
    const res = await preTrade(id);
    expect(res.status).toBe(200);
    const j = await res.json();
    expectTyped(j);
    expect(j.reason).toBe('session_cap');
    expect(jev.calls).toHaveLength(1);
    expect(m.balanceUpdateMany).toHaveBeenCalledTimes(1);
  });

  it('rate limit: fallback rate_limited', async () => {
    m.allow.mockReturnValue(false);
    const id = await newSession();
    const res = await preTrade(id);
    expect(res.status).toBe(200);
    const j = await res.json();
    expectTyped(j);
    expect(j.reason).toBe('rate_limited');
    expect(jev.calls).toHaveLength(0);
  });

  it('no credits: fallback no_credits, no Jev call', async () => {
    m.balanceFindUnique.mockResolvedValue({ balanceMilli: BigInt(500), blocked: false });
    const id = await newSession();
    const j = await (await preTrade(id)).json();
    expect(j.reason).toBe('no_credits');
    expect(jev.calls).toHaveLength(0);
  });

  it('missing pricing (PricingNotFoundError) -> fallback internal_error, 200', async () => {
    m.pricingFindUnique.mockResolvedValue(null);
    const id = await newSession();
    const res = await preTrade(id);
    expect(res.status).toBe(200);
    expect((await res.json()).reason).toBe('internal_error');
  });

  it('BYOK path: no debit', async () => {
    config = { mode: 'shadow', accessSource: 'own_api_key' };
    const { encryptSecret } = await import('@/server/ai/crypto');
    vi.stubEnv('AI_CREDENTIALS_KEY', Buffer.alloc(32, 1).toString('base64'));
    const enc = encryptSecret('user-key');
    prisma.userAiCredential = { findUnique: vi.fn().mockResolvedValue({ ...enc, last4: '-key' }) };
    const id = await newSession();
    const j = await (await preTrade(id)).json();
    expectTyped(j);
    expect(j.fallbackApplied).toBe(false);
    expect(j.source).toBe('own_api_key');
    expect(jev.calls[0].apiKey).toBe('user-key');
    expect(m.balanceUpdateMany).not.toHaveBeenCalled();
    expect(m.ledgerCreate).not.toHaveBeenCalled();
  });
});
