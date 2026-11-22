// Decisões pré-trade pendentes (memória): o registro completo (state, answers, ação) fica no servidor
// até o cliente informar o resultado em POST /api/ai/decisions. O cliente nunca envia state/answers.
// TTL 10 min. Limite POR USUÁRIO (descarta só as mais antigas do próprio usuário: um usuário não
// consegue expulsar registros de outro) + teto global de segurança (expiradas primeiro).
// Server-only, processo único.

export const PENDING_TTL_MS = 10 * 60_000;
export const PENDING_MAX_PER_USER = 200;
export const PENDING_MAX_SIZE = 50_000;

export interface PendingDecision {
  kind: 'pre_trade';
  userId: number;
  sessionId: string;
  mode: string;
  isPaper: boolean;
  questionsVersion: string;
  model: string;
  state: unknown;
  answers: Record<string, unknown>;
  /** 'approve' | 'veto' | 'fallback' */
  action: string;
  latencyMs: number;
}

export interface PendingDecisionStore {
  put(decisionId: string, rec: PendingDecision): void;
  /** null se inexistente, expirada ou de outro usuário (sem vazar existência). */
  get(decisionId: string, userId: number): PendingDecision | null;
  delete(decisionId: string): void;
  size(): number;
}

export function createPendingDecisionStore(
  opts: { ttlMs?: number; maxPerUser?: number; maxSize?: number; now?: () => number } = {},
): PendingDecisionStore {
  const ttl = opts.ttlMs ?? PENDING_TTL_MS;
  const maxPerUser = opts.maxPerUser ?? PENDING_MAX_PER_USER;
  const max = opts.maxSize ?? PENDING_MAX_SIZE;
  const now = opts.now ?? Date.now;
  // Map preserva ordem de inserção: as mais antigas vêm primeiro (global e por usuário).
  const map = new Map<string, { rec: PendingDecision; at: number }>();
  const byUser = new Map<number, Set<string>>();

  function remove(id: string) {
    const v = map.get(id);
    if (!v) return;
    map.delete(id);
    const ids = byUser.get(v.rec.userId);
    if (ids) {
      ids.delete(id);
      if (ids.size === 0) byUser.delete(v.rec.userId);
    }
  }

  function sweepExpired(t: number) {
    for (const [id, v] of map) {
      if (t - v.at < ttl) break;
      remove(id);
    }
  }

  return {
    put(id, rec) {
      const t = now();
      sweepExpired(t);
      remove(id);
      let ids = byUser.get(rec.userId);
      if (!ids) { ids = new Set(); byUser.set(rec.userId, ids); }
      while (ids.size >= maxPerUser) remove(ids.values().next().value as string);
      map.set(id, { rec, at: t });
      ids.add(id);
      // Rede de segurança global (só atinge após expiradas já varridas).
      while (map.size > max) remove(map.keys().next().value as string);
    },
    get(id, userId) {
      const v = map.get(id);
      if (!v) return null;
      if (now() - v.at >= ttl) { remove(id); return null; }
      return v.rec.userId === userId ? v.rec : null;
    },
    delete: remove,
    size: () => map.size,
  };
}

export const pendingDecisions: PendingDecisionStore = createPendingDecisionStore();
