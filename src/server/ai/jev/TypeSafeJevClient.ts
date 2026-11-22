// Adapter próprio (fetch + AbortController); o SDK oficial faz retry automático e estoura o
// orçamento do gate (ARQUITETURA_IA.md seção 3). Nunca coloca a apiKey em mensagens de erro.
import type { JevQuestion } from '@/app/services/ai/shared/jevQuestions';
import {
  JevBadRequestError, JevRateLimitedError, JevResponseFormatError, JevTimeoutError, JevUpstreamError,
  type JevClient, type JevUsage, type JevInferRequest, type JevInferResult,
} from './JevClient';

export const JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
export const RETRY_BACKOFF_MS = 200;
const FORBIDDEN_MODEL = /^jev-(latest|preview)/;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function validAnswer(q: JevQuestion, a: unknown): boolean {
  if (!isObj(a)) return false;
  switch (q.type) {
    case 'noul':
      return isNum(a.noul) && a.noul >= 0 && a.noul <= 1;
    case 'score':
      // probabilities: objeto { "0": p, "1": p, ... } (não array); score fracionário.
      return isNum(a.score) && isObj(a.probabilities) && Object.values(a.probabilities).every(isNum)
        && isNum(a.confidence) && (a.legend === undefined || isObj(a.legend));
    case 'choice':
      return typeof a.choice === 'string' && isObj(a.probabilities)
        && Object.values(a.probabilities).every(isNum) && isNum(a.confidence);
    default:
      return false;
  }
}

/** Resposta oficial: `{ model, answers: { <nome>: { type, ... } }, usage }`. */
function validate(body: unknown, questions: Record<string, JevQuestion>): ParsedBody {
  if (!isObj(body) || !isObj(body.answers)) throw new JevResponseFormatError('Jev: resposta sem "answers"');
  for (const [name, q] of Object.entries(questions)) {
    if (!validAnswer(q, body.answers[name])) {
      throw new JevResponseFormatError(`Jev: resposta inválida para a pergunta "${name}"`);
    }
  }
  const usage = isObj(body.usage) && isNum(body.usage.input_tokens) && isNum(body.usage.output_tokens)
    ? { input_tokens: body.usage.input_tokens, output_tokens: body.usage.output_tokens }
    : undefined;
  return {
    answers: body.answers,
    model: typeof body.model === 'string' && body.model ? body.model : undefined,
    usage,
  };
}

interface ParsedBody { answers: Record<string, unknown>; model?: string; usage?: JevUsage }

export interface TypeSafeJevClientOptions {
  sleep?: (ms: number) => Promise<void>;
}

export class TypeSafeJevClient implements JevClient {
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: TypeSafeJevClientOptions = {}) {
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async infer(req: JevInferRequest): Promise<JevInferResult> {
    if (FORBIDDEN_MODEL.test(req.model)) {
      throw new JevBadRequestError(`Jev: modelo "${req.model}" proibido (use versão fixa)`);
    }
    const start = Date.now();
    const deadline = start + req.timeoutMs;
    try {
      const p = await this.attempt(req, deadline);
      return this.result(p, req, start);
    } catch (err) {
      const retryable = err instanceof JevRateLimitedError || (err instanceof JevUpstreamError && err.network);
      // Orçamento total: a 2ª tentativa só ocorre se sobrar tempo além do backoff.
      if (!(req.retries === 1 && retryable) || deadline - Date.now() <= RETRY_BACKOFF_MS) throw err;
      await this.sleep(RETRY_BACKOFF_MS);
      const p = await this.attempt(req, deadline);
      return this.result(p, req, start);
    }
  }

  private result(p: ParsedBody, req: JevInferRequest, start: number): JevInferResult {
    const r: JevInferResult = { answers: p.answers, latencyMs: Date.now() - start, model: p.model ?? req.model };
    if (p.usage) r.usage = p.usage;
    return r;
  }

  private async attempt(req: JevInferRequest, deadline: number): Promise<ParsedBody> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(1, deadline - Date.now()));
    try {
      let res: Response;
      try {
        res = await fetch(JEV_ENDPOINT, {
          method: 'POST',
          headers: { Authorization: `Bearer ${req.apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: req.model, state: req.state, questions: req.questions }),
          signal: ctrl.signal,
        });
      } catch (e) {
        if (ctrl.signal.aborted || (e as Error)?.name === 'AbortError') throw new JevTimeoutError();
        // Mensagem genérica: a original pode conter detalhes de header.
        throw new JevUpstreamError('Jev: falha de rede', undefined, true);
      }
      const s = res.status;
      if (s === 429 || s === 529) throw new JevRateLimitedError(s);
      if (s === 400 || s === 422) throw new JevBadRequestError(`Jev: requisição inválida (${s})`, s);
      if (!res.ok) throw new JevUpstreamError(`Jev: HTTP ${s}`, s, false);
      let body: unknown;
      try {
        body = await res.json();
      } catch (e) {
        if (ctrl.signal.aborted || (e as Error)?.name === 'AbortError') throw new JevTimeoutError();
        throw new JevResponseFormatError('Jev: resposta não é JSON');
      }
      return validate(body, req.questions);
    } finally {
      clearTimeout(timer);
    }
  }
}
