// Cliente HTTP do navegador para /api/ai/* (Fase 1: Shadow).
// Mesmo padrão de credenciais dos outros clientes do repo: JWT do localStorage
// (`access_token`) no header Authorization + cookie same-origin (`auth_token`).
// Importa só o módulo shared (zod/tipos); nunca Prisma, código de servidor ou chaves.
//
// Contrato de erro:
// - getSettings/saveSettings/getBalance: lançam AiClientError (a UI mostra o erro).
// - startSession/heartbeat/endSession/preTrade/recordDecision: NUNCA lançam. A IA
//   falhar não pode travar o bot (ARQUITETURA_IA.md, invariante 3).
import {
  BearBot2AiConfigSchema,
  type AiAccessSource,
  type BearBot2AiConfig,
} from './ai/shared/aiConfig.schema';
import { fallbackDecision, type PreTradeDecision } from './ai/shared/decisionRules';
import type { AiSnapshot } from './ai/shared/jevState';

/** Margem do timeout do cliente sobre config.jevTimeoutMs (o servidor já corta no jevTimeoutMs). */
export const PRE_TRADE_CLIENT_MARGIN_MS = 300;
/** Motivo do fallback calculado no navegador (rede, não-200, JSON inválido, timeout do cliente). */
export const LOCAL_FALLBACK_REASON = 'network';

export type AiSessionMode = 'shadow' | 'active';
export type AiSessionEndReason = 'stop_win' | 'stop_loss' | 'manual' | 'timeout' | 'circuit';

export class AiClientError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(`AI request failed (${status})`);
    this.name = 'AiClientError';
    this.status = status;
    this.body = body;
  }
}

export interface AiSettingsResponse { config: BearBot2AiConfig; activeUnlocked: boolean }
export interface AiBalanceResponse {
  credits: number;
  balanceMilli: string;
  blocked: boolean;
  session?: { jevCalls: number; llmCalls: number; spentMilli: string };
}
export interface AiStartSessionResponse { sessionId: string; config: BearBot2AiConfig }

/** Provedores BYOK das rotas /api/ai/credentials (typesafe = Jev). */
export type AiCredentialProvider = 'typesafe' | 'gemini';
/** Só metadados: a chave nunca volta ao navegador. */
export interface AiCredentialStatus { provider: AiCredentialProvider; hasKey: boolean; last4: string | null }
export interface AiCredentialsResponse { byokAvailable: boolean; credentials: AiCredentialStatus[] }
export type AiCredentialTestResult =
  | { ok: true; latencyMs: number }
  | { ok: false; error: 'invalid_key' | 'rate_limited' | 'timeout' | 'upstream' | string };

export interface AiPreTradeResult {
  /** null quando a decisão é local (não há registro pendente no servidor). */
  decisionId: string | null;
  decision: PreTradeDecision;
  /** Fonte de acesso da sessão (não diz se veio do Jev ou do fallback). */
  source: AiAccessSource | null;
  latencyMs: number;
  model: string | null;
  /** Use este campo para distinguir Jev de fallback. */
  fallbackApplied: boolean;
  reason?: string;
  circuitOpen: boolean;
  /** Fallback calculado no navegador. */
  local: boolean;
  /** Servidor respondeu 404 session_not_found. */
  sessionLost: boolean;
}

export interface AiDecisionRecord {
  decisionId: string;
  contractId?: string | number;
  realOutcome?: 'won' | 'lost';
  hypotheticalOutcome?: 'won' | 'lost';
  stake?: number;
  payout?: number;
}

const DEFAULT_CONFIG: BearBot2AiConfig = BearBot2AiConfigSchema.parse({});

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  let token: string | null = null;
  try {
    token = typeof localStorage !== 'undefined' ? localStorage.getItem('access_token') : null;
  } catch {
    token = null;
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function request(method: string, url: string, body?: unknown, signal?: AbortSignal) {
  return fetch(url, {
    method,
    headers: authHeaders(),
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
}

async function readJson(res: { json: () => Promise<any> }): Promise<any> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** Para as rotas de UI: corpo em 2xx, AiClientError caso contrário. */
async function strict<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await request(method, url, body);
  const data = await readJson(res);
  if (!res.ok) throw new AiClientError(res.status, data);
  return data as T;
}

/** Para as rotas do caminho do bot: nunca lança; null em qualquer falha. */
async function lenient(method: string, url: string, body?: unknown): Promise<{ status: number; data: any } | null> {
  try {
    const res = await request(method, url, body);
    return { status: res.status, data: await readJson(res) };
  } catch {
    return null;
  }
}

function isDecision(d: any): d is PreTradeDecision {
  return d !== null && typeof d === 'object'
    && (d.action === 'approve' || d.action === 'veto')
    && typeof d.fallbackApplied === 'boolean';
}

function localResult(config: Pick<BearBot2AiConfig, 'fallbackPolicy'>, startedAt: number, sessionLost = false): AiPreTradeResult {
  return {
    decisionId: null,
    decision: fallbackDecision(config, LOCAL_FALLBACK_REASON),
    source: null,
    latencyMs: Math.max(0, Date.now() - startedAt),
    model: null,
    fallbackApplied: true,
    reason: LOCAL_FALLBACK_REASON,
    circuitOpen: false,
    local: true,
    sessionLost,
  };
}

export const aiClient = {
  getSettings(): Promise<AiSettingsResponse> {
    return strict('GET', '/api/ai/settings');
  },

  saveSettings(config: BearBot2AiConfig): Promise<AiSettingsResponse> {
    return strict('PUT', '/api/ai/settings', config);
  },

  getBalance(sessionId?: string): Promise<AiBalanceResponse> {
    const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
    return strict('GET', `/api/ai/credits/balance${qs}`);
  },

  getCredentials(): Promise<AiCredentialsResponse> {
    return strict('GET', '/api/ai/credentials');
  },

  /** Envia a chave uma única vez; a resposta traz só hasKey/last4. */
  saveCredential(provider: AiCredentialProvider, apiKey: string): Promise<AiCredentialStatus> {
    return strict('POST', '/api/ai/credentials', { provider, apiKey });
  },

  deleteCredential(provider: AiCredentialProvider): Promise<AiCredentialStatus> {
    return strict('DELETE', `/api/ai/credentials?provider=${encodeURIComponent(provider)}`);
  },

  testCredential(provider: AiCredentialProvider): Promise<AiCredentialTestResult> {
    return strict('POST', '/api/ai/credentials/test', { provider });
  },

  async startSession(args: { mode: AiSessionMode; isPaper: boolean }): Promise<AiStartSessionResponse | null> {
    const res = await lenient('POST', '/api/ai/session/start', { mode: args.mode, isPaper: args.isPaper });
    if (!res || res.status !== 200 || typeof res.data?.sessionId !== 'string') return null;
    return res.data as AiStartSessionResponse;
  },

  async heartbeat(sessionId: string): Promise<{ ok: boolean; sessionLost: boolean }> {
    const res = await lenient('POST', '/api/ai/session/heartbeat', { sessionId });
    if (!res) return { ok: false, sessionLost: false };
    return { ok: res.status === 200, sessionLost: res.status === 404 };
  },

  async endSession(sessionId: string, reason: AiSessionEndReason): Promise<boolean> {
    const res = await lenient('POST', '/api/ai/session/end', { sessionId, reason });
    return res?.status === 200;
  },

  /**
   * Nunca lança. Rede, não-200, JSON inválido ou timeout do cliente
   * (config.jevTimeoutMs + 300 ms) viram fallbackDecision(config, 'network').
   */
  async preTrade(sessionId: string, snapshot: AiSnapshot, config: BearBot2AiConfig = DEFAULT_CONFIG): Promise<AiPreTradeResult> {
    const startedAt = Date.now();
    const timeoutMs = (config.jevTimeoutMs ?? DEFAULT_CONFIG.jevTimeoutMs) + PRE_TRADE_CLIENT_MARGIN_MS;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      if (controller) timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await request('POST', '/api/ai/jev/pre-trade', { sessionId, snapshot }, controller?.signal);
      const data = await readJson(res);
      if (res.status === 404) return localResult(config, startedAt, true);
      if (res.status !== 200 || !data || !isDecision(data.decision)) return localResult(config, startedAt);
      return {
        decisionId: typeof data.decisionId === 'string' ? data.decisionId : null,
        decision: data.decision,
        source: data.source ?? null,
        latencyMs: Number.isFinite(data.latencyMs) ? data.latencyMs : Math.max(0, Date.now() - startedAt),
        model: typeof data.model === 'string' ? data.model : null,
        fallbackApplied: typeof data.fallbackApplied === 'boolean' ? data.fallbackApplied : data.decision.fallbackApplied,
        reason: data.reason,
        circuitOpen: data.circuitOpen === true,
        local: false,
        sessionLost: false,
      };
    } catch {
      return localResult(config, startedAt);
    } finally {
      if (timer) clearTimeout(timer);
    }
  },

  /** Nunca lança. Uma chamada por decisão, depois da liquidação. */
  async recordDecision(record: AiDecisionRecord): Promise<{ ok: boolean; stored: boolean }> {
    const res = await lenient('POST', '/api/ai/decisions', record);
    if (!res || res.status !== 200) return { ok: false, stored: false };
    return { ok: true, stored: res.data?.stored === true };
  },
};

export type AiClient = typeof aiClient;
