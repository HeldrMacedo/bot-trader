// Cliente Jev determinístico para dev e testes. Sem rede.
import type { JevQuestion } from '@/app/services/ai/shared/jevQuestions';
import type { JevClient, JevInferRequest, JevInferResult } from './JevClient';

export interface FakeJevClientOptions {
  seed?: number;
  /** Respostas fixas por nome de pergunta (sobrepõem as geradas). */
  answers?: Record<string, unknown>;
  /** Se definido, infer() lança este erro (após registrar a chamada e aplicar delay). */
  error?: Error;
  /** Atraso simulado antes de responder/lançar. */
  delayMs?: number;
}

// mulberry32
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalize(ws: number[]): number[] {
  const sum = ws.reduce((x, y) => x + y, 0);
  return ws.map((w) => w / sum);
}
const argmax = (xs: number[]) => xs.indexOf(Math.max(...xs));

function generate(q: JevQuestion, r: () => number): unknown {
  switch (q.type) {
    case 'noul':
      return { type: 'noul', noul: Math.round(r() * 1000) / 1000 };
    case 'score': {
      const probs = normalize(q.criteria.map(() => r() + 0.01));
      const i = argmax(probs);
      return {
        type: 'score',
        score: probs.reduce((acc, p, j) => acc + p * j, 0), // nível esperado (fracionário)
        probabilities: Object.fromEntries(probs.map((p, j) => [String(j), p])),
        legend: Object.fromEntries(q.criteria.map((c, j) => [String(j), c])),
        confidence: probs[i],
      };
    }
    case 'choice': {
      const keys = Object.keys(q.criteria);
      const probs = normalize(keys.map(() => r() + 0.01));
      const i = argmax(probs);
      return {
        type: 'choice',
        choice: keys[i],
        probabilities: Object.fromEntries(keys.map((k, j) => [k, probs[j]])),
        confidence: probs[i],
      };
    }
  }
}

export class FakeJevClient implements JevClient {
  readonly calls: JevInferRequest[] = [];
  constructor(private readonly opts: FakeJevClientOptions = {}) {}

  async infer(req: JevInferRequest): Promise<JevInferResult> {
    const start = Date.now();
    this.calls.push(req);
    if (this.opts.delayMs) await new Promise((r) => setTimeout(r, this.opts.delayMs));
    if (this.opts.error) throw this.opts.error;
    const r = rng(this.opts.seed ?? 1);
    const answers: Record<string, unknown> = {};
    for (const [name, q] of Object.entries(req.questions)) answers[name] = generate(q, r);
    Object.assign(answers, this.opts.answers);
    return { answers, latencyMs: Date.now() - start, model: req.model };
  }
}
