import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  gate: vi.fn(),
  settingsFindUnique: vi.fn(),
  sessionCreate: vi.fn(),
  sessionUpdate: vi.fn(),
  reset: vi.fn(),
  sweep: vi.fn(),
}));
const prisma = vi.hoisted(() => ({
  userAiSettings: { findUnique: (...a: any[]) => m.settingsFindUnique(...a) },
  aiSession: { create: (...a: any[]) => m.sessionCreate(...a), update: (...a: any[]) => m.sessionUpdate(...a) },
}));
vi.mock('@/lib/prisma', () => ({ default: prisma }));
vi.mock('@/server/ai/requireAiUser', () => ({ requireAiUser: m.gate }));
vi.mock('@/server/ai/circuitBreaker', async (orig) => {
  const mod: any = await orig();
  return { ...mod, circuitBreaker: { ...mod.circuitBreaker, reset: m.reset } };
});
vi.mock('@/server/ai/sessionRegistry', async (orig) => {
  const mod: any = await orig();
  const reg = mod.createSessionRegistry({ prisma });
  const wrapped = { ...reg, sweepExpired: (...a: any[]) => { m.sweep(); return reg.sweepExpired(...a); } };
  return { ...mod, getSessionRegistry: () => wrapped };
});

const start = (await import('../app/api/ai/session/start/route')).POST;
const heartbeat = (await import('../app/api/ai/session/heartbeat/route')).POST;
const end = (await import('../app/api/ai/session/end/route')).POST;

const req = (b: unknown) => new Request('http://x', { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b) }) as any;

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  m.gate.mockResolvedValue({ ok: true, userId: 7 });
  m.settingsFindUnique.mockResolvedValue({ config: { mode: 'shadow', accessSource: 'own_api_key', maxJevCallsPerSession: 42 }, activeUnlockedAt: null });
  m.sessionCreate.mockResolvedValue({});
  m.sessionUpdate.mockResolvedValue({});
});

describe('POST /api/ai/session/end', () => {
  async function newSession() {
    return (await (await start(req({ mode: 'shadow', isPaper: false }))).json()).sessionId as string;
  }

  it('end closes session with reason and resets breaker', async () => {
    const id = await newSession();
    const r = await end(req({ sessionId: id, reason: 'stop_win' }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(m.reset).toHaveBeenCalledWith(id);
    const upd = m.sessionUpdate.mock.calls.find((c) => c[0].data.endReason);
    expect(upd[0].data.endReason).toBe('stop_win');
    expect((await heartbeat(req({ sessionId: id }))).status).toBe(404);
    expect((await end(req({ sessionId: id, reason: 'manual' }))).status).toBe(404);
  });

  it('end 404 for other user, 400 invalid reason', async () => {
    const id = await newSession();
    expect((await end(req({ sessionId: id, reason: 'bogus' }))).status).toBe(400);
    m.gate.mockResolvedValue({ ok: true, userId: 8 });
    expect((await end(req({ sessionId: id, reason: 'manual' }))).status).toBe(404);
    expect(m.reset).not.toHaveBeenCalled();
  });
});
