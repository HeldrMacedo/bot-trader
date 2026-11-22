// Ponte React da IA híbrida no Bear Bot Ultra 2 — Fase 1, modo Shadow
// (ARQUITETURA_IA.md 5.1, 8.3, 8.4).
//
// - `normal`: não faz nada (nenhum fetch, nenhuma assinatura no motor).
// - `shadow` (e `active`, que na Fase 1 ainda não tem gate e roda como shadow):
//   * robô ligou → session/start; heartbeat a cada 60 s; desligou → session/end 'manual';
//   * onAutoTrade(kind) → snapshot síncrono (engine.getAiSnapshot) e preTrade SEM await:
//     a compra (executeTrade, agendada pelo useBearBot2) não espera nada daqui;
//   * liquidação → decisions (conta real/demo) ou log local (paper, sem decisions);
//   * Stop Win / Stop Loss → session/end com o motivo; circuitOpen → session/end 'circuit'
//     e o resto da sessão segue sem Jev.
// Importa só aiClient, tipos do motor/ponte e shared. Nunca Prisma, servidor ou chaves.
import { useEffect, useRef, useState } from 'react';
import { aiClient, type AiPreTradeResult, type AiSessionEndReason } from '../services/aiClient';
import { BearBot2AiConfigSchema, type BearBot2AiConfig } from '../services/ai/shared/aiConfig.schema';
import type { AiOperationMeta } from '../services/botOperationPersistence';
import type { BearBot2AiBridge, BearBot2SettlementEvent, AiMetaRequest } from './useBearBot2';

export const HEARTBEAT_INTERVAL_MS = 60_000;
export const PAPER_LOG_MAX = 200;

export type AiSessionStatus = 'idle' | 'starting' | 'open' | 'unavailable' | 'ended' | 'circuit';

export interface AiLastDecision {
  kind: string;
  action: 'approve' | 'veto';
  approveEntry?: number;
  riskAboveMax?: number;
  latencyMs: number;
  fallbackApplied: boolean;
  reason?: string;
  at: number;
}

export interface AiPaperLogEntry {
  at: number;
  decisionId: string | null;
  kind: string;
  action: 'approve' | 'veto';
  approveEntry?: number;
  riskAboveMax?: number;
  fallbackApplied: boolean;
  reason?: string;
  latencyMs: number;
  outcome: 'won' | 'lost';
  profit: number;
}

export interface UseBearBotAiParams {
  /** `aiBridge` retornado por useBearBot (useBearBot2). */
  bridge: BearBot2AiBridge;
  /** Config de IA do usuário (GET /api/ai/settings). null/undefined = normal. */
  config: BearBot2AiConfig | null | undefined;
  /** Robô ligado (config.autoOn do useBearBot). */
  running: boolean;
  /** Paper trading (config.paperMode do useBearBot). */
  isPaper: boolean;
  /** Saldo no início da sessão: base do drawdown do snapshot. */
  sessionBase?: number;
  /** Acesso ao módulo de IA. false = normal. */
  enabled?: boolean;
}

export interface UseBearBotAiResult {
  active: boolean;
  status: AiSessionStatus;
  sessionId: string | null;
  lastDecision: AiLastDecision | null;
  paperLog: AiPaperLogEntry[];
}

interface SessionHandle {
  id: string;
  isPaper: boolean;
  accessSource: AiOperationMeta['accessSource'];
  jevModel: string | null;
  base: number | undefined;
  state: 'open' | 'ended' | 'circuit';
  heartbeat: ReturnType<typeof setInterval> | null;
}

interface PendingEntry {
  session: SessionHandle;
  kind: string;
  result: AiPreTradeResult | null;
  promise: Promise<AiPreTradeResult>;
  legs: BearBot2SettlementEvent[];
}

const DEFAULT_CONFIG: BearBot2AiConfig = BearBot2AiConfigSchema.parse({});

const isAiMode = (mode: unknown) => mode === 'shadow' || mode === 'active';

const sumOrUndefined = (values: Array<number | null>): number | undefined =>
  values.every((v) => v !== null) ? +(values as number[]).reduce((a, b) => a + b, 0).toFixed(2) : undefined;

/** Copia só os campos definidos (o servidor/JSON não precisa de chaves undefined). */
function decisionFields(r: AiPreTradeResult) {
  const out: { action: 'approve' | 'veto'; approveEntry?: number; riskAboveMax?: number; latencyMs: number; fallbackApplied: boolean; reason?: string } = {
    action: r.decision.action,
    latencyMs: r.latencyMs,
    fallbackApplied: r.fallbackApplied,
  };
  if (typeof r.decision.approveEntry === 'number') out.approveEntry = r.decision.approveEntry;
  if (typeof r.decision.riskAboveMax === 'number') out.riskAboveMax = r.decision.riskAboveMax;
  const reason = r.reason ?? r.decision.reason;
  if (reason) out.reason = reason;
  return out;
}

export function useBearBotAi({
  bridge, config, running, isPaper, sessionBase, enabled = true,
}: UseBearBotAiParams): UseBearBotAiResult {
  const active = enabled && isAiMode(config?.mode);

  const configRef = useRef<BearBot2AiConfig>(config ?? DEFAULT_CONFIG);
  configRef.current = config ?? DEFAULT_CONFIG;
  const sessionBaseRef = useRef<number | undefined>(sessionBase);
  sessionBaseRef.current = sessionBase;

  const sessionRef = useRef<SessionHandle | null>(null);
  const entryRef = useRef<PendingEntry | null>(null);

  const [status, setStatus] = useState<AiSessionStatus>('idle');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [lastDecision, setLastDecision] = useState<AiLastDecision | null>(null);
  const [paperLog, setPaperLog] = useState<AiPaperLogEntry[]>([]);

  const closeSession = (s: SessionHandle, reason: AiSessionEndReason) => {
    if (s.state !== 'open') return;
    s.state = reason === 'circuit' ? 'circuit' : 'ended';
    if (s.heartbeat) { clearInterval(s.heartbeat); s.heartbeat = null; }
    aiClient.endSession(s.id, reason);
    if (sessionRef.current === s) setStatus(s.state);
  };
  const closeSessionRef = useRef(closeSession);
  closeSessionRef.current = closeSession;

  // ── Ciclo de vida da sessão ──
  useEffect(() => {
    if (!active || !running) return;
    let cancelled = false;
    let session: SessionHandle | null = null;
    setStatus('starting');

    aiClient.startSession({ mode: 'shadow', isPaper }).then((res) => {
      if (cancelled) {
        if (res) aiClient.endSession(res.sessionId, 'manual');
        return;
      }
      if (!res) { setStatus('unavailable'); return; }
      const s: SessionHandle = {
        id: res.sessionId,
        isPaper,
        accessSource: res.config?.accessSource ?? null,
        jevModel: res.config?.jevModelVersion ?? null,
        base: sessionBaseRef.current,
        state: 'open',
        heartbeat: null,
      };
      s.heartbeat = setInterval(() => {
        if (s.state !== 'open') return;
        aiClient.heartbeat(s.id).then((hb) => {
          if (!hb.sessionLost || s.state !== 'open') return;
          // Servidor já não conhece a sessão (expirou/encerrou): segue sem IA.
          s.state = 'ended';
          if (s.heartbeat) { clearInterval(s.heartbeat); s.heartbeat = null; }
          if (sessionRef.current === s) setStatus('ended');
        });
      }, HEARTBEAT_INTERVAL_MS);
      session = s;
      sessionRef.current = s;
      setSessionId(s.id);
      setStatus('open');
    });

    return () => {
      cancelled = true;
      if (session) {
        if (session.heartbeat) { clearInterval(session.heartbeat); session.heartbeat = null; }
        closeSessionRef.current(session, 'manual');
      }
      sessionRef.current = null;
      entryRef.current = null;
      setSessionId(null);
      setStatus('idle');
    };
  }, [active, running, isPaper]);

  // ── Assinaturas em paralelo ao fluxo do useBearBot2 ──
  useEffect(() => {
    if (!active) return;
    const engine = bridge.engine;

    const onAutoTrade = (kind: string) => {
      const s = sessionRef.current;
      if (!s || s.state !== 'open') return;
      let snapshot;
      try {
        snapshot = engine.getAiSnapshot(kind, s.base);
      } catch (err) {
        console.error('AI snapshot error:', err);
        return;
      }
      const entry: PendingEntry = { session: s, kind, result: null, promise: null as any, legs: [] };
      // Sem await: a compra já foi agendada pelo listener do useBearBot2 e não depende disto.
      entry.promise = aiClient.preTrade(s.id, snapshot, configRef.current).then((result) => {
        entry.result = result;
        if (sessionRef.current === s) {
          setLastDecision({ kind, ...decisionFields(result), at: Date.now() });
        }
        if (result.circuitOpen) {
          closeSessionRef.current(s, 'circuit');
        } else if (result.sessionLost && s.state === 'open') {
          s.state = 'ended';
          if (s.heartbeat) { clearInterval(s.heartbeat); s.heartbeat = null; }
          if (sessionRef.current === s) setStatus('ended');
        }
        return result;
      });
      entryRef.current = entry;
    };

    const finalize = (entry: PendingEntry) => {
      const legs = entry.legs;
      const profit = +legs.reduce((a, l) => a + l.profit, 0).toFixed(2);
      // Combo: WIN só com ganho líquido (mesma regra do motor); simples: isLoss da perna.
      const isLoss = legs.length === 1 ? legs[0].isLoss : profit <= 0;
      const outcome: 'won' | 'lost' = isLoss ? 'lost' : 'won';
      const paper = legs[0].isPaper;
      entry.promise.then((result) => {
        if (paper) {
          setPaperLog((prev) => [{
            at: Date.now(), decisionId: result.decisionId, kind: entry.kind,
            ...decisionFields(result), outcome, profit,
          }, ...prev].slice(0, PAPER_LOG_MAX));
          return;
        }
        if (!result.decisionId) return; // decisão local: não há registro no servidor
        aiClient.recordDecision({
          decisionId: result.decisionId,
          contractId: legs[0].contractId ?? undefined,
          realOutcome: outcome,
          stake: sumOrUndefined(legs.map((l) => l.stake)),
          payout: sumOrUndefined(legs.map((l) => l.payout)),
        });
      });
    };

    const onSettlement = (event: BearBot2SettlementEvent) => {
      const entry = entryRef.current;
      if (entry && event.origin === 'auto' && entry.session === sessionRef.current) {
        entry.legs.push(event);
        if (event.final) {
          entryRef.current = null;
          finalize(entry);
        }
      }
      const s = sessionRef.current;
      if (!event.final || !s || s.state !== 'open') return;
      // Mesmo critério do prepareTrade do motor.
      const pnl = engine.getState().pnl;
      const cfg = engine.getConfig();
      if (pnl >= Math.abs(cfg.stopWin)) closeSessionRef.current(s, 'stop_win');
      else if (pnl <= -Math.abs(cfg.stopLoss)) closeSessionRef.current(s, 'stop_loss');
    };

    const metaProvider = ({ origin }: AiMetaRequest): AiOperationMeta | null => {
      const entry = entryRef.current;
      const s = sessionRef.current;
      if (origin !== 'auto' || !entry || !entry.result || !s || entry.session !== s) return null;
      if (configRef.current.persistAiMetadata === false) return null;
      const r = entry.result;
      return {
        mode: 'shadow',
        accessSource: r.source ?? s.accessSource,
        sessionId: s.id,
        jevModel: r.model ?? s.jevModel,
        ...decisionFields(r),
      };
    };

    const unsubAuto = engine.onAutoTrade(onAutoTrade);
    const unsubSettle = bridge.onSettlement(onSettlement);
    bridge.setAiMetaProvider(metaProvider);
    return () => {
      unsubAuto();
      unsubSettle();
      bridge.setAiMetaProvider(null);
    };
  }, [active, bridge]);

  return { active, status, sessionId, lastDecision, paperLog };
}
