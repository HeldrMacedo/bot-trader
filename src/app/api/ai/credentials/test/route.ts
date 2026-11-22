// POST /api/ai/credentials/test — chamada mínima ao provider com a chave armazenada.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { requireAiUser } from '@/server/ai/requireAiUser';
import { decryptSecret, ByokUnavailableError } from '@/server/ai/crypto';
import { getJevClient } from '@/server/ai/jev/jevClientFactory';
import {
  JevTimeoutError, JevRateLimitedError, JevBadRequestError,
} from '@/server/ai/jev/JevClient';

const BodySchema = z.object({ provider: z.enum(['typesafe', 'gemini']) });

function errorCode(e: unknown): 'invalid_key' | 'rate_limited' | 'timeout' | 'upstream' {
  if (e instanceof JevTimeoutError) return 'timeout';
  if (e instanceof JevRateLimitedError) return 'rate_limited';
  if (e instanceof JevBadRequestError && (e.status === 401 || e.status === 403)) return 'invalid_key';
  return 'upstream';
}

export async function POST(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  const { provider } = parsed.data;
  if (provider === 'gemini') return NextResponse.json({ error: 'not_implemented' }, { status: 501 });

  const row = await prisma.userAiCredential.findUnique({
    where: { userId_provider: { userId: auth.userId, provider } },
  });
  if (!row) return NextResponse.json({ error: 'no_key' }, { status: 404 });

  let apiKey: string;
  try {
    apiKey = decryptSecret(row);
  } catch (e) {
    if (e instanceof ByokUnavailableError) return NextResponse.json({ error: 'byok_unavailable' }, { status: 503 });
    return NextResponse.json({ ok: false, error: 'invalid_key' });
  }

  const started = Date.now();
  try {
    const r = await getJevClient().infer({
      model: process.env.JEV_MODEL || 'jev-1.14.0',
      state: { ping: true },
      questions: { ping: { type: 'noul', instructions: 'A conexão está funcionando?' } },
      timeoutMs: 3000,
      apiKey,
      retries: 0,
    });
    return NextResponse.json({ ok: true, latencyMs: r.latencyMs ?? Date.now() - started });
  } catch (e) {
    return NextResponse.json({ ok: false, error: errorCode(e) });
  }
}
