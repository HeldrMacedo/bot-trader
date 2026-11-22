// Rate limiter token bucket em memória (ARQUITETURA_IA.md 7.1). Server-only.
// Usuário: 3 tokens/s, rajada 5. Global (JEV_GLOBAL_RPS, default 20, rajada = taxa): só system_credits.

export type RateSource = 'system_credits' | 'own_api_key';

export interface RateLimiter {
  /**
   * Atômico: se o bucket global negar, o token do usuário NÃO é consumido.
   * Se o do usuário negar, o global NÃO é consumido.
   */
  allow(args: { userId: number; source: RateSource }): boolean;
  /** Nº de buckets de usuário em memória (diagnóstico/testes). */
  size(): number;
}

interface Bucket { tokens: number; last: number }

export const USER_RATE_PER_SEC = 3;
export const USER_BURST = 5;

export function createRateLimiter(opts: {
  now?: () => number;
  globalRps?: number;
  env?: Record<string, string | undefined>;
} = {}): RateLimiter {
  const now = opts.now ?? Date.now;
  const env = opts.env ?? process.env;
  const parsed = Number(env.JEV_GLOBAL_RPS);
  const globalRps = opts.globalRps ?? (Number.isFinite(parsed) && parsed > 0 ? parsed : 20);

  if (!Number.isFinite(globalRps) || globalRps <= 0) throw new Error('globalRps deve ser > 0');
  const IDLE_EVICT_MS = 60_000;
  let lastEvict = now();

  const users = new Map<number, Bucket>();
  const global: Bucket = { tokens: globalRps, last: now() };

  function refill(b: Bucket, rate: number, burst: number, t: number) {
    const elapsed = Math.max(0, t - b.last) / 1000;
    b.tokens = Math.min(burst, b.tokens + elapsed * rate);
    b.last = t;
  }

  // Descarta buckets cheios e ociosos há > 60s (equivalente a um bucket novo).
  function evictIdle(t: number) {
    if (t - lastEvict < IDLE_EVICT_MS) return;
    lastEvict = t;
    for (const [id, b] of users) {
      if (t - b.last > IDLE_EVICT_MS) users.delete(id); // 60s * 3/s >> burst: já estaria cheio
    }
  }

  return {
    size: () => users.size,
    allow({ userId, source }) {
      const t = now();
      evictIdle(t);
      let u = users.get(userId);
      if (!u) { u = { tokens: USER_BURST, last: t }; users.set(userId, u); }
      refill(u, USER_RATE_PER_SEC, USER_BURST, t);
      if (u.tokens < 1) return false;
      if (source === 'system_credits') {
        refill(global, globalRps, globalRps, t);
        if (global.tokens < 1) return false;
        global.tokens -= 1;
      }
      u.tokens -= 1;
      return true;
    },
  };
}

export const rateLimiter: RateLimiter = createRateLimiter();
