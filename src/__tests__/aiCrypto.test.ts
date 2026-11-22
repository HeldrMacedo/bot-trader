import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomBytes } from 'crypto';
import {
  isByokAvailable,
  encryptSecret,
  decryptSecret,
  last4Of,
  ByokUnavailableError,
} from '../server/ai/crypto';

const ORIGINAL = process.env.AI_CREDENTIALS_KEY;

beforeEach(() => {
  process.env.AI_CREDENTIALS_KEY = randomBytes(32).toString('base64');
});

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.AI_CREDENTIALS_KEY;
  else process.env.AI_CREDENTIALS_KEY = ORIGINAL;
});

describe('ai crypto (BYOK)', () => {
  it('round-trip', () => {
    const secret = 'sk-test-1234567890abcdef';
    const enc = encryptSecret(secret);
    expect(enc.keyVersion).toBe(1);
    expect(enc.ciphertext).not.toContain(secret);
    expect(decryptSecret(enc)).toBe(secret);
  });

  it('IV diferente a cada encrypt', () => {
    const a = encryptSecret('same');
    const b = encryptSecret('same');
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('authTag adulterado falha', () => {
    const enc = encryptSecret('segredo-xyz');
    const tag = Buffer.from(enc.authTag, 'base64');
    tag[0] ^= 0xff;
    expect(() => decryptSecret({ ...enc, authTag: tag.toString('base64') })).toThrow();
  });

  it('ciphertext adulterado falha', () => {
    const enc = encryptSecret('segredo-xyz');
    const ct = Buffer.from(enc.ciphertext, 'base64');
    ct[0] ^= 0xff;
    expect(() => decryptSecret({ ...enc, ciphertext: ct.toString('base64') })).toThrow();
  });

  it('authTag truncado (prefixo válido) é rejeitado', () => {
    const enc = encryptSecret('segredo-xyz');
    const tag = Buffer.from(enc.authTag, 'base64').subarray(0, 8);
    expect(() => decryptSecret({ ...enc, authTag: tag.toString('base64') })).toThrow();
  });

  it('iv com tamanho diferente de 12 bytes é rejeitado', () => {
    const enc = encryptSecret('segredo-xyz');
    const iv = Buffer.from(enc.iv, 'base64').subarray(0, 8);
    expect(() => decryptSecret({ ...enc, iv: iv.toString('base64') })).toThrow();
  });

  it('chave mestra diferente falha ao decifrar', () => {
    const enc = encryptSecret('segredo-xyz');
    process.env.AI_CREDENTIALS_KEY = randomBytes(32).toString('base64');
    expect(() => decryptSecret(enc)).toThrow();
  });

  it('sem AI_CREDENTIALS_KEY: indisponível e encrypt/decrypt lançam', () => {
    const enc = encryptSecret('x-secret');
    delete process.env.AI_CREDENTIALS_KEY;
    expect(isByokAvailable()).toBe(false);
    expect(() => encryptSecret('abc')).toThrow(ByokUnavailableError);
    expect(() => decryptSecret(enc)).toThrow(ByokUnavailableError);
  });

  it('chave com tamanho inválido é indisponível', () => {
    process.env.AI_CREDENTIALS_KEY = randomBytes(16).toString('base64');
    expect(isByokAvailable()).toBe(false);
    expect(() => encryptSecret('abc')).toThrow(ByokUnavailableError);
  });

  it('chave válida: disponível', () => {
    expect(isByokAvailable()).toBe(true);
  });

  it('erro não vaza segredo nem chave', () => {
    const key = 'not-a-valid-key';
    process.env.AI_CREDENTIALS_KEY = key;
    try {
      encryptSecret('super-secret-value');
      expect.unreachable();
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).not.toContain('super-secret-value');
      expect(msg).not.toContain(key);
    }
  });

  it('last4', () => {
    expect(last4Of('sk-abcdef1234')).toBe('1234');
    expect(encryptSecret('sk-abcdef1234').last4).toBe('1234');
  });

  it('last4 de segredo curto (<4) devolve vazio para não vazar o segredo', () => {
    expect(last4Of('abc')).toBe('');
    expect(last4Of('abcd')).toBe('abcd');
  });

  it('iv e authTag cabem em VarChar(32)', () => {
    const enc = encryptSecret('qualquer-coisa');
    expect(enc.iv.length).toBeLessThanOrEqual(32);
    expect(enc.authTag.length).toBeLessThanOrEqual(32);
    expect(Buffer.from(enc.iv, 'base64')).toHaveLength(12);
  });
});
