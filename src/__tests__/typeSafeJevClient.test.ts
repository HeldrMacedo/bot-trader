import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { TypeSafeJevClient } from '@/server/ai/jev/TypeSafeJevClient';
import {
  JevTimeoutError, JevRateLimitedError, JevBadRequestError, JevUpstreamError, JevResponseFormatError, JevAuthError,
} from '@/server/ai/jev/JevClient';
import { JEV_QUESTIONS_V1, type JevQuestion } from '@/app/services/ai/shared/jevQuestions';

const KEY = 'sk-secret-12345';
const questions: Record<string, JevQuestion> = { ...JEV_QUESTIONS_V1 };
const goodAnswers = {
  approve_entry: { type: 'noul', noul: 0.9 },
  market_risk: {
    type: 'score', score: 1.2, confidence: 0.8, legend: { '0': 'a', '1': 'b' },
    probabilities: { '0': 0.1, '1': 0.7, '2': 0.1, '3': 0.05, '4': 0.05 },
  },
  recommended_mode: { type: 'choice', choice: 'single', probabilities: { single: 0.8, combo: 0.1, skip: 0.1 }, confidence: 0.7 },
  any_mode_fits: { type: 'noul', noul: 0.8 },
};
const goodBody = { model: 'jev-1.14.2', answers: goodAnswers, usage: { input_tokens: 300, output_tokens: 0 } };
const ok = (body: unknown = goodBody) =>
  ({ ok: true, status: 200, json: async () => body }) as any;
const status = (s: number) => ({ ok: false, status: s, json: async () => ({}) }) as any;
const req = (extra: object = {}) => ({
  model: 'jev-1.14.0', state: { a: 1 }, questions, timeoutMs: 400, apiKey: KEY, ...extra,
});

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('TypeSafeJevClient', () => {
  it('envia POST com headers e corpo corretos', async () => {
    fetchMock.mockResolvedValue(ok());
    const r = await new TypeSafeJevClient().infer(req());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.typesafe.ai/v1/systemone');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ model: 'jev-1.14.0', state: { a: 1 }, questions });
    expect(r.answers).toEqual(goodAnswers);
    expect(r.model).toBe('jev-1.14.2'); // versão que de fato rodou
    expect(r.usage).toEqual({ input_tokens: 300, output_tokens: 0 });
    expect(typeof r.latencyMs).toBe('number');
  });

  it('usa o model requisitado quando a resposta não traz model', async () => {
    fetchMock.mockResolvedValue(ok({ answers: goodAnswers }));
    const r = await new TypeSafeJevClient().infer(req());
    expect(r.model).toBe('jev-1.14.0');
    expect(r.usage).toBeUndefined();
  });

  it('rejeita jev-LATEST e com espaços antes de chamar fetch', async () => {
    for (const model of ['JEV-LATEST', '  jev-latest', 'Jev-Preview']) {
      await expect(new TypeSafeJevClient().infer(req({ model }))).rejects.toBeInstanceOf(JevBadRequestError);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('2ª tentativa usa o orçamento restante: timeout total ~timeoutMs', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(status(429)).mockImplementationOnce((_u: string, init: any) =>
      new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('a'), { name: 'AbortError' })))));
    const p = new TypeSafeJevClient().infer(req({ retries: 1, timeoutMs: 800 }));
    const assertion = expect(p).rejects.toBeInstanceOf(JevTimeoutError);
    await vi.advanceTimersByTimeAsync(799);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2);
    await assertion;
  });

  it('rejeita jev-latest/jev-preview sem chamar fetch', async () => {
    for (const model of ['jev-latest', 'jev-preview', 'jev-preview-2']) {
      await expect(new TypeSafeJevClient().infer(req({ model }))).rejects.toBeInstanceOf(JevBadRequestError);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('aborta no timeout e lança JevTimeoutError', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_u: string, init: any) => new Promise((_res, rej) => {
      init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const p = new TypeSafeJevClient().infer(req({ retries: 1 }));
    const assertion = expect(p).rejects.toBeInstanceOf(JevTimeoutError);
    await vi.advanceTimersByTimeAsync(401);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(1); // nunca retry em timeout
  });

  it.each([[429], [529]])('mapeia %i para JevRateLimitedError', async (s) => {
    fetchMock.mockResolvedValue(status(s));
    await expect(new TypeSafeJevClient().infer(req())).rejects.toBeInstanceOf(JevRateLimitedError);
  });

  it.each([[400], [422]])('mapeia %i para JevBadRequestError', async (s) => {
    fetchMock.mockResolvedValue(status(s));
    await expect(new TypeSafeJevClient().infer(req())).rejects.toBeInstanceOf(JevBadRequestError);
  });

  it.each([[401], [403]])('mapeia %i para JevAuthError (com status), sem retry', async (s) => {
    fetchMock.mockResolvedValue(status(s));
    const e = await new TypeSafeJevClient({ sleep: async () => {} }).infer(req({ retries: 1, timeoutMs: 5000 })).catch((x) => x);
    expect(e).toBeInstanceOf(JevAuthError);
    expect(e).not.toBeInstanceOf(JevUpstreamError);
    expect(e.status).toBe(s);
    expect(String(e.message)).not.toContain(KEY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['jev-1.14.2', 'jev-1.14.2'],
    ['jev-' + 'x'.repeat(17), 'jev-1.14.0'], // > 20 chars (VarChar(20)) cai no requisitado
    ['gpt-4', 'jev-1.14.0'],
    ['jev-', 'jev-1.14.0'],
    ['jev-1.14 0', 'jev-1.14.0'],
  ])('model da resposta %s vira %s', async (model, expected) => {
    fetchMock.mockResolvedValue(ok({ ...goodBody, model }));
    const r = await new TypeSafeJevClient().infer(req());
    expect(r.model).toBe(expected);
    expect(r.model.length).toBeLessThanOrEqual(20);
  });

  it('mapeia outros não-2xx para JevUpstreamError', async () => {
    fetchMock.mockResolvedValue(status(500));
    const e = await new TypeSafeJevClient().infer(req()).catch((x) => x);
    expect(e).toBeInstanceOf(JevUpstreamError);
    expect(e.network).toBe(false);
    expect(e.status).toBe(500);
  });

  it('erro de rede vira JevUpstreamError com network=true', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const e = await new TypeSafeJevClient().infer(req()).catch((x) => x);
    expect(e).toBeInstanceOf(JevUpstreamError);
    expect(e.network).toBe(true);
  });

  it('zero retry por padrão', async () => {
    fetchMock.mockResolvedValue(status(429));
    await expect(new TypeSafeJevClient().infer(req())).rejects.toBeInstanceOf(JevRateLimitedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries=1 refaz uma vez após backoff de 200ms em 429', async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    fetchMock.mockResolvedValueOnce(status(429)).mockResolvedValueOnce(ok());
    const r = await new TypeSafeJevClient({ sleep }).infer(req({ retries: 1, timeoutMs: 800 }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(200);
    expect(r.answers).toEqual(goodAnswers);
  });

  it('retries=1 refaz em 529 e rede, mas só uma vez', async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    fetchMock.mockResolvedValueOnce(status(529)).mockRejectedValueOnce(new TypeError('x'));
    await expect(new TypeSafeJevClient({ sleep }).infer(req({ retries: 1, timeoutMs: 800 })))
      .rejects.toBeInstanceOf(JevUpstreamError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([[400], [422], [500], [503]])('retries=1 não refaz em %i', async (s) => {
    fetchMock.mockResolvedValue(status(s));
    await new TypeSafeJevClient({ sleep: async () => {} }).infer(req({ retries: 1, timeoutMs: 800 })).catch(() => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('não refaz quando o orçamento total não comporta o backoff', async () => {
    fetchMock.mockResolvedValue(status(429));
    await expect(new TypeSafeJevClient({ sleep: async () => {} }).infer(req({ retries: 1, timeoutMs: 150 })))
      .rejects.toBeInstanceOf(JevRateLimitedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe('validação da resposta', () => {
    const bad: Array<[string, unknown]> = [
      ['sem answers', {}],
      ['answers não-objeto', { answers: 'x' }],
      ['pergunta ausente', { answers: { ...goodAnswers, market_risk: undefined } }],
      ['noul fora de 0..1', { answers: { ...goodAnswers, approve_entry: { noul: 1.5 } } }],
      ['noul não numérico', { answers: { ...goodAnswers, approve_entry: { noul: 'sim' } } }],
      ['score sem probabilities', { answers: { ...goodAnswers, market_risk: { score: 1, confidence: 0.5 } } }],
      ['score probabilities vazio', { answers: { ...goodAnswers, market_risk: { ...goodAnswers.market_risk, probabilities: {} } } }],
      ['score com nível faltando', { answers: { ...goodAnswers, market_risk: { ...goodAnswers.market_risk, probabilities: { '0': 1, '1': 0, '2': 0, '3': 0 } } } }],
      ['choice probabilities vazio', { answers: { ...goodAnswers, recommended_mode: { ...goodAnswers.recommended_mode, probabilities: {} } } }],
      ['choice com rótulo faltando', { answers: { ...goodAnswers, recommended_mode: { ...goodAnswers.recommended_mode, probabilities: { single: 1, combo: 0 } } } }],
      ['choice fora dos criteria', { answers: { ...goodAnswers, recommended_mode: { ...goodAnswers.recommended_mode, choice: 'xyz' } } }],
      ['type diferente da pergunta', { answers: { ...goodAnswers, approve_entry: { type: 'choice', noul: 0.9 } } }],
      ['score com probabilities array', { answers: { ...goodAnswers, market_risk: { ...goodAnswers.market_risk, probabilities: [0.5, 0.5] } } }],
      ['choice com probabilities array', { answers: { ...goodAnswers, recommended_mode: { choice: 'single', probabilities: [1], confidence: 1 } } }],
      ['choice sem confidence', { answers: { ...goodAnswers, recommended_mode: { choice: 'single', probabilities: { single: 1 } } } }],
    ];
    it.each(bad)('rejeita: %s', async (_n, body) => {
      fetchMock.mockResolvedValue(ok(body));
      await expect(new TypeSafeJevClient().infer(req())).rejects.toBeInstanceOf(JevResponseFormatError);
    });

    it('JSON inválido vira JevResponseFormatError', async () => {
      fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } });
      await expect(new TypeSafeJevClient().infer(req())).rejects.toBeInstanceOf(JevResponseFormatError);
    });

    it('JevResponseFormatError é JevUpstreamError', async () => {
      fetchMock.mockResolvedValue(ok({}));
      await expect(new TypeSafeJevClient().infer(req())).rejects.toBeInstanceOf(JevUpstreamError);
    });
  });

  it('nunca inclui a apiKey nas mensagens de erro', async () => {
    const cases = [status(500), status(429), status(400), ok({}), ];
    for (const c of cases) {
      fetchMock.mockResolvedValueOnce(c);
      const e = await new TypeSafeJevClient().infer(req()).catch((x) => x);
      expect(String(e.message)).not.toContain(KEY);
    }
    fetchMock.mockRejectedValueOnce(new TypeError(`bad header Bearer ${KEY}`));
    const e = await new TypeSafeJevClient().infer(req()).catch((x) => x);
    expect(String(e.message)).not.toContain(KEY);
  });
});
