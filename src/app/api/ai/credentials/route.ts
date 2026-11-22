// POST/GET/DELETE /api/ai/credentials — BYOK. Nunca devolve a chave, só hasKey/last4/byokAvailable.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { requireAiUser } from '@/server/ai/requireAiUser';
import { isByokAvailable, encryptSecret } from '@/server/ai/crypto';

const PROVIDERS = ['typesafe', 'gemini'] as const;
const ProviderSchema = z.enum(PROVIDERS);
const BodySchema = z.object({ provider: ProviderSchema, apiKey: z.string().trim().min(1).max(512) });

export async function GET(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  const rows = await prisma.userAiCredential.findMany({
    where: { userId: auth.userId },
    select: { provider: true, last4: true },
  });
  const credentials = PROVIDERS.map((provider) => {
    const row = rows.find((r: any) => r.provider === provider);
    return { provider, hasKey: !!row, last4: row ? row.last4 : null };
  });
  return NextResponse.json({ byokAvailable: isByokAvailable(), credentials });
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
  if (!isByokAvailable()) return NextResponse.json({ error: 'byok_unavailable' }, { status: 503 });
  const { provider, apiKey } = parsed.data;
  const enc = encryptSecret(apiKey);
  const data = {
    ciphertext: enc.ciphertext, iv: enc.iv, authTag: enc.authTag, keyVersion: enc.keyVersion, last4: enc.last4,
  };
  await prisma.userAiCredential.upsert({
    where: { userId_provider: { userId: auth.userId, provider } },
    create: { userId: auth.userId, provider, ...data },
    update: data,
  });
  return NextResponse.json({ provider, hasKey: true, last4: enc.last4 });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  const provider = ProviderSchema.safeParse(new URL(request.url).searchParams.get('provider'));
  if (!provider.success) return NextResponse.json({ error: 'invalid_provider' }, { status: 400 });
  await prisma.userAiCredential.deleteMany({ where: { userId: auth.userId, provider: provider.data } });
  return NextResponse.json({ provider: provider.data, hasKey: false, last4: null });
}
