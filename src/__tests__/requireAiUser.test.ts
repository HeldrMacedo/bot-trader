import { describe, it, expect, vi } from 'vitest';
import { requireAiUser, AI_MODULE_NAME } from '@/server/ai/requireAiUser';

function req(headers: Record<string, string> = {}) {
  return { headers: new Headers(headers), cookies: { get: (n: string) => (headers['x-cookie'] && n === 'auth_token' ? { value: headers['x-cookie'] } : undefined) } } as any;
}
function deps(o: any = {}) {
  return {
    verifyToken: vi.fn((t: string) => { if (t === 'bad') throw new Error('x'); return { userId: 7 }; }),
    prisma: { userModule: { findFirst: vi.fn(async () => (o.has === false ? null : { id: 1 })) } },
  } as any;
}

describe('requireAiUser', () => {
  it('sem JWT: 401', async () => {
    const r: any = await requireAiUser(req(), deps());
    expect(r.ok).toBe(false);
    expect(r.response.status).toBe(401);
  });
  it('JWT inválido: 401', async () => {
    const r: any = await requireAiUser(req({ authorization: 'Bearer bad' }), deps());
    expect(r.response.status).toBe(401);
  });
  it('sem Module: 403', async () => {
    const d = deps({ has: false });
    const r: any = await requireAiUser(req({ authorization: 'Bearer ok' }), d);
    expect(r.response.status).toBe(403);
    expect(d.prisma.userModule.findFirst).toHaveBeenCalledWith({
      where: { userId: 7, isActive: true, module: { name: AI_MODULE_NAME, isActive: true } },
      select: { id: true },
    });
  });
  it('com Module (Bearer): userId', async () => {
    expect(await requireAiUser(req({ authorization: 'Bearer ok' }), deps())).toEqual({ ok: true, userId: 7 });
  });
  it('com Module (cookie auth_token)', async () => {
    expect(await requireAiUser(req({ 'x-cookie': 'ok' }), deps())).toEqual({ ok: true, userId: 7 });
  });
  it('AI_MODULE_NAME', () => expect(AI_MODULE_NAME).toBe('bear-bot-ai'));
});
