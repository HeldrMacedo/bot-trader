// POST /api/ai/session/end — encerra a sessão e zera o circuit breaker dela.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAiUser } from '@/server/ai/requireAiUser';
import { getSessionRegistry } from '@/server/ai/sessionRegistry';
import { circuitBreaker } from '@/server/ai/circuitBreaker';
import { parseBody, sweepSessions } from '@/server/ai/routeHelpers';

const BodySchema = z.object({
  sessionId: z.string().min(1).max(36),
  reason: z.enum(['stop_win', 'stop_loss', 'manual', 'timeout', 'circuit']),
});

export async function POST(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  const body = await parseBody(request, BodySchema);
  if (body.ok === false) return body.response;
  await sweepSessions();
  const { sessionId, reason } = body.data;
  const ok = await getSessionRegistry().end(sessionId, auth.userId, reason);
  if (!ok) return NextResponse.json({ error: 'session_not_found' }, { status: 404 });
  circuitBreaker.reset(sessionId);
  return NextResponse.json({ ok: true });
}
