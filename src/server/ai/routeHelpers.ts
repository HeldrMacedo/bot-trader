// Utilitários das rotas /api/ai (server-only).
import { NextResponse } from 'next/server';
import type { z } from 'zod';
import { getSessionRegistry } from './sessionRegistry';

/** Lê e valida o body JSON. Falha -> resposta 400 (invalid_json | invalid_body). */
export async function parseBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: NextResponse.json({ error: 'invalid_json' }, { status: 400 }) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, response: NextResponse.json({ error: 'invalid_body', issues: parsed.error.issues }, { status: 400 }) };
  }
  return { ok: true, data: parsed.data };
}

/** Varredura preguiçosa de sessões expiradas (sem agendador). Nunca lança. */
export async function sweepSessions(): Promise<void> {
  try {
    await getSessionRegistry().sweepExpired();
  } catch { /* best-effort */ }
}
