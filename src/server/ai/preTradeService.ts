// Pipeline de inferência pré-trade do Jev (ARQUITETURA_IA.md 7.2). Server-only.
// Ordem: sessão (404) -> config -> breaker -> teto da sessão -> rate limit -> credenciais/saldo
// -> Jev (timeout = jevTimeoutMs, sem retry) -> regras -> débito (só créditos, só após sucesso).
// Qualquer falha vira fallback determinístico com HTTP 200; só sessão inexistente vira 404.
import { randomUUID } from 'crypto';
import { z } from 'zod';
import type { BearBot2AiConfig, AiAccessSource } from '@/app/services/ai/shared/aiConfig.schema';
import { buildJevState, type AiSnapshot } from '@/app/services/ai/shared/jevState';
import { JEV_QUESTIONS_V1, QUESTIONS_VERSION, type JevQuestion } from '@/app/services/ai/shared/jevQuestions';
import {
  decidePreTrade, fallbackDecision, type PreTradeDecision, type JevPreTradeAnswers,
} from '@/app/services/ai/shared/decisionRules';
import type { SessionRegistry } from './sessionRegistry';
import type { CircuitBreaker } from './circuitBreaker';
import type { RateLimiter } from './rateLimiter';
import type { ResolveResult, AiProvider } from './resolveAiCredentials';
import type { CreditService } from './creditService';
import type { PendingDecisionStore } from './pendingDecisions';
import {
  type JevClient, JevTimeoutError, JevRateLimitedError, JevBadRequestError, JevUpstreamError,
} from './jev/JevClient';
import { defaultAiConfig } from './aiConfigStore';

export const PRE_TRADE_FEATURE = 'jev_pre_trade';

export const AiSnapshotSchema = z.object({
  symbol: z.string().min(1).max(32),
  displayName: z.string().min(1).max(64),
  kind: z.enum(['differ', 'over', 'under', 'combo']),
  barrier: z.number().int().min(0).max(9),
  opportunityScore: z.number().min(0).max(100),
  virtualLossCount: z.number().int().min(0),
  virtualLossTrigger: z.number().int().min(0),
  digitFreqDeviation: z.number().min(-1).max(1),
  crossMarketSync: z.number().min(0).max(100),
  recentVirtualAccuracy: z.number().min(0).max(1),
  sessionVirtualAccuracy: z.number().min(0).max(1),
  sessionDrawdown: z.number().min(0),
  consecutiveLosses: z.number().int().min(0),
  candidate: z.enum(['single', 'combo']),
  isPaper: z.boolean(),
});

export const PreTradeBodySchema = z.object({
  sessionId: z.string().min(1).max(36),
  snapshot: AiSnapshotSchema,
});

export type PreTradeReason =
  | 'circuit_open' | 'session_cap' | 'rate_limited' | 'timeout' | 'upstream' | 'bad_request'
  | 'no_credits' | 'invalid_key' | 'byok_unavailable' | 'system_key_missing' | 'disabled' | 'internal_error';

export interface PreTradeResponse {
  decisionId: string;
  decision: PreTradeDecision;
  /** Origem de acesso da sessão (quem pagou/forneceu a chave). */
  source: AiAccessSource;
  latencyMs: number;
  model: string;
  fallbackApplied: boolean;
  reason?: PreTradeReason;
  /** true quando o breaker da sessão está aberto: cliente deve voltar ao modo normal. */
  circuitOpen?: boolean;
}

export type PreTradeResult = { status: 404 } | { status: 200; body: PreTradeResponse };

export interface PreTradeDeps {
  registry: Pick<SessionRegistry, 'get' | 'reserveJevCall' | 'addSpent'>;
  breaker: CircuitBreaker;
  rateLimiter: Pick<RateLimiter, 'allow'>;
  resolveCredentials: (args: {
    userId: number; accessSource: AiAccessSource; provider: AiProvider; feature: string;
  }) => Promise<ResolveResult>;
  creditService: Pick<CreditService, 'debit'>;
  getJevClient: () => JevClient;
  loadConfig: (userId: number) => Promise<BearBot2AiConfig>;
  pending: PendingDecisionStore;
  uuid?: () => string;
  now?: () => number;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
}

function jevErrorReason(e: unknown): PreTradeReason | null {
  if (e instanceof JevTimeoutError) return 'timeout';
  if (e instanceof JevRateLimitedError) return 'rate_limited';
  if (e instanceof JevBadRequestError) return 'bad_request';
  if (e instanceof JevUpstreamError) return 'upstream'; // inclui JevResponseFormatError
  return null;
}

export async function runPreTrade(
  args: { userId: number; sessionId: string; snapshot: AiSnapshot },
  deps: PreTradeDeps,
): Promise<PreTradeResult> {
  const { userId, sessionId, snapshot } = args;
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? randomUUID;
  const log = deps.log ?? ((msg, meta) => console.warn(`[ai/pre-trade] ${msg}`, meta ?? {}));
  const t0 = now();

  const session = await deps.registry.get(sessionId, userId);
  if (!session) return { status: 404 };

  const source = session.accessSource as AiAccessSource;
  const state = buildJevState(snapshot);
  const decisionId = uuid();
  let config: BearBot2AiConfig = defaultAiConfig();

  const record = (action: string, answers: Record<string, unknown>, model: string, latencyMs: number) => {
    deps.pending.put(decisionId, {
      kind: 'pre_trade', userId, sessionId, mode: session.mode, isPaper: session.isPaper,
      questionsVersion: QUESTIONS_VERSION, model, state, answers, action, latencyMs,
    });
  };

  const fallback = (reason: PreTradeReason, circuitOpen = false): PreTradeResult => {
    const latencyMs = Math.max(0, now() - t0);
    record('fallback', {}, session.jevModel, latencyMs);
    const body: PreTradeResponse = {
      // 'disabled' (gate desligado pelo usuário) nunca bloqueia: sempre aprova, independente de fallbackPolicy.
      decisionId,
      decision: reason === 'disabled' ? { action: 'approve', fallbackApplied: true, reason } : fallbackDecision(config, reason),
      source, latencyMs,
      model: session.jevModel, fallbackApplied: true, reason,
    };
    if (circuitOpen) body.circuitOpen = true;
    return { status: 200, body };
  };

  try {
    config = await deps.loadConfig(userId);
    if (!config.jevEnabled || !config.preTradeGateEnabled) return fallback('disabled');

    const threshold = config.maxConsecutiveApiErrors;
    if (deps.breaker.isOpen(sessionId, threshold)) return fallback('circuit_open', true);

    const reserved = await deps.registry.reserveJevCall(sessionId, userId);
    if (reserved.ok === false) {
      if (reserved.reason === 'session_not_found') return { status: 404 };
      return fallback('session_cap');
    }

    if (!deps.rateLimiter.allow({ userId, source })) return fallback('rate_limited');

    // Para créditos, resolveAiCredentials já faz a reserva (saldo >= preço e conta não bloqueada).
    const cred = await deps.resolveCredentials({ userId, accessSource: source, provider: 'typesafe', feature: PRE_TRADE_FEATURE });
    if (cred.ok === false) return fallback(cred.reason);

    let result;
    try {
      result = await deps.getJevClient().infer({
        model: session.jevModel,
        state,
        questions: JEV_QUESTIONS_V1 as unknown as Record<string, JevQuestion>,
        timeoutMs: config.jevTimeoutMs,
        apiKey: cred.apiKey,
        retries: 0,
      });
    } catch (e) {
      const reason = jevErrorReason(e);
      deps.breaker.recordFailure(sessionId);
      if (!reason) log('erro inesperado do cliente Jev', { sessionId, name: (e as Error)?.name });
      return fallback(reason ?? 'internal_error', deps.breaker.isOpen(sessionId, threshold));
    }

    const decision = decidePreTrade(result.answers as unknown as JevPreTradeAnswers, config);
    deps.breaker.recordSuccess(sessionId);

    if (cred.chargeable) {
      // Débito só após sucesso. Sem débito confirmado não há inferência entregue (anti-bypass de cobrança:
      // pré-cheques concorrentes podem todos passar) -> descarta a resposta do Jev e aplica fallback.
      let d;
      try {
        d = await deps.creditService.debit({ userId, feature: PRE_TRADE_FEATURE, sessionId });
      } catch (e) {
        log('falha ao debitar após chamada bem-sucedida; inferência descartada', { userId, sessionId, name: (e as Error)?.name });
        return fallback('internal_error');
      }
      if (d.ok === false) {
        log('débito recusado após chamada bem-sucedida (corrida de saldo); inferência descartada', { userId, sessionId });
        return fallback('no_credits');
      }
      try {
        await deps.registry.addSpent(sessionId, BigInt(d.priceMilli));
      } catch (e) {
        log('débito feito, mas falhou ao somar spentMilli da sessão', { userId, sessionId, name: (e as Error)?.name });
      }
    }

    record(decision.action, result.answers, result.model, result.latencyMs);
    return {
      status: 200,
      body: {
        decisionId, decision, source, latencyMs: result.latencyMs, model: result.model, fallbackApplied: false,
      },
    };
  } catch (e) {
    log('erro inesperado no pipeline', { sessionId, name: (e as Error)?.name });
    return fallback('internal_error');
  }
}
