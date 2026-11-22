// GET/PUT /api/ai/settings — configuração de IA do usuário (nunca contém segredos).
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireAiUser } from '@/server/ai/requireAiUser';
import { BearBot2AiConfigSchema } from '@/app/services/ai/shared/aiConfig.schema';

const SECRET_KEY = /(apikey|key|token|secret)/i;

function hasSecretKey(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(hasSecretKey);
  if (v && typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>).some(([k, x]) => SECRET_KEY.test(k) || hasSecretKey(x));
  }
  return false;
}

export async function GET(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  const row = await prisma.userAiSettings.findUnique({ where: { userId: auth.userId } });
  const parsed = BearBot2AiConfigSchema.safeParse(row?.config ?? {});
  const config = parsed.success ? parsed.data : BearBot2AiConfigSchema.parse({});
  return NextResponse.json({ config, activeUnlocked: !!row?.activeUnlockedAt });
}

export async function PUT(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  if (hasSecretKey(body)) return NextResponse.json({ error: 'secrets_not_allowed' }, { status: 400 });
  const parsed = BearBot2AiConfigSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid_config', issues: parsed.error.issues }, { status: 400 });
  }
  const config = parsed.data;
  const existing = await prisma.userAiSettings.findUnique({ where: { userId: auth.userId } });
  if (config.mode === 'active' && !existing?.activeUnlockedAt) {
    return NextResponse.json({ error: 'active_not_unlocked' }, { status: 403 });
  }
  const row = await prisma.userAiSettings.upsert({
    where: { userId: auth.userId },
    create: { userId: auth.userId, config },
    update: { config },
  });
  return NextResponse.json({ config, activeUnlocked: !!(row?.activeUnlockedAt ?? existing?.activeUnlockedAt) });
}
