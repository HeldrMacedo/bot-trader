// POST /api/ai/session/heartbeat — mantém a sessão viva (expira após 10 min sem heartbeat).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAiUser } from '@/server/ai/requireAiUser';
import { getSessionRegistry } from '@/server/ai/sessionRegistry';
import { parseBody, sweepSessions } from '@/server/ai/routeHelpers';

const BodySchema = z.object({ sessionId: z.string().min(1).max(36) });

export async function POST(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  const body = await parseBody(request, BodySchema);
  if (body.ok === false) return body.response;
  await sweepSessions();
  const ok = await getSessionRegistry().heartbeat(body.data.sessionId, auth.userId);
  if (!ok) return NextResponse.json({ error: 'session_not_found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
