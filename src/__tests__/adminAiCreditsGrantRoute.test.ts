import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({ admin: vi.fn(), verify: vi.fn(), grant: vi.fn(), findUser: vi.fn() }));
vi.mock('@/app/(withSidebar)/operations/actions', () => ({ verifyAdminToken: m.admin }));
vi.mock('@/app/lib/auth.js', () => ({ verifyToken: m.verify }));
vi.mock('@/server/ai/creditService', () => ({ creditService: { grant: m.grant } }));
vi.mock('@/lib/prisma', () => ({ default: { user: { findUnique: m.findUser } } }));

const { POST } = await import('../app/api/admin/ai/credits/grant/route');
const post = (b: unknown, auth: string | null = 'Bearer tok') =>
  POST(new Request('http://x', { method: 'POST', body: JSON.stringify(b), headers: auth ? { authorization: auth } : {} }) as any);

beforeEach(() => {
  vi.clearAllMocks();
  m.admin.mockResolvedValue(true);
  m.verify.mockReturnValue({ userId: 1 });
  m.findUser.mockResolvedValue({ id: 5 });
  m.grant.mockResolvedValue({ balanceAfterMilli: BigInt(2500) });
});

describe('POST /api/admin/ai/credits/grant', () => {
  it('401 without token', async () => {
    expect((await post({ userId: 5, credits: 1 }, null)).status).toBe(401);
  });
  it('403 for non admin', async () => {
    m.admin.mockResolvedValue(false);
    expect((await post({ userId: 5, credits: 1 })).status).toBe(403);
    expect(m.grant).not.toHaveBeenCalled();
  });
  it('grants milli with admin reference', async () => {
    const res = await post({ userId: 5, credits: 2.5 });
    expect(res.status).toBe(200);
    expect(m.grant).toHaveBeenCalledWith({ userId: 5, amountMilli: BigInt(2500), reference: 'admin:1' });
    expect(await res.json()).toEqual({ userId: 5, balanceMilli: '2500', credits: 2.5 });
  });
  it.each([{ userId: 5, credits: 0 }, { userId: 5, credits: -1 }, { userId: 1.5, credits: 1 }, { userId: 5, credits: 0.0004 }, { userId: 5, credits: 1000001 }, { userId: 5, credits: Infinity }, { userId: 5 }])(
    '400 on %j', async (b) => {
      expect((await post(b)).status).toBe(400);
      expect(m.grant).not.toHaveBeenCalled();
    });
  it('404 for unknown user', async () => {
    m.findUser.mockResolvedValue(null);
    expect((await post({ userId: 5, credits: 1 })).status).toBe(404);
  });
});
