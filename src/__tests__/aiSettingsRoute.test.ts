import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({ findUnique: vi.fn(), upsert: vi.fn(), gate: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ default: { userAiSettings: { findUnique: m.findUnique, upsert: m.upsert } } }));
vi.mock('@/server/ai/requireAiUser', () => ({ requireAiUser: m.gate }));

const { GET, PUT } = await import('../app/api/ai/settings/route');
const put = (b: unknown) => PUT(new Request('http://x/api/ai/settings', { method: 'PUT', body: JSON.stringify(b) }) as any);

beforeEach(() => {
  vi.clearAllMocks();
  m.gate.mockResolvedValue({ ok: true, userId: 7 });
  m.findUnique.mockResolvedValue(null);
  m.upsert.mockImplementation(async ({ create }: any) => ({ config: create.config, activeUnlockedAt: null }));
});

describe('/api/ai/settings', () => {
  it('returns gate response when unauthorized', async () => {
    const { NextResponse } = await import('next/server');
    m.gate.mockResolvedValue({ ok: false, response: NextResponse.json({ error: 'x' }, { status: 401 }) });
    expect((await GET(new Request('http://x') as any)).status).toBe(401);
  });
  it('GET returns defaults without row', async () => {
    const res = await GET(new Request('http://x') as any);
    const j = await res.json();
    expect(res.status).toBe(200);
    expect(j.config.mode).toBe('normal');
    expect(j.activeUnlocked).toBe(false);
  });
  it('GET reports activeUnlocked', async () => {
    m.findUnique.mockResolvedValue({ config: { mode: 'shadow' }, activeUnlockedAt: new Date() });
    const j = await (await GET(new Request('http://x') as any)).json();
    expect(j.activeUnlocked).toBe(true);
    expect(j.config.mode).toBe('shadow');
  });
  it('PUT upserts valid config', async () => {
    const res = await put({ mode: 'shadow' });
    expect(res.status).toBe(200);
    expect(m.upsert.mock.calls[0][0].where).toEqual({ userId: 7 });
    expect((await res.json()).config.mode).toBe('shadow');
  });
  it('PUT 400 with issues on invalid', async () => {
    const res = await put({ maxRiskScore: 99 });
    expect(res.status).toBe(400);
    expect((await res.json()).issues.length).toBeGreaterThan(0);
    expect(m.upsert).not.toHaveBeenCalled();
  });
  it('PUT 400 on invalid JSON', async () => {
    const res = await PUT(new Request('http://x', { method: 'PUT', body: '{' }) as any);
    expect(res.status).toBe(400);
  });
  it('PUT 403 active without unlock', async () => {
    const res = await put({ mode: 'active' });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('active_not_unlocked');
  });
  it('PUT allows active when unlocked', async () => {
    m.findUnique.mockResolvedValue({ activeUnlockedAt: new Date() });
    expect((await put({ mode: 'active' })).status).toBe(200);
  });
  it.each([{ apiKey: 'a' }, { nested: { Token: 'a' } }, { list: [{ mySecret: 1 }] }, { KEY: 'z' }])(
    'PUT 400 on secret-like key %j', async (b) => {
      const res = await put(b);
      expect(res.status).toBe(400);
      expect(m.upsert).not.toHaveBeenCalled();
    });
});
