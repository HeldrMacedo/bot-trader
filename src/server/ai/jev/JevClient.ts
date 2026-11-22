// Contrato do cliente Jev (ARQUITETURA_IA.md seções 3 e 7.3). Servidor apenas.
import type { JevQuestion } from '@/app/services/ai/shared/jevQuestions';

export interface JevInferRequest {
  /** Modelo fixo (ex.: 'jev-1.14.0'). Aliases jev-latest/jev-preview são proibidos. */
  model: string;
  state: unknown;
  questions: Record<string, JevQuestion>;
  /** Orçamento TOTAL da chamada (todas as tentativas somadas), em ms. */
  timeoutMs: number;
  apiKey: string;
  /** Padrão 0. Com 1: uma nova tentativa, só em 429/529/rede, se couber no orçamento. */
  retries?: 0 | 1;
}

export interface JevUsage { input_tokens: number; output_tokens: number }

export interface JevInferResult {
  answers: Record<string, unknown>;
  latencyMs: number;
  /** Versão que de fato rodou (resposta); cai no modelo requisitado se ausente. */
  model: string;
  usage?: JevUsage;
}

export interface JevClient {
  infer(req: JevInferRequest): Promise<JevInferResult>;
}

export class JevTimeoutError extends Error {
  constructor(message = 'Jev: timeout') { super(message); this.name = 'JevTimeoutError'; }
}
export class JevRateLimitedError extends Error {
  constructor(public readonly status: number = 429, message = `Jev: rate limited (${status})`) {
    super(message); this.name = 'JevRateLimitedError';
  }
}
export class JevBadRequestError extends Error {
  constructor(message = 'Jev: requisição inválida', public readonly status?: number) {
    super(message); this.name = 'JevBadRequestError';
  }
}
export class JevUpstreamError extends Error {
  constructor(
    message = 'Jev: erro upstream',
    public readonly status?: number,
    /** true quando a falha foi de rede (fetch TypeError); elegível a retry. */
    public readonly network = false,
  ) { super(message); this.name = 'JevUpstreamError'; }
}
/** Resposta 2xx malformada. Subclasse de JevUpstreamError: quem trata upstream já a cobre. */
export class JevResponseFormatError extends JevUpstreamError {
  constructor(message = 'Jev: formato de resposta inesperado') {
    super(message, undefined, false); this.name = 'JevResponseFormatError';
  }
}
