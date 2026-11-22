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
  | { ok: false; error: 'active_not_unlocked' | 'invalid_mode' | 'db_unavailable' };

export type ReserveResult = { ok: true } | { ok: false; reason: 'session_not_found' | 'session_cap' };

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
  /**
   * Reserva atômica: checagens e incremento em memória ocorrem de forma síncrona (antes de qualquer await),
   * então chamadas concorrentes nunca excedem o cap. Chamada reservada que falha a montante continua contando.
   */
  reserveJevCall(sessionId: string, userId: number): Promise<ReserveResult>;
  reserveLlmCall(sessionId: string, userId: number): Promise<ReserveResult>;
  /** Soma gasto (bigint >= 0) — só após débito bem-sucedido. false se inválido/inexistente. */
  addSpent(sessionId: string, priceMilli: bigint): Promise<boolean>;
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

  async function persistCounters(e: SessionEntry) {
    try {
      await prisma.aiSession.update({
        where: { id: e.id },
        data: { jevCalls: e.jevCalls, llmCalls: e.llmCalls, spentMilli: e.spentMilli },
      });
    } catch { /* best-effort */ }
  }

  // Sem await antes das checagens/incremento: atômico no event loop.
  async function reserve(sessionId: string, userId: number, field: 'jevCalls' | 'llmCalls'): Promise<ReserveResult> {
    const e = sessions.get(sessionId);
    if (!e || e.userId !== userId) return { ok: false, reason: 'session_not_found' };
    if (isExpired(e)) { await finish(e, 'timeout'); return { ok: false, reason: 'session_not_found' }; }
    const cap = field === 'jevCalls' ? e.maxJevCalls : e.maxLlmCalls;
    if (e[field] >= cap) return { ok: false, reason: 'session_cap' };
    e[field] += 1;
    await persistCounters(e);
    return { ok: true };
  }

  return {
    async start({ userId, mode, accessSource, jevModel, isPaper, config }) {
      if (mode !== 'shadow' && mode !== 'active') return { ok: false, error: 'invalid_mode' };
      if (mode === 'active') {
        let s: any;
        try {
          s = await prisma.userAiSettings.findUnique({ where: { userId } });
        } catch {
          return { ok: false, error: 'db_unavailable' };
        }
        if (!s?.activeUnlockedAt) return { ok: false, error: 'active_not_unlocked' };
      }
      const t = now();
      const entry: SessionEntry = {
        id: uuid(), userId, mode, accessSource, jevModel, isPaper,
        jevCalls: 0, llmCalls: 0, spentMilli: BigInt(0), startedAt: t, lastSeenAt: t,
        maxJevCalls: config.maxJevCallsPerSession, maxLlmCalls: config.maxLlmCallsPerSession,
      };
      // Fail-closed: sem linha no banco não há sessão (cliente cai no fallback).
      try {
        await prisma.aiSession.create({
          data: {
            id: entry.id, userId, mode, accessSource, jevModel, isPaper,
            startedAt: new Date(t), lastSeenAt: new Date(t),
          },
        });
      } catch {
        return { ok: false, error: 'db_unavailable' };
      }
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

    reserveJevCall: (id, userId) => reserve(id, userId, 'jevCalls'),
    reserveLlmCall: (id, userId) => reserve(id, userId, 'llmCalls'),
    async addSpent(sessionId, priceMilli) {
      const e = sessions.get(sessionId);
      if (!e || typeof priceMilli !== 'bigint' || priceMilli < BigInt(0)) return false;
      e.spentMilli += priceMilli;
      await persistCounters(e);
      return true;
    },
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
