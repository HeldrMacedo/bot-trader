// Resolve a chave de API da IA: BYOK (chave do usuário) ou créditos (chave do sistema). Nunca loga chaves.
import { isByokAvailable, decryptSecret, ByokUnavailableError } from './crypto';
import { creditService } from './creditService';

export type AiProvider = 'typesafe' | 'gemini';
export type AiAccessSource = 'own_api_key' | 'system_credits';

export type ResolveResult =
  | { ok: true; apiKey: string; source: AiAccessSource; chargeable: boolean }
  | { ok: false; reason: 'invalid_key' | 'byok_unavailable' | 'no_credits' | 'system_key_missing' };

export interface ResolveDeps {
  prisma?: any;
  creditService?: Pick<typeof creditService, 'getBalance' | 'hasSufficientBalance'>;
  env?: Record<string, string | undefined>;
  isByokAvailable?: () => boolean;
  decryptSecret?: typeof decryptSecret;
}

const SYSTEM_KEY_ENV: Record<AiProvider, string> = { typesafe: 'TYPESAFE_API_KEY', gemini: 'GEMINI_API_KEY' };

async function defaultPrisma() {
  return (await import('@/lib/prisma')).default;
}

export async function resolveAiCredentials(
  args: { userId: number; accessSource: AiAccessSource; provider: AiProvider; feature: string },
  deps: ResolveDeps = {},
): Promise<ResolveResult> {
  const { userId, accessSource, provider, feature } = args;

  if (accessSource === 'own_api_key') {
    if (!(deps.isByokAvailable ?? isByokAvailable)()) return { ok: false, reason: 'byok_unavailable' };
    const prisma = deps.prisma ?? (await defaultPrisma());
    const row = await prisma.userAiCredential.findUnique({ where: { userId_provider: { userId, provider } } });
    if (!row) return { ok: false, reason: 'invalid_key' };
    try {
      const apiKey = (deps.decryptSecret ?? decryptSecret)({
        ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag, keyVersion: row.keyVersion,
      });
      return { ok: true, apiKey, source: 'own_api_key', chargeable: false };
    } catch (e) {
      if (e instanceof ByokUnavailableError) return { ok: false, reason: 'byok_unavailable' };
      return { ok: false, reason: 'invalid_key' };
    }
  }

  const cs = deps.creditService ?? creditService;
  const { blocked } = await cs.getBalance(userId);
  if (blocked || !(await cs.hasSufficientBalance(userId, feature))) return { ok: false, reason: 'no_credits' };
  const apiKey = (deps.env ?? process.env)[SYSTEM_KEY_ENV[provider]];
  if (!apiKey) return { ok: false, reason: 'system_key_missing' };
  return { ok: true, apiKey, source: 'system_credits', chargeable: true };
}
