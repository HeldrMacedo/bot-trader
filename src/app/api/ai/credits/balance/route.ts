// GET /api/ai/credits/balance[?sessionId=] — saldo em créditos (milli/1000) e consumo da sessão.
import { NextRequest, NextResponse } from 'next/server';
import { requireAiUser } from '@/server/ai/requireAiUser';
import { creditService } from '@/server/ai/creditService';
import { getSessionRegistry } from '@/server/ai/sessionRegistry';

export async function GET(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  const { balanceMilli, blocked } = await creditService.getBalance(auth.userId);
  const body: Record<string, unknown> = {
    credits: Number(balanceMilli) / 1000,
    balanceMilli: balanceMilli.toString(),
    blocked,
  };
  const sessionId = new URL(request.url).searchParams.get('sessionId');
  if (sessionId) {
    const s = await getSessionRegistry().get(sessionId, auth.userId);
    if (s) {
      body.session = { jevCalls: s.jevCalls, llmCalls: s.llmCalls, spentMilli: s.spentMilli.toString() };
    }
  }
  return NextResponse.json(body);
}
