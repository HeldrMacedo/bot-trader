import { describe, it, expect } from 'vitest';
import { createCircuitBreaker } from '@/server/ai/circuitBreaker';

describe('circuitBreaker (IA)', () => {
  it('abre após N falhas consecutivas', () => {
    const cb = createCircuitBreaker();
    cb.recordFailure('s1');
    cb.recordFailure('s1');
    expect(cb.isOpen('s1', 3)).toBe(false);
    cb.recordFailure('s1');
    expect(cb.isOpen('s1', 3)).toBe(true);
  });

  it('sucesso zera a contagem', () => {
    const cb = createCircuitBreaker();
    cb.recordFailure('s1');
    cb.recordFailure('s1');
    cb.recordSuccess('s1');
    cb.recordFailure('s1');
    expect(cb.isOpen('s1', 3)).toBe(false);
  });

  it('estado por sessionId', () => {
    const cb = createCircuitBreaker();
    for (let i = 0; i < 3; i++) cb.recordFailure('a');
    expect(cb.isOpen('a', 3)).toBe(true);
    expect(cb.isOpen('b', 3)).toBe(false);
  });

  it('reset limpa a sessão', () => {
    const cb = createCircuitBreaker();
    for (let i = 0; i < 3; i++) cb.recordFailure('a');
    cb.reset('a');
    expect(cb.isOpen('a', 3)).toBe(false);
  });
});
