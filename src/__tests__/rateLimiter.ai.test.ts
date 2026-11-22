import { describe, it, expect } from 'vitest';
import { createRateLimiter } from '@/server/ai/rateLimiter';

function setup(globalRps = 20) {
  let t = 0;
  const rl = createRateLimiter({ now: () => t, globalRps });
  return { rl, advance: (ms: number) => (t += ms) };
}

describe('rateLimiter (IA)', () => {
  it('bucket por usuário: rajada de 5, 6ª negada', () => {
    const { rl } = setup();
    for (let i = 0; i < 5; i++) expect(rl.allow({ userId: 1, source: 'own_api_key' })).toBe(true);
    expect(rl.allow({ userId: 1, source: 'own_api_key' })).toBe(false);
  });

  it('reabastece 3 tokens/s', () => {
    const { rl, advance } = setup();
    for (let i = 0; i < 5; i++) rl.allow({ userId: 1, source: 'own_api_key' });
    advance(1000);
    for (let i = 0; i < 3; i++) expect(rl.allow({ userId: 1, source: 'own_api_key' })).toBe(true);
    expect(rl.allow({ userId: 1, source: 'own_api_key' })).toBe(false);
  });

  it('não excede a rajada ao ficar ocioso', () => {
    const { rl, advance } = setup();
    advance(60_000);
    for (let i = 0; i < 5; i++) expect(rl.allow({ userId: 1, source: 'own_api_key' })).toBe(true);
    expect(rl.allow({ userId: 1, source: 'own_api_key' })).toBe(false);
  });

  it('usuários independentes', () => {
    const { rl } = setup();
    for (let i = 0; i < 5; i++) rl.allow({ userId: 1, source: 'own_api_key' });
    expect(rl.allow({ userId: 2, source: 'own_api_key' })).toBe(true);
  });

  it('bucket global só consome para system_credits', () => {
    const { rl } = setup(2); // global burst 2
    // own_api_key não toca o global
    for (let u = 1; u <= 10; u++) expect(rl.allow({ userId: u, source: 'own_api_key' })).toBe(true);
    expect(rl.allow({ userId: 11, source: 'system_credits' })).toBe(true);
    expect(rl.allow({ userId: 12, source: 'system_credits' })).toBe(true);
    expect(rl.allow({ userId: 13, source: 'system_credits' })).toBe(false);
  });

  it('global negado não consome token do usuário (atômico)', () => {
    const { rl } = setup(1);
    expect(rl.allow({ userId: 1, source: 'system_credits' })).toBe(true); // global esgotado
    for (let i = 0; i < 10; i++) expect(rl.allow({ userId: 2, source: 'system_credits' })).toBe(false);
    // usuário 2 ainda tem os 5 tokens: via own_api_key passa 5x
    for (let i = 0; i < 5; i++) expect(rl.allow({ userId: 2, source: 'own_api_key' })).toBe(true);
  });

  it('global reabastece com o tempo', () => {
    const { rl, advance } = setup(1);
    expect(rl.allow({ userId: 1, source: 'system_credits' })).toBe(true);
    expect(rl.allow({ userId: 2, source: 'system_credits' })).toBe(false);
    advance(1000);
    expect(rl.allow({ userId: 2, source: 'system_credits' })).toBe(true);
  });

  it('usa JEV_GLOBAL_RPS do ambiente (default 20)', () => {
    const rl = createRateLimiter({ now: () => 0, env: { JEV_GLOBAL_RPS: '1' } });
    expect(rl.allow({ userId: 1, source: 'system_credits' })).toBe(true);
    expect(rl.allow({ userId: 2, source: 'system_credits' })).toBe(false);
    const rl2 = createRateLimiter({ now: () => 0, env: {} });
    let ok = 0;
    for (let u = 1; u <= 30; u++) if (rl2.allow({ userId: u, source: 'system_credits' })) ok++;
    expect(ok).toBe(20);
  });

  it('rejeita globalRps inválido', () => {
    expect(() => createRateLimiter({ now: () => 0, globalRps: 0 })).toThrow();
    expect(() => createRateLimiter({ now: () => 0, globalRps: NaN })).toThrow();
  });

  it('evicta buckets ociosos e cheios (>60s) sem alterar o comportamento', () => {
    const { rl, advance } = setup();
    for (let u = 1; u <= 100; u++) rl.allow({ userId: u, source: 'own_api_key' });
    expect(rl.size()).toBe(100);
    advance(61_000);
    rl.allow({ userId: 1000, source: 'own_api_key' });
    expect(rl.size()).toBe(1);
    for (let i = 0; i < 5; i++) expect(rl.allow({ userId: 1, source: 'own_api_key' })).toBe(true);
    expect(rl.allow({ userId: 1, source: 'own_api_key' })).toBe(false);
  });
});
