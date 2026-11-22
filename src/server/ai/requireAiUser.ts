// Gate das rotas /api/ai: JWT (mesmo esquema do projeto: verifyToken de src/app/lib/auth.js, HS256)
// + Module `bear-bot-ai` ativo para o usuário (UserModule.isActive e Module.isActive).
// Token: header `Authorization: Bearer` (padrão das rotas /api) ou cookie HttpOnly `auth_token`.
// Admin: o gate de módulos existente (useModuleAccess / /api/user-modules) não tem bypass para admin,
// então aqui também não há; admin precisa do Module atribuído.
import { NextResponse } from 'next/server';
import { verifyToken } from '@/app/lib/auth.js';

export const AI_MODULE_NAME = 'bear-bot-ai';

export type RequireAiUserResult = { ok: true; userId: number } | { ok: false; response: NextResponse };

export interface RequireAiUserDeps {
  verifyToken?: (token: string) => any;
  prisma?: any;
}

function extractToken(request: any): string {
  const auth: string = request.headers?.get?.('authorization') ?? '';
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  return request.cookies?.get?.('auth_token')?.value ?? '';
}

export async function requireAiUser(request: any, deps: RequireAiUserDeps = {}): Promise<RequireAiUserResult> {
  const unauthorized = (msg: string): RequireAiUserResult => ({
    ok: false,
    response: NextResponse.json({ error: msg }, { status: 401 }),
  });

  const token = extractToken(request);
  if (!token) return unauthorized('Não autorizado');

  let userId: number;
  try {
    const decoded = (deps.verifyToken ?? verifyToken)(token);
    userId = Number(decoded?.userId);
    if (!Number.isInteger(userId)) return unauthorized('Token inválido ou expirado');
  } catch {
    return unauthorized('Token inválido ou expirado');
  }

  const prisma = deps.prisma ?? (await import('@/lib/prisma')).default;
  const um = await prisma.userModule.findFirst({
    where: { userId, isActive: true, module: { name: AI_MODULE_NAME, isActive: true } },
    select: { id: true },
  });
  if (!um) return { ok: false, response: NextResponse.json({ error: 'Módulo de IA não habilitado' }, { status: 403 }) };
  return { ok: true, userId };
}
