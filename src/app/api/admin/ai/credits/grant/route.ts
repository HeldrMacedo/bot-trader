// POST /api/admin/ai/credits/grant — admin concede créditos (ledger `grant`, reference admin:<id>).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { verifyAdminToken } from '@/app/(withSidebar)/operations/actions';
import { verifyToken } from '@/app/lib/auth.js';
import { creditService } from '@/server/ai/creditService';

const BodySchema = z.object({
  userId: z.number().int().positive(),
  credits: z.number().positive().max(1000000).finite(),
});

export async function POST(request: NextRequest) {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : request.cookies?.get?.('auth_token')?.value ?? '';
  if (!token) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
  if (!(await verifyAdminToken(token))) return NextResponse.json({ error: 'Acesso negado' }, { status: 403 });

  let adminId: number;
  try {
    adminId = Number((verifyToken(token) as any)?.userId);
    if (!Number.isInteger(adminId)) throw new Error('bad');
  } catch {
    return NextResponse.json({ error: 'Token inválido' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const amount = Math.round(parsed.data.credits * 1000);
  if (!(amount > 0)) return NextResponse.json({ error: 'invalid_amount' }, { status: 400 });

  const user = await prisma.user.findUnique({ where: { id: parsed.data.userId }, select: { id: true } });
  if (!user) return NextResponse.json({ error: 'user_not_found' }, { status: 404 });

  const { balanceAfterMilli } = await creditService.grant({
    userId: parsed.data.userId,
    amountMilli: BigInt(amount),
    reference: `admin:${adminId}`,
  });
  return NextResponse.json({
    userId: parsed.data.userId,
    balanceMilli: balanceAfterMilli.toString(),
    credits: Number(balanceAfterMilli) / 1000,
  });
}
