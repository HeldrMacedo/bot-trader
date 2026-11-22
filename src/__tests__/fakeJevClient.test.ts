import { describe, it, expect } from 'vitest';
import { FakeJevClient } from '@/server/ai/jev/FakeJevClient';
import { JevTimeoutError } from '@/server/ai/jev/JevClient';
import { JEV_QUESTIONS_V1 } from '@/app/services/ai/shared/jevQuestions';

const req = () => ({ model: 'jev-1.14.0', state: {}, questions: JEV_QUESTIONS_V1 as any, timeoutMs: 400, apiKey: 'k' });

describe('FakeJevClient', () => {
  it('é determinístico por seed e respeita os tipos', async () => {
    const a = await new FakeJevClient({ seed: 7 }).infer(req());
    const b = await new FakeJevClient({ seed: 7 }).infer(req());
    const c = await new FakeJevClient({ seed: 8 }).infer(req());
    expect(a.answers).toEqual(b.answers);
    expect(a.answers).not.toEqual(c.answers);
    const an: any = a.answers;
    expect(an.approve_entry.noul).toBeGreaterThanOrEqual(0);
    expect(an.approve_entry.noul).toBeLessThanOrEqual(1);
    expect(Object.keys(an.market_risk.probabilities)).toEqual(['0', '1', '2', '3', '4']);
    expect(an.market_risk.type).toBe('score');
    expect(an.approve_entry.type).toBe('noul');
    expect(an.recommended_mode.type).toBe('choice');
    expect(an.market_risk.score).toBeGreaterThanOrEqual(0);
    expect(Object.keys(an.recommended_mode.probabilities).sort()).toEqual(['combo', 'single', 'skip']);
    expect(['combo', 'single', 'skip']).toContain(an.recommended_mode.choice);
  });

  it('registra chamadas', async () => {
    const f = new FakeJevClient();
    await f.infer(req());
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].model).toBe('jev-1.14.0');
  });

  it('answers fixas sobrepõem por pergunta', async () => {
    const f = new FakeJevClient({ answers: { approve_entry: { type: 'noul', noul: 0.01 } } });
    const r: any = await f.infer(req());
    expect(r.answers.approve_entry).toEqual({ type: 'noul', noul: 0.01 });
    expect(r.answers.market_risk).toBeDefined();
  });

  it('lança erro roteirizado', async () => {
    const f = new FakeJevClient({ error: new JevTimeoutError() });
    await expect(f.infer(req())).rejects.toBeInstanceOf(JevTimeoutError);
    expect(f.calls).toHaveLength(1);
  });

  it('aplica delay roteirizado', async () => {
    const f = new FakeJevClient({ delayMs: 20 });
    const r = await f.infer(req());
    expect(r.latencyMs).toBeGreaterThanOrEqual(15);
  });
});
