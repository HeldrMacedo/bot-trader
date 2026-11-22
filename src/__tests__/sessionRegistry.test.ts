import { describe, it, expect, vi } from 'vitest';
import { createSessionRegistry } from '@/server/ai/sessionRegistry';

const cfg = { maxJevCallsPerSession: 2, maxLlmCallsPerSession: 1 };

function setup(opts: { unlocked?: boolean } = {}) {
  let t = 1_000_000;
  const prisma = {
    aiSession: {
      create: vi.fn(async (a: any) => a.data),
      update: vi.fn(async (a: any) => a.data),
    },
    userAiSettings: {
      findUnique: vi.fn(async () =>
        opts.unlocked ? { activeUnlockedAt: new Date(0) } : { activeUnlockedAt: null },
      ),
    },
  };
  let n = 0;
  const reg = createSessionRegistry({ prisma, now: () => t, uuid: () => `uuid-${++n}` });
  return { reg, prisma, advance: (ms: number) => (t += ms) };
}

const base = { userId: 1, mode: 'shadow' as const, accessSource: 'system_credits' as const, jevModel: 'jev-1.14.0', isPaper: true, config: cfg };

describe('sessionRegistry', () => {
  it('start cria sessão com UUID, modo, versão e isPaper', async () => {
    const { reg, prisma } = setup();
    const r = await reg.start(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.session.id).toBe('uuid-1');
    expect(prisma.aiSession.create).toHaveBeenCalledOnce();
    const data = prisma.aiSession.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ id: 'uuid-1', userId: 1, mode: 'shadow', jevModel: 'jev-1.14.0', isPaper: true });
    expect(await reg.get('uuid-1', 1)).toMatchObject({ mode: 'shadow', isPaper: true });
  });

  it('usa randomUUID por padrão', async () => {
    const prisma = { aiSession: { create: vi.fn(async () => ({})), update: vi.fn() }, userAiSettings: { findUnique: vi.fn() } };
    const reg = createSessionRegistry({ prisma, now: () => 0 });
    const r = await reg.start(base);
    expect(r.ok && /^[0-9a-f-]{36}$/.test(r.session.id)).toBe(true);
  });

  it('rejeita mode normal', async () => {
    const { reg, prisma } = setup();
    expect(await reg.start({ ...base, mode: 'normal' as any })).toEqual({ ok: false, error: 'invalid_mode' });
    expect(prisma.aiSession.create).not.toHaveBeenCalled();
  });

  it('rejeita active se não liberado', async () => {
    const { reg } = setup({ unlocked: false });
    expect(await reg.start({ ...base, mode: 'active' })).toEqual({ ok: false, error: 'active_not_unlocked' });
  });

  it('aceita active se liberado', async () => {
    const { reg } = setup({ unlocked: true });
    expect((await reg.start({ ...base, mode: 'active' })).ok).toBe(true);
  });

  it('sessão de outro usuário ou inexistente → null', async () => {
    const { reg } = setup();
    await reg.start(base);
    expect(await reg.get('uuid-1', 2)).toBeNull();
    expect(await reg.get('nope', 1)).toBeNull();
  });

  it('heartbeat atualiza lastSeenAt (memória e DB)', async () => {
    const { reg, prisma, advance } = setup();
    await reg.start(base);
    advance(5 * 60_000);
    expect(await reg.heartbeat('uuid-1', 1)).toBe(true);
    expect(await reg.heartbeat('uuid-1', 2)).toBe(false);
    const e = await reg.get('uuid-1', 1);
    expect(e!.lastSeenAt).toBe(1_000_000 + 5 * 60_000);
    expect(prisma.aiSession.update).toHaveBeenCalled();
    // 5 min + 6 min após heartbeat < 10 min? 6 < 10 ainda viva
    advance(6 * 60_000);
    expect(await reg.get('uuid-1', 1)).not.toBeNull();
  });

  it('reserve respeita caps de forma atômica (concorrência)', async () => {
    const { reg, prisma } = setup();
    await reg.start(base);
    const rs = await Promise.all([1, 2, 3, 4].map(() => reg.reserveJevCall('uuid-1', 1)));
    expect(rs.filter((r) => r.ok).length).toBe(2);
    expect(rs.find((r) => !r.ok)).toEqual({ ok: false, reason: 'session_cap' });
    const e = (await reg.get('uuid-1', 1))!;
    expect(e.jevCalls).toBe(2);
    expect(reg.canCallJev(e)).toBe(false);
    expect(await reg.reserveLlmCall('uuid-1', 1)).toEqual({ ok: true });
    expect(await reg.reserveLlmCall('uuid-1', 1)).toEqual({ ok: false, reason: 'session_cap' });
    const last = prisma.aiSession.update.mock.calls.at(-1)![0].data;
    expect(last).toMatchObject({ llmCalls: 1, jevCalls: 2 });
  });

  it('reserve valida dono, existência e expiração', async () => {
    const { reg, advance } = setup();
    await reg.start(base);
    expect(await reg.reserveJevCall('uuid-1', 2)).toEqual({ ok: false, reason: 'session_not_found' });
    expect(await reg.reserveLlmCall('nope', 1)).toEqual({ ok: false, reason: 'session_not_found' });
    advance(10 * 60_000);
    expect(await reg.reserveJevCall('uuid-1', 1)).toEqual({ ok: false, reason: 'session_not_found' });
  });

  it('addSpent soma bigint e persiste; rejeita não-bigint sem mutar', async () => {
    const { reg, prisma } = setup();
    await reg.start(base);
    expect(await reg.addSpent('uuid-1', BigInt(100))).toBe(true);
    expect(await reg.addSpent('uuid-1', 1.5 as any)).toBe(false);
    expect(await reg.addSpent('uuid-1', BigInt(-1))).toBe(false);
    expect(await reg.addSpent('nope', BigInt(1))).toBe(false);
    expect((await reg.get('uuid-1', 1))!.spentMilli).toBe(BigInt(100));
    expect(prisma.aiSession.update.mock.calls.at(-1)![0].data.spentMilli).toBe(BigInt(100));
  });

  it('start devolve db_unavailable se o banco falhar, sem sessão em memória', async () => {
    const { reg, prisma } = setup();
    prisma.aiSession.create.mockRejectedValueOnce(new Error('db down'));
    expect(await reg.start(base)).toEqual({ ok: false, error: 'db_unavailable' });
    expect(await reg.get('uuid-1', 1)).toBeNull();
    prisma.userAiSettings.findUnique.mockRejectedValueOnce(new Error('db down'));
    expect(await reg.start({ ...base, mode: 'active' })).toEqual({ ok: false, error: 'db_unavailable' });
  });

  it('end encerra com motivo; get passa a null', async () => {
    const { reg, prisma } = setup();
    await reg.start(base);
    expect(await reg.end('uuid-1', 2, 'manual')).toBe(false);
    expect(await reg.end('uuid-1', 1, 'stop_win')).toBe(true);
    expect(await reg.get('uuid-1', 1)).toBeNull();
    const data = prisma.aiSession.update.mock.calls.at(-1)![0].data;
    expect(data.endReason).toBe('stop_win');
    expect(data.endedAt).toBeInstanceOf(Date);
  });

  it('sweepExpired encerra sessões sem heartbeat há 10 min (timeout)', async () => {
    const { reg, prisma, advance } = setup();
    await reg.start(base);
    advance(9 * 60_000);
    expect(await reg.sweepExpired()).toBe(0);
    advance(60_000);
    expect(await reg.sweepExpired()).toBe(1);
    expect(prisma.aiSession.update.mock.calls.at(-1)![0].data.endReason).toBe('timeout');
    expect(await reg.get('uuid-1', 1)).toBeNull();
  });

  it('get trata expirada como encerrada (lazy) e persiste timeout', async () => {
    const { reg, prisma, advance } = setup();
    await reg.start(base);
    advance(10 * 60_000);
    expect(await reg.get('uuid-1', 1)).toBeNull();
    expect(prisma.aiSession.update.mock.calls.at(-1)![0].data.endReason).toBe('timeout');
  });
});
