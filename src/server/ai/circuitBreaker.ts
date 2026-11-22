// Circuit breaker por sessão (ARQUITETURA_IA.md 7.2). Abre após N falhas consecutivas. Server-only.

export interface CircuitBreaker {
  recordFailure(sessionId: string): void;
  /** Zera a contagem de falhas consecutivas. */
  recordSuccess(sessionId: string): void;
  isOpen(sessionId: string, threshold: number): boolean;
  /** Chamar ao encerrar a sessão. */
  reset(sessionId: string): void;
}

export function createCircuitBreaker(): CircuitBreaker {
  const failures = new Map<string, number>();
  return {
    recordFailure: (id) => { failures.set(id, (failures.get(id) ?? 0) + 1); },
    recordSuccess: (id) => { failures.delete(id); },
    isOpen: (id, threshold) => (failures.get(id) ?? 0) >= threshold,
    reset: (id) => { failures.delete(id); },
  };
}

export const circuitBreaker: CircuitBreaker = createCircuitBreaker();
