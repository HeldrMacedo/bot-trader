import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({ gate: vi.fn(), getBalance: vi.fn(), get: vi.fn() }));
vi.mock('@/server/ai/requireAiUser', () => ({ requireAiUser: m.gate }));
vi.mock('@/server/ai/creditService', () => ({ creditService: { getBalance: m.getBalance } }));
vi.mock('@/server/ai/sessionRegistry', () => ({ getSessionRegistry: () => ({ get: m.get }) }));

const { GET } = await import('../app/api/ai/credits/balance/route');
const call = (q = '') => GET(new Request('http://x/api/ai/credits/balance' + q) as any);

beforeEach(() => {
  vi.clearAllMocks();
  m.gate.mockResolvedValue({ ok: true, userId: 7 });
  m.getBalance.mockResolvedValue({ balanceMilli: BigInt(12500), blocked: false });
  m.get.mockResolvedValue(null);
});

describe('GET /api/ai/credits/balance', () => {
  it('returns credits, balanceMilli string, blocked', async () => {
    const j = await (await call()).json();
    expect(j).toEqual({ credits: 12.5, balanceMilli: '12500', blocked: false });
    expect(m.getBalance).toHaveBeenCalledWith(7);
  });
  it('includes session usage when it belongs to the user', async () => {
    m.get.mockResolvedValue({ jevCalls: 3, llmCalls: 1, spentMilli: BigInt(450) });
    const j = await (await call('?sessionId=abc')).json();
    expect(m.get).toHaveBeenCalledWith('abc', 7);
    expect(j.session).toEqual({ jevCalls: 3, llmCalls: 1, spentMilli: '450' });
  });
  it('omits session when not found/owned', async () => {
    const j = await (await call('?sessionId=abc')).json();
    expect(j.session).toBeUndefined();
  });
  it('propagates gate failure', async () => {
    const { NextResponse } = await import('next/server');
    m.gate.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) });
    expect((await call()).status).toBe(403);
  });
});
