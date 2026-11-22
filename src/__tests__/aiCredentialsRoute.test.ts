import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  findMany: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn(), gate: vi.fn(), byok: vi.fn(), enc: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  default: { userAiCredential: { findMany: m.findMany, upsert: m.upsert, deleteMany: m.deleteMany } },
}));
vi.mock('@/server/ai/requireAiUser', () => ({ requireAiUser: m.gate }));
vi.mock('@/server/ai/crypto', async (orig) => ({
  ...(await orig<any>()),
  isByokAvailable: m.byok,
  encryptSecret: m.enc,
  last4Of: (s: string) => s.slice(-4),
}));

const { GET, POST, DELETE } = await import('../app/api/ai/credentials/route');
const post = (b: unknown) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify(b) }) as any);

beforeEach(() => {
  vi.clearAllMocks();
  m.gate.mockResolvedValue({ ok: true, userId: 7 });
  m.byok.mockReturnValue(true);
  m.enc.mockReturnValue({ ciphertext: 'c', iv: 'i', authTag: 't', keyVersion: 1, last4: 'WXYZ' });
  m.upsert.mockResolvedValue({});
});

describe('/api/ai/credentials', () => {
  it('GET returns only hasKey/last4/byokAvailable', async () => {
    m.findMany.mockResolvedValue([{ provider: 'typesafe', last4: 'abcd', ciphertext: 'SECRET', iv: 'x', authTag: 'y' }]);
    const res = await GET(new Request('http://x') as any);
    const j = await res.json();
    expect(j).toEqual({
      byokAvailable: true,
      credentials: [
        { provider: 'typesafe', hasKey: true, last4: 'abcd' },
        { provider: 'gemini', hasKey: false, last4: null },
      ],
    });
    expect(JSON.stringify(j)).not.toContain('SECRET');
  });
  it('POST 503 when byok unavailable', async () => {
    m.byok.mockReturnValue(false);
    const res = await post({ provider: 'typesafe', apiKey: 'k-1234567890' });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('byok_unavailable');
  });
  it('POST 400 invalid provider/apiKey', async () => {
    expect((await post({ provider: 'x', apiKey: 'abc' })).status).toBe(400);
    expect((await post({ provider: 'typesafe', apiKey: '' })).status).toBe(400);
  });
  it('POST encrypts and upserts, responds without key', async () => {
    const res = await post({ provider: 'typesafe', apiKey: 'sk-secret-WXYZ' });
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j).toEqual({ provider: 'typesafe', hasKey: true, last4: 'WXYZ' });
    expect(m.enc).toHaveBeenCalledWith('sk-secret-WXYZ');
    const arg = m.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ userId_provider: { userId: 7, provider: 'typesafe' } });
    expect(JSON.stringify(arg)).not.toContain('sk-secret');
  });
  it('DELETE removes by provider', async () => {
    const res = await DELETE(new Request('http://x/api/ai/credentials?provider=gemini') as any);
    expect(res.status).toBe(200);
    expect(m.deleteMany).toHaveBeenCalledWith({ where: { userId: 7, provider: 'gemini' } });
  });
  it('DELETE 400 invalid provider', async () => {
    expect((await DELETE(new Request('http://x/api/ai/credentials?provider=zzz') as any)).status).toBe(400);
  });
});
