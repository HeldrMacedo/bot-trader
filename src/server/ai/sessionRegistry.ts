// Registro de sessões de IA: memória + persistência Prisma (ARQUITETURA_IA.md 7.4, 8.1). Server-only.
import { randomUUID } from 'crypto';

export const SESSION_TIMEOUT_MS = 10 * 60_000;

export type AiSessionMode = 'shadow' | 'active';
export type AiEndReason = 'stop_win' | 'stop_loss' | 'manual' | 'timeout' | 'circuit';

export interface SessionCaps { maxJevCallsPerSession: number; maxLlmCallsPerSession: number }

export interface SessionEntry {
  id: string;
  userId: number;
  mode: AiSessionMode;
  accessSource: string;
  jevModel: string;
  isPaper: boolean;
  jevCalls: number;
  llmCalls: number;
  spentMilli: bigint;
  startedAt: number;
  lastSeenAt: number;
  maxJevCalls: number;
  maxLlmCalls: number;
}

export type StartResult =
  | { ok: true; session: SessionEntry }
  | { ok: false; error: 'active_not_unlocked' | 'invalid_mode' };

export interface StartArgs {
  userId: number;
  mode: AiSessionMode;
  accessSource: string;
  jevModel: string;
  isPaper: boolean;
  config: SessionCaps;
}

export interface SessionRegistry {
  start(args: StartArgs): Promise<StartResult>;
  /** null se inexistente, encerrada, expirada ou de outro usuário (sem vazar existência). */
  get(sessionId: string, userId: number): Promise<SessionEntry | null>;
  heartbeat(sessionId: string, userId: number): Promise<boolean>;
  incrementJevCalls(sessionId: string, spentMilli?: number | bigint): Promise<SessionEntry | null>;
  incrementLlmCalls(sessionId: string, spentMilli?: number | bigint): Promise<SessionEntry | null>;
  canCallJev(entry: SessionEntry): boolean;
  canCallLlm(entry: SessionEntry): boolean;
  end(sessionId: string, userId: number, reason: AiEndReason): Promise<boolean>;
  /** Encerra (timeout) sessões sem heartbeat há >= 10 min. Retorna quantas. */
  sweepExpired(): Promise<number>;
}

export function createSessionRegistry(deps: {
  prisma: any;
  now?: () => number;
  uuid?: () => string;
}): SessionRegistry {
  const { prisma } = deps;
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? randomUUID;
  const sessions = new Map<string, SessionEntry>();

  const isExpired = (e: SessionEntry) => now() - e.lastSeenAt >= SESSION_TIMEOUT_MS;

  async function finish(e: SessionEntry, reason: AiEndReason) {
    sessions.delete(e.id);
    try {
      await prisma.aiSession.update({
        where: { id: e.id },
        data: {
          endedAt: new Date(now()), endReason: reason,
          jevCalls: e.jevCalls, llmCalls: e.llmCalls, spentMilli: e.spentMilli,
          lastSeenAt: new Date(e.lastSeenAt),
        },
      });
    } catch { /* persistência best-effort: nunca bloqueia o bot */ }
  }

  async function live(sessionId: string, userId: number): Promise<SessionEntry | null> {
    const e = sessions.get(sessionId);
    if (!e || e.userId !== userId) return null;
    if (isExpired(e)) { await finish(e, 'timeout'); return null; }
    return e;
  }

  async function increment(sessionId: string, field: 'jevCalls' | 'llmCalls', spent?: number | bigint) {
    const e = sessions.get(sessionId);
    if (!e) return null;
    e[field] += 1;
    if (spent !== undefined) e.spentMilli += BigInt(spent);
    try {
      await prisma.aiSession.update({
        where: { id: e.id },
        data: { jevCalls: e.jevCalls, llmCalls: e.llmCalls, spentMilli: e.spentMilli },
      });
    } catch { /* best-effort */ }
    return e;
  }

  return {
    async start({ userId, mode, accessSource, jevModel, isPaper, config }) {
      if (mode !== 'shadow' && mode !== 'active') return { ok: false, error: 'invalid_mode' };
      if (mode === 'active') {
        const s = await prisma.userAiSettings.findUnique({ where: { userId } });
        if (!s?.activeUnlockedAt) return { ok: false, error: 'active_not_unlocked' };
      }
      const t = now();
      const entry: SessionEntry = {
        id: uuid(), userId, mode, accessSource, jevModel, isPaper,
        jevCalls: 0, llmCalls: 0, spentMilli: BigInt(0), startedAt: t, lastSeenAt: t,
        maxJevCalls: config.maxJevCallsPerSession, maxLlmCalls: config.maxLlmCallsPerSession,
      };
      await prisma.aiSession.create({
        data: {
          id: entry.id, userId, mode, accessSource, jevModel, isPaper,
          startedAt: new Date(t), lastSeenAt: new Date(t),
        },
      });
      sessions.set(entry.id, entry);
      return { ok: true, session: entry };
    },

    get: live,

    async heartbeat(sessionId, userId) {
      const e = await live(sessionId, userId);
      if (!e) return false;
      e.lastSeenAt = now();
      try {
        await prisma.aiSession.update({ where: { id: e.id }, data: { lastSeenAt: new Date(e.lastSeenAt) } });
      } catch { /* best-effort */ }
      return true;
    },

    incrementJevCalls: (id, spent) => increment(id, 'jevCalls', spent),
    incrementLlmCalls: (id, spent) => increment(id, 'llmCalls', spent),
    canCallJev: (e) => e.jevCalls < e.maxJevCalls,
    canCallLlm: (e) => e.llmCalls < e.maxLlmCalls,

    async end(sessionId, userId, reason) {
      const e = sessions.get(sessionId);
      if (!e || e.userId !== userId) return false;
      await finish(e, reason);
      return true;
    },

    async sweepExpired() {
      let n = 0;
      for (const e of [...sessions.values()]) {
        if (isExpired(e)) { await finish(e, 'timeout'); n++; }
      }
      return n;
    },
  };
}

// Singleton para rotas. Prisma carregado sob demanda (evita conectar ao importar o módulo).
let _singleton: SessionRegistry | null = null;
export function getSessionRegistry(): SessionRegistry {
  if (!_singleton) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const prisma = require('@/lib/prisma').default;
    _singleton = createSessionRegistry({ prisma });
  }
  return _singleton;
}
