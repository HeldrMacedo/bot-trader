import { describe, it, expect, vi } from 'vitest';
import { resolveAiCredentials } from '@/server/ai/resolveAiCredentials';
import { ByokUnavailableError } from '@/server/ai/crypto';

function deps(o: any = {}) {
  return {
    prisma: { userAiCredential: { findUnique: vi.fn(async () => (o.row === undefined ? { ciphertext: 'c', iv: 'i', authTag: 't', keyVersion: 1 } : o.row)) } },
    creditService: {
      getBalance: vi.fn(async () => ({ balanceMilli: BigInt(5000), blocked: o.blocked ?? false })),
      // hasSufficientBalance real já checa blocked (pré-cheque único no caminho quente).
      hasSufficientBalance: vi.fn(async () => o.sufficient ?? !(o.blocked ?? false)),
    },
    env: o.env ?? { TYPESAFE_API_KEY: 'sys-ts', GEMINI_API_KEY: 'sys-gm' },
    isByokAvailable: vi.fn(() => o.byok ?? true),
    decryptSecret: vi.fn(() => { if (o.decryptFail) throw new Error('bad'); return 'user-key'; }),
  } as any;
}
const base = { userId: 1, provider: 'typesafe' as const, feature: 'f' };

describe('resolveAiCredentials', () => {
  it('BYOK com chave: descriptografa, não cobra', async () => {
    const d = deps();
    const r = await resolveAiCredentials({ ...base, accessSource: 'own_api_key' }, d);
    expect(r).toEqual({ ok: true, apiKey: 'user-key', source: 'own_api_key', chargeable: false });
    expect(d.prisma.userAiCredential.findUnique).toHaveBeenCalledWith({ where: { userId_provider: { userId: 1, provider: 'typesafe' } } });
  });
  it('BYOK sem chave: invalid_key', async () => {
    const r = await resolveAiCredentials({ ...base, accessSource: 'own_api_key' }, deps({ row: null }));
    expect(r).toEqual({ ok: false, reason: 'invalid_key' });
  });
  it('BYOK indisponível: byok_unavailable', async () => {
    const r = await resolveAiCredentials({ ...base, accessSource: 'own_api_key' }, deps({ byok: false }));
    expect(r).toEqual({ ok: false, reason: 'byok_unavailable' });
  });
  it('BYOK falha de decrypt: invalid_key', async () => {
    const r = await resolveAiCredentials({ ...base, accessSource: 'own_api_key' }, deps({ decryptFail: true }));
    expect(r).toEqual({ ok: false, reason: 'invalid_key' });
  });
  it('BYOK ByokUnavailableError no decrypt: byok_unavailable', async () => {
    const d = deps(); d.decryptSecret = vi.fn(() => { throw new ByokUnavailableError(); });
    const r = await resolveAiCredentials({ ...base, accessSource: 'own_api_key' }, d);
    expect(r).toEqual({ ok: false, reason: 'byok_unavailable' });
  });
  it('créditos com saldo: chave do sistema, chargeable', async () => {
    const r = await resolveAiCredentials({ ...base, accessSource: 'system_credits' }, deps());
    expect(r).toEqual({ ok: true, apiKey: 'sys-ts', source: 'system_credits', chargeable: true });
  });
  it('créditos: um único pré-cheque (hasSufficientBalance), sem getBalance redundante', async () => {
    const d = deps();
    await resolveAiCredentials({ ...base, accessSource: 'system_credits' }, d);
    expect(d.creditService.hasSufficientBalance).toHaveBeenCalledTimes(1);
    expect(d.creditService.getBalance).not.toHaveBeenCalled();
  });
  it('créditos gemini usa GEMINI_API_KEY', async () => {
    const r = await resolveAiCredentials({ ...base, provider: 'gemini', accessSource: 'system_credits' }, deps());
    expect(r).toMatchObject({ ok: true, apiKey: 'sys-gm' });
  });
  it('créditos sem saldo: no_credits', async () => {
    const r = await resolveAiCredentials({ ...base, accessSource: 'system_credits' }, deps({ sufficient: false }));
    expect(r).toEqual({ ok: false, reason: 'no_credits' });
  });
  it('conta bloqueada: no_credits', async () => {
    const r = await resolveAiCredentials({ ...base, accessSource: 'system_credits' }, deps({ blocked: true }));
    expect(r).toEqual({ ok: false, reason: 'no_credits' });
  });
  it('chave do sistema ausente: system_key_missing', async () => {
    const r = await resolveAiCredentials({ ...base, accessSource: 'system_credits' }, deps({ env: {} }));
    expect(r).toEqual({ ok: false, reason: 'system_key_missing' });
  });
});
