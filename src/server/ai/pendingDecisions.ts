// Decisões pré-trade pendentes (memória): o registro completo (state, answers, ação) fica no servidor
// até o cliente informar o resultado em POST /api/ai/decisions. O cliente nunca envia state/answers.
// TTL 10 min, tamanho limitado (descarta as mais antigas). Server-only, processo único.

export const PENDING_TTL_MS = 10 * 60_000;
export const PENDING_MAX_SIZE = 5000;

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

export function createPendingDecisionStore(opts: { ttlMs?: number; maxSize?: number; now?: () => number } = {}): PendingDecisionStore {
  const ttl = opts.ttlMs ?? PENDING_TTL_MS;
  const max = opts.maxSize ?? PENDING_MAX_SIZE;
  const now = opts.now ?? Date.now;
  const map = new Map<string, { rec: PendingDecision; at: number }>();

  function sweep(t: number) {
    // Map preserva ordem de inserção: as mais antigas vêm primeiro.
    for (const [id, v] of map) {
      if (t - v.at < ttl) break;
      map.delete(id);
    }
  }

  return {
    put(id, rec) {
      const t = now();
      sweep(t);
      map.delete(id);
      map.set(id, { rec, at: t });
      while (map.size > max) map.delete(map.keys().next().value as string);
    },
    get(id, userId) {
      const v = map.get(id);
      if (!v) return null;
      if (now() - v.at >= ttl) { map.delete(id); return null; }
      return v.rec.userId === userId ? v.rec : null;
    },
    delete: (id) => { map.delete(id); },
    size: () => map.size,
  };
}

export const pendingDecisions: PendingDecisionStore = createPendingDecisionStore();
