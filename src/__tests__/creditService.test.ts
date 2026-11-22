import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createCreditService, PricingNotFoundError } from '@/server/ai/creditService';

function makePrisma(opts: { balance?: bigint | null; blocked?: boolean; price?: number | null; updateCount?: number } = {}) {
  const state = { balance: opts.balance ?? BigInt(0) };
  const tx: any = {
    userCreditBalance: {
      upsert: vi.fn(async ({ update, create }: any) => {
        state.balance += update ? update.balanceMilli.increment : create.balanceMilli;
        return { balanceMilli: state.balance };
      }),
      updateMany: vi.fn(async ({ data }: any) => {
        if (opts.updateCount === 0) return { count: 0 };
        state.balance -= BigInt(data.balanceMilli.decrement);
        return { count: 1 };
      }),
      findUnique: vi.fn(async () => ({ balanceMilli: state.balance })),
    },
    creditLedger: { create: vi.fn(async (a: any) => a.data) },
  };
  const prisma: any = {
    aiPricing: {
      findUnique: vi.fn(async () => (opts.price === null ? null : { feature: 'f', priceMilli: opts.price ?? 1000 })),
    },
    userCreditBalance: {
      findUnique: vi.fn(async () =>
        opts.balance === null ? null : { balanceMilli: opts.balance ?? BigInt(0), blocked: opts.blocked ?? false },
      ),
    },
    $transaction: vi.fn(async (cb: any) => cb(tx)),
  };
  return { prisma, tx, state };
}

describe('creditService', () => {
  let m: ReturnType<typeof makePrisma>;
  beforeEach(() => { m = makePrisma({ balance: BigInt(5000) }); });

  it('getPriceMilli lê AiPricing', async () => {
    m = makePrisma({ price: 5000 });
    const svc = createCreditService(m.prisma);
    expect(await svc.getPriceMilli('llm_explain')).toBe(5000);
    expect(m.prisma.aiPricing.findUnique).toHaveBeenCalledWith({ where: { feature: 'llm_explain' } });
  });

  it('getPriceMilli lança PricingNotFoundError se feature ausente', async () => {
    m = makePrisma({ price: null });
    await expect(createCreditService(m.prisma).getPriceMilli('x')).rejects.toBeInstanceOf(PricingNotFoundError);
  });

  it('grant soma saldo e cria ledger grant com balanceAfterMilli e reference', async () => {
    m = makePrisma({ balance: BigInt(2000) });
    const r = await createCreditService(m.prisma).grant({ userId: 7, amountMilli: BigInt(3000), reference: 'admin:1' });
    expect(m.tx.userCreditBalance.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 7 },
        update: { balanceMilli: { increment: BigInt(3000) } },
        create: { userId: 7, balanceMilli: BigInt(3000) },
      }),
    );
    expect(m.tx.creditLedger.create).toHaveBeenCalledWith({
      data: { userId: 7, deltaMilli: BigInt(3000), kind: 'grant', reference: 'admin:1', balanceAfterMilli: BigInt(5000) },
    });
    expect(r).toEqual({ balanceAfterMilli: BigInt(5000) });
  });

  it.each([BigInt(0), -BigInt(1)])('grant rejeita amount %s', async (amt) => {
    await expect(createCreditService(m.prisma).grant({ userId: 1, amountMilli: amt, reference: 'r' })).rejects.toThrow();
    expect(m.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('grant rejeita não-bigint (float)', async () => {
    await expect(
      createCreditService(m.prisma).grant({ userId: 1, amountMilli: 1.5 as any, reference: 'r' }),
    ).rejects.toThrow();
  });

  it('debit usa update condicional e cria ledger usage', async () => {
    m = makePrisma({ balance: BigInt(5000), price: 1000 });
    const r = await createCreditService(m.prisma).debit({ userId: 7, feature: 'jev_pre_trade', sessionId: 's1' });
    expect(m.tx.userCreditBalance.updateMany).toHaveBeenCalledWith({
      where: { userId: 7, balanceMilli: { gte: BigInt(1000) }, blocked: false },
      data: { balanceMilli: { decrement: BigInt(1000) } },
    });
    expect(m.tx.creditLedger.create).toHaveBeenCalledWith({
      data: {
        userId: 7, deltaMilli: -BigInt(1000), kind: 'usage', feature: 'jev_pre_trade', reference: 's1', balanceAfterMilli: BigInt(4000),
      },
    });
    expect(r).toEqual({ ok: true, priceMilli: 1000, balanceAfterMilli: BigInt(4000) });
  });

  it('debit sem saldo/bloqueado retorna no_credits sem ledger', async () => {
    m = makePrisma({ balance: BigInt(0), price: 1000, updateCount: 0 });
    const r = await createCreditService(m.prisma).debit({ userId: 7, feature: 'jev_pre_trade', sessionId: 's1' });
    expect(r).toEqual({ ok: false, reason: 'no_credits' });
    expect(m.tx.creditLedger.create).not.toHaveBeenCalled();
  });

  it('debit propaga erro se preço ausente (sem transação)', async () => {
    m = makePrisma({ price: null });
    await expect(
      createCreditService(m.prisma).debit({ userId: 1, feature: 'x', sessionId: 's' }),
    ).rejects.toBeInstanceOf(PricingNotFoundError);
    expect(m.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('getBalance retorna BigInt(0)/false sem linha', async () => {
    m = makePrisma({ balance: null });
    expect(await createCreditService(m.prisma).getBalance(1)).toEqual({ balanceMilli: BigInt(0), blocked: false });
  });

  it('getBalance retorna a linha', async () => {
    m = makePrisma({ balance: BigInt(900), blocked: true });
    expect(await createCreditService(m.prisma).getBalance(1)).toEqual({ balanceMilli: BigInt(900), blocked: true });
  });

  it('hasSufficientBalance: true se saldo >= preço e não bloqueado', async () => {
    m = makePrisma({ balance: BigInt(1000), price: 1000 });
    expect(await createCreditService(m.prisma).hasSufficientBalance(1, 'f')).toBe(true);
  });
  it('hasSufficientBalance: false se saldo menor', async () => {
    m = makePrisma({ balance: BigInt(999), price: 1000 });
    expect(await createCreditService(m.prisma).hasSufficientBalance(1, 'f')).toBe(false);
  });
  it('hasSufficientBalance: false se bloqueado', async () => {
    m = makePrisma({ balance: BigInt(9999), blocked: true, price: 1000 });
    expect(await createCreditService(m.prisma).hasSufficientBalance(1, 'f')).toBe(false);
  });
});
