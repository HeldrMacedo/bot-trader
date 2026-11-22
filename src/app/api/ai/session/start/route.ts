// POST /api/ai/session/start — cria AiSession. Config vem de UserAiSettings (servidor é a autoridade).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { requireAiUser } from '@/server/ai/requireAiUser';
import { getSessionRegistry } from '@/server/ai/sessionRegistry';
import { loadAiConfig } from '@/server/ai/aiConfigStore';
import { resolveJevModel } from '@/server/ai/jev/jevClientFactory';
import { parseBody, sweepSessions } from '@/server/ai/routeHelpers';

// mode validado pelo registry (invalid_mode); isPaper obrigatório.
const BodySchema = z.object({ mode: z.string(), isPaper: z.boolean() });

const STATUS: Record<string, number> = { active_not_unlocked: 403, invalid_mode: 400, db_unavailable: 503 };

export async function POST(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  const body = await parseBody(request, BodySchema);
  if (body.ok === false) return body.response;
  await sweepSessions();

  let config;
  try {
    config = await loadAiConfig(prisma, auth.userId);
  } catch {
    return NextResponse.json({ error: 'db_unavailable' }, { status: 503 });
  }

  const res = await getSessionRegistry().start({
    userId: auth.userId,
    mode: body.data.mode as any,
    accessSource: config.accessSource,
    jevModel: resolveJevModel(),
    isPaper: body.data.isPaper,
    config,
  });
  if (res.ok === false) return NextResponse.json({ error: res.error }, { status: STATUS[res.error] ?? 400 });
  return NextResponse.json({ sessionId: res.session.id, config });
}
