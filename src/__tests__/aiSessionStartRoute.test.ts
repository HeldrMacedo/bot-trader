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

describe('POST /api/ai/session/start', () => {
  it('propagates gate failure', async () => {
    const { NextResponse } = await import('next/server');
    m.gate.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 401 }) });
    expect((await start(req({ mode: 'shadow', isPaper: false }))).status).toBe(401);
  });

  it('creates a session from stored config (server authority) and returns sessionId + config', async () => {
    const res = await start(req({ mode: 'shadow', isPaper: true, config: { accessSource: 'system_credits' } }));
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(j.config.accessSource).toBe('own_api_key');
    expect(j.config.maxJevCallsPerSession).toBe(42);
    const data = m.sessionCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ userId: 7, mode: 'shadow', accessSource: 'own_api_key', jevModel: 'jev-1.14.0', isPaper: true });
    expect(m.sweep).toHaveBeenCalled();
  });

  it('uses defaults when no stored settings', async () => {
    m.settingsFindUnique.mockResolvedValue(null);
    const j = await (await start(req({ mode: 'shadow', isPaper: false }))).json();
    expect(j.config.accessSource).toBe('system_credits');
  });

  it('jevModel comes from resolveJevModel (alias in env ignored)', async () => {
    vi.stubEnv('JEV_MODEL', 'jev-latest');
    await start(req({ mode: 'shadow', isPaper: false }));
    expect(m.sessionCreate.mock.calls[0][0].data.jevModel).toBe('jev-1.14.0');
  });

  it('403 active_not_unlocked', async () => {
    const res = await start(req({ mode: 'active', isPaper: false }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('active_not_unlocked');
  });

  it('400 invalid_body for mode outside shadow|active', async () => {
    const res = await start(req({ mode: 'normal', isPaper: false }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_body');
    expect(m.sessionCreate).not.toHaveBeenCalled();
  });

  it('starts active once unlocked', async () => {
    m.settingsFindUnique.mockResolvedValue({ config: { mode: 'active' }, activeUnlockedAt: new Date() });
    const res = await start(req({ mode: 'active', isPaper: false }));
    expect(res.status).toBe(200);
    expect((await res.json()).sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(m.sessionCreate.mock.calls[0][0].data.mode).toBe('active');
  });

  it('400 invalid_body / invalid_json', async () => {
    expect((await start(req({ mode: 'shadow' }))).status).toBe(400);
    expect((await (await start(req('{nope'))).json()).error).toBe('invalid_json');
  });

  it('503 db_unavailable when settings lookup fails', async () => {
    m.settingsFindUnique.mockRejectedValue(new Error('db'));
    const res = await start(req({ mode: 'shadow', isPaper: false }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('db_unavailable');
  });

  it('503 db_unavailable when session create fails', async () => {
    m.sessionCreate.mockRejectedValue(new Error('db'));
    const res = await start(req({ mode: 'shadow', isPaper: false }));
    expect(res.status).toBe(503);
  });
});
