// POST /api/ai/jev/pre-trade — inferência pré-trade (ARQUITETURA_IA.md 7.2). Wrapper fino de runPreTrade.
// Sempre 200 com decisão ou fallback; 4xx só para auth/body inválido/sessão inexistente.
import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireAiUser } from '@/server/ai/requireAiUser';
import { getSessionRegistry } from '@/server/ai/sessionRegistry';
import { circuitBreaker } from '@/server/ai/circuitBreaker';
import { rateLimiter } from '@/server/ai/rateLimiter';
import { resolveAiCredentials } from '@/server/ai/resolveAiCredentials';
import { creditService } from '@/server/ai/creditService';
import { getJevClient, resolveJevModel } from '@/server/ai/jev/jevClientFactory';
import { loadAiConfig, defaultAiConfig } from '@/server/ai/aiConfigStore';
import { pendingDecisions } from '@/server/ai/pendingDecisions';
import { runPreTrade, PreTradeBodySchema, type PreTradeResponse } from '@/server/ai/preTradeService';
import { fallbackDecision } from '@/app/services/ai/shared/decisionRules';
import { parseBody } from '@/server/ai/routeHelpers';

export async function POST(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  const body = await parseBody(request, PreTradeBodySchema);
  if (body.ok === false) return body.response;

  try {
    const r = await runPreTrade(
      { userId: auth.userId, sessionId: body.data.sessionId, snapshot: body.data.snapshot },
      {
        registry: getSessionRegistry(),
        breaker: circuitBreaker,
        rateLimiter,
        resolveCredentials: (a) => resolveAiCredentials(a),
        creditService,
        getJevClient,
        loadConfig: (userId) => loadAiConfig(prisma, userId),
        pending: pendingDecisions,
      },
    );
    if (r.status === 404) return NextResponse.json({ error: 'session_not_found' }, { status: 404 });
    return NextResponse.json(r.body);
  } catch {
    // Rede de segurança (ex.: registry.get lançou): fallback com política padrão, sem registro pendente.
    const fallback: PreTradeResponse = {
      decisionId: randomUUID(),
      decision: fallbackDecision(defaultAiConfig(), 'internal_error'),
      source: 'system_credits',
      latencyMs: 0,
      model: resolveJevModel(),
      fallbackApplied: true,
      reason: 'internal_error',
    };
    return NextResponse.json(fallback);
  }
}
