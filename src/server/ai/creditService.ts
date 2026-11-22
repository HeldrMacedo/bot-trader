// Serviço de créditos da IA (ARQUITETURA_IA.md 8.1/8.2). Tudo em milicréditos inteiros (BigInt no banco).
// Server-only: nunca importar de código cliente.

export class PricingNotFoundError extends Error {
  constructor(feature: string) {
    super(`Preço não configurado em AiPricing para a feature "${feature}"`);
    this.name = 'PricingNotFoundError';
  }
}

export type DebitResult =
  | { ok: true; priceMilli: number; balanceAfterMilli: bigint }
  | { ok: false; reason: 'no_credits' };

export interface CreditService {
  /** Lê AiPricing. Lança PricingNotFoundError se a feature não existir. */
  getPriceMilli(feature: string): Promise<number>;
  /** Soma crédito (amountMilli bigint > 0) e grava ledger 'grant'. */
  grant(args: { userId: number; amountMilli: bigint; reference: string }): Promise<{ balanceAfterMilli: bigint }>;
  /** Débito atômico: só debita se saldo >= preço e conta não bloqueada. */
  debit(args: { userId: number; feature: string; sessionId: string }): Promise<DebitResult>;
  getBalance(userId: number): Promise<{ balanceMilli: bigint; blocked: boolean }>;
  /** Checagem de reserva pré-chamada (não debita). False se bloqueado. */
  hasSufficientBalance(userId: number, feature: string): Promise<boolean>;
}

export function createCreditService(prisma: any): CreditService {
  async function getPriceMilli(feature: string): Promise<number> {
    const row = await prisma.aiPricing.findUnique({ where: { feature } });
    if (!row) throw new PricingNotFoundError(feature);
    return row.priceMilli as number;
  }

  async function getBalance(userId: number) {
    const row = await prisma.userCreditBalance.findUnique({ where: { userId } });
    return { balanceMilli: (row?.balanceMilli ?? BigInt(0)) as bigint, blocked: (row?.blocked ?? false) as boolean };
  }

  return {
    getPriceMilli,
    getBalance,

    async grant({ userId, amountMilli, reference }) {
      if (typeof amountMilli !== 'bigint' || amountMilli <= BigInt(0)) {
        throw new Error('amountMilli deve ser bigint inteiro > 0');
      }
      return prisma.$transaction(async (tx: any) => {
        const bal = await tx.userCreditBalance.upsert({
          where: { userId },
          update: { balanceMilli: { increment: amountMilli } },
          create: { userId, balanceMilli: amountMilli },
        });
        const balanceAfterMilli = bal.balanceMilli as bigint;
        await tx.creditLedger.create({
          data: { userId, deltaMilli: amountMilli, kind: 'grant', reference, balanceAfterMilli },
        });
        return { balanceAfterMilli };
      });
    },

    async debit({ userId, feature, sessionId }) {
      const priceMilli = await getPriceMilli(feature);
      const price = BigInt(priceMilli);
      return prisma.$transaction(async (tx: any): Promise<DebitResult> => {
        const res = await tx.userCreditBalance.updateMany({
          where: { userId, balanceMilli: { gte: price }, blocked: false },
          data: { balanceMilli: { decrement: price } },
        });
        if (res.count === 0) return { ok: false, reason: 'no_credits' };
        const row = await tx.userCreditBalance.findUnique({ where: { userId } });
        const balanceAfterMilli = row.balanceMilli as bigint;
        await tx.creditLedger.create({
          data: { userId, deltaMilli: -price, kind: 'usage', feature, reference: sessionId, balanceAfterMilli },
        });
        return { ok: true, priceMilli, balanceAfterMilli };
      });
    },

    async hasSufficientBalance(userId, feature) {
      const [priceMilli, { balanceMilli, blocked }] = await Promise.all([getPriceMilli(feature), getBalance(userId)]);
      return !blocked && balanceMilli >= BigInt(priceMilli);
    },
  };
}

// Instância padrão ligada ao singleton Prisma (import preguiçoso: não conecta ao importar o módulo).
let defaultSvc: CreditService | null = null;
async function getDefault(): Promise<CreditService> {
  if (!defaultSvc) {
    const { default: prisma } = await import('@/lib/prisma');
    defaultSvc = createCreditService(prisma);
  }
  return defaultSvc;
}

export const creditService: CreditService = {
  getPriceMilli: async (f) => (await getDefault()).getPriceMilli(f),
  grant: async (a) => (await getDefault()).grant(a),
  debit: async (a) => (await getDefault()).debit(a),
  getBalance: async (u) => (await getDefault()).getBalance(u),
  hasSufficientBalance: async (u, f) => (await getDefault()).hasSufficientBalance(u, f),
};
