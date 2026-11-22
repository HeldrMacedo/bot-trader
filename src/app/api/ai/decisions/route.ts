// POST /api/ai/decisions — liga o resultado (real/hipotético) a uma decisão pré-trade.
// state/answers/ação vêm do registro pendente do servidor (o cliente não pode forjar).
// Sessão paper: não grava AiDecisionLog (ARQUITETURA_IA.md 8.4).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { requireAiUser } from '@/server/ai/requireAiUser';
import { pendingDecisions } from '@/server/ai/pendingDecisions';
import { parseBody } from '@/server/ai/routeHelpers';

const Outcome = z.enum(['won', 'lost']);
const BodySchema = z.object({
  decisionId: z.uuid(),
  contractId: z.union([z.string().min(1).max(32), z.number().int().nonnegative()]).optional(),
  realOutcome: Outcome.optional(),
  hypotheticalOutcome: Outcome.optional(),
  stake: z.number().nonnegative().optional(),
  payout: z.number().nonnegative().optional(),
});

export async function POST(request: NextRequest) {
  const auth = await requireAiUser(request);
  if (auth.ok === false) return auth.response;
  const body = await parseBody(request, BodySchema);
  if (body.ok === false) return body.response;
  const b = body.data;

  const rec = pendingDecisions.get(b.decisionId, auth.userId);
  if (!rec) return NextResponse.json({ error: 'decision_not_found' }, { status: 404 });

  if (rec.isPaper) {
    pendingDecisions.delete(b.decisionId);
    return NextResponse.json({ stored: false });
  }

  const contractId = b.contractId === undefined ? null : String(b.contractId);
  if (contractId !== null && contractId.length > 32) {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  try {
    await prisma.aiDecisionLog.create({
      data: {
        userId: rec.userId,
        sessionId: rec.sessionId,
        kind: rec.kind,
        mode: rec.mode,
        questionsVersion: rec.questionsVersion,
        model: rec.model,
        stateSummary: rec.state as any,
        answers: rec.answers as any,
        action: rec.action,
        latencyMs: Math.round(rec.latencyMs),
        contractId,
        realOutcome: b.realOutcome ?? null,
        hypotheticalOutcome: b.hypotheticalOutcome ?? null,
        stake: b.stake ?? null,
        payout: b.payout ?? null,
      },
    });
  } catch {
    // Registro pendente mantido: o cliente pode tentar de novo dentro do TTL.
    return NextResponse.json({ error: 'db_unavailable' }, { status: 503 });
  }
  pendingDecisions.delete(b.decisionId);
  return NextResponse.json({ stored: true });
}
