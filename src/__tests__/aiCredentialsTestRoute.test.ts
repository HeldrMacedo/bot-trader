import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FakeJevClient } from '@/server/ai/jev/FakeJevClient';
import { JevRateLimitedError, JevTimeoutError, JevBadRequestError, JevUpstreamError, JevAuthError } from '@/server/ai/jev/JevClient';
import { setJevClientForTests } from '@/server/ai/jev/jevClientFactory';

const m = vi.hoisted(() => ({ findUnique: vi.fn(), gate: vi.fn(), dec: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ default: { userAiCredential: { findUnique: m.findUnique } } }));
vi.mock('@/server/ai/requireAiUser', () => ({ requireAiUser: m.gate }));
vi.mock('@/server/ai/crypto', async (orig) => ({ ...(await orig<any>()), decryptSecret: m.dec }));

const { POST } = await import('../app/api/ai/credentials/test/route');
const post = (b: unknown) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify(b) }) as any);

beforeEach(() => {
  vi.clearAllMocks();
  m.gate.mockResolvedValue({ ok: true, userId: 7 });
  m.findUnique.mockResolvedValue({ ciphertext: 'c', iv: 'i', authTag: 't', keyVersion: 1 });
  m.dec.mockReturnValue('plain-key-123');
});
afterEach(() => setJevClientForTests(null));

describe('POST /api/ai/credentials/test', () => {
  it('ok with fake client; uses fixed model, 3s timeout and decrypted key', async () => {
    const fake = new FakeJevClient();
    setJevClientForTests(fake);
    const res = await post({ provider: 'typesafe' });
    const j = await res.json();
    expect(j.ok).toBe(true);
    expect(typeof j.latencyMs).toBe('number');
    expect(fake.calls[0].timeoutMs).toBe(3000);
    expect(fake.calls[0].model).toBe('jev-1.14.0');
    expect(fake.calls[0].apiKey).toBe('plain-key-123');
    expect(JSON.stringify(j)).not.toContain('plain-key');
  });
  it('gemini 501', async () => {
    const res = await post({ provider: 'gemini' });
    expect(res.status).toBe(501);
    expect((await res.json()).error).toBe('not_implemented');
  });
  it('404 no_key when none stored', async () => {
    m.findUnique.mockResolvedValue(null);
    setJevClientForTests(new FakeJevClient());
    const res = await post({ provider: 'typesafe' });
    expect(res.status).toBe(404);
  });
  it('400 invalid provider', async () => {
    expect((await post({ provider: 'x' })).status).toBe(400);
  });
  it('401 real do TypeSafe (fetch stub) vira invalid_key', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const j = await (await post({ provider: 'typesafe' })).json();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(j).toEqual({ ok: false, error: 'invalid_key' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it.each([
    [new JevAuthError(401), 'invalid_key'],
    [new JevAuthError(403), 'invalid_key'],
    [new JevBadRequestError('x', 400), 'upstream'],
    [new JevRateLimitedError(429), 'rate_limited'],
    [new JevTimeoutError(), 'timeout'],
    [new JevUpstreamError('boom plain-key-123', 500), 'upstream'],
  ])('maps %s to %s', async (err, code) => {
    setJevClientForTests(new FakeJevClient({ error: err as Error }));
    const j = await (await post({ provider: 'typesafe' })).json();
    expect(j).toEqual({ ok: false, error: code });
  });
  it('jev-latest in env falls back to pinned model', async () => {
    vi.stubEnv('JEV_MODEL', 'jev-latest');
    const fake = new FakeJevClient();
    setJevClientForTests(fake);
    await post({ provider: 'typesafe' });
    expect(fake.calls[0].model).toBe('jev-1.14.0');
    vi.unstubAllEnvs();
  });
  it('generic decrypt failure returns ok:false invalid_key', async () => {
    m.dec.mockImplementation(() => { throw new Error('bad tag'); });
    setJevClientForTests(new FakeJevClient());
    const res = await post({ provider: 'typesafe' });
    expect(await res.json()).toEqual({ ok: false, error: 'invalid_key' });
  });
  it('maps decrypt failure to byok_unavailable 503', async () => {
    const { ByokUnavailableError } = await import('@/server/ai/crypto');
    m.dec.mockImplementation(() => { throw new ByokUnavailableError(); });
    const res = await post({ provider: 'typesafe' });
    expect(res.status).toBe(503);
  });
});
