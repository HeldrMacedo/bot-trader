import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({ gate: vi.fn(), create: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ default: { aiDecisionLog: { create: m.create } } }));
vi.mock('@/server/ai/requireAiUser', () => ({ requireAiUser: m.gate }));

const { POST } = await import('../app/api/ai/decisions/route');
const { pendingDecisions } = await import('@/server/ai/pendingDecisions');

const req = (b: unknown) => new Request('http://x', { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b) }) as any;
const ID = '11111111-2222-4333-8444-555555555555';
const ID2 = '11111111-2222-4333-8444-666666666666';

function put(id: string, over: Record<string, unknown> = {}) {
  pendingDecisions.put(id, {
    kind: 'pre_trade', userId: 7, sessionId: 's1', mode: 'shadow', isPaper: false, questionsVersion: 'v1',
    model: 'jev-1.14.0', state: { opportunity: 'alta' }, answers: { approve_entry: { noul: 0.9 } },
    action: 'approve', latencyMs: 120, ...over,
  } as any);
}

beforeEach(() => {
  vi.clearAllMocks();
  pendingDecisions.delete(ID);
  pendingDecisions.delete(ID2);
  m.gate.mockResolvedValue({ ok: true, userId: 7 });
  m.create.mockResolvedValue({ id: 1 });
});

describe('POST /api/ai/decisions', () => {
  it('propagates gate failure', async () => {
    const { NextResponse } = await import('next/server');
    m.gate.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 401 }) });
    expect((await POST(req({ decisionId: ID }))).status).toBe(401);
  });

  it('stores AiDecisionLog from the server record + outcome fields (real session)', async () => {
    put(ID);
    const res = await POST(req({
      decisionId: ID, contractId: 20144452219, realOutcome: 'won', hypotheticalOutcome: 'lost', stake: 0.35, payout: 0.55,
      // campos forjados pelo cliente devem ser ignorados
      answers: { forged: true }, state: { forged: true }, action: 'veto',
    }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stored: true });
    expect(m.create).toHaveBeenCalledWith({
      data: {
        userId: 7, sessionId: 's1', kind: 'pre_trade', mode: 'shadow', questionsVersion: 'v1', model: 'jev-1.14.0',
        stateSummary: { opportunity: 'alta' }, answers: { approve_entry: { noul: 0.9 } }, action: 'approve',
        latencyMs: 120, contractId: '20144452219', realOutcome: 'won', hypotheticalOutcome: 'lost', stake: 0.35, payout: 0.55,
      },
    });
    // gravado uma vez só
    expect((await POST(req({ decisionId: ID }))).status).toBe(404);
  });

  it('fallback decisions are recordable (no outcome fields -> nulls)', async () => {
    put(ID, { action: 'fallback', answers: {} });
    expect((await (await POST(req({ decisionId: ID }))).json()).stored).toBe(true);
    expect(m.create.mock.calls[0][0].data).toMatchObject({
      action: 'fallback', answers: {}, contractId: null, realOutcome: null, hypotheticalOutcome: null, stake: null, payout: null,
    });
  });

  it('paper session: 200 stored:false without DB write', async () => {
    put(ID, { isPaper: true });
    const res = await POST(req({ decisionId: ID, realOutcome: 'won' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stored: false });
    expect(m.create).not.toHaveBeenCalled();
  });

  it('404 for unknown or not-owned decisionId', async () => {
    expect((await POST(req({ decisionId: ID }))).status).toBe(404);
    put(ID2);
    m.gate.mockResolvedValue({ ok: true, userId: 8 });
    expect((await POST(req({ decisionId: ID2 }))).status).toBe(404);
    expect(m.create).not.toHaveBeenCalled();
  });

  it('400 invalid body', async () => {
    expect((await POST(req('{x'))).status).toBe(400);
    expect((await POST(req({ decisionId: 'nope' }))).status).toBe(400);
    expect((await POST(req({ decisionId: ID, realOutcome: 'draw' }))).status).toBe(400);
    expect((await POST(req({ decisionId: ID, stake: 'a' }))).status).toBe(400);
  });

  it('concurrent POSTs for the same decision write only once', async () => {
    put(ID);
    let release: () => void = () => {};
    m.create.mockImplementationOnce(() => new Promise((r) => { release = () => r({ id: 1 }); }));
    const p1 = POST(req({ decisionId: ID, realOutcome: 'won' }));
    await new Promise((r) => setTimeout(r, 0));
    const r2 = await POST(req({ decisionId: ID, realOutcome: 'won' }));
    release();
    const r1 = await p1;
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(404);
    expect(m.create).toHaveBeenCalledTimes(1);
  });

  it('DB failure: 503 and record kept for retry', async () => {
    put(ID);
    m.create.mockRejectedValueOnce(new Error('db'));
    expect((await POST(req({ decisionId: ID }))).status).toBe(503);
    expect((await (await POST(req({ decisionId: ID }))).json()).stored).toBe(true);
  });
});
