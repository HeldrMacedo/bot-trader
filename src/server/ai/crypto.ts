import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
export const CURRENT_KEY_VERSION = 1 as const;

export class ByokUnavailableError extends Error {
  constructor(message = 'BYOK indisponível: AI_CREDENTIALS_KEY ausente ou inválida') {
    super(message);
    this.name = 'ByokUnavailableError';
  }
}

export interface EncryptedSecret {
  ciphertext: string; // base64
  iv: string; // base64 (12 bytes -> 16 chars)
  authTag: string; // base64 (16 bytes -> 24 chars)
  keyVersion: 1;
  last4: string;
}

/** Lê a chave mestra em tempo de chamada; null se ausente ou não tiver 32 bytes. */
function readMasterKey(): Buffer | null {
  const raw = process.env.AI_CREDENTIALS_KEY;
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64');
  return key.length === KEY_BYTES ? key : null;
}

function requireKey(): Buffer {
  const key = readMasterKey();
  if (!key) throw new ByokUnavailableError();
  return key;
}

export function isByokAvailable(): boolean {
  return readMasterKey() !== null;
}

/**
 * Últimos 4 caracteres do segredo. Para segredos com menos de 4 caracteres
 * retorna '' (não expor o segredo inteiro).
 */
export function last4Of(plain: string): string {
  const chars = Array.from(plain);
  return chars.length >= 4 ? chars.slice(-4).join('') : '';
}

export function encryptSecret(plain: string): EncryptedSecret {
  const key = requireKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    keyVersion: CURRENT_KEY_VERSION,
    last4: last4Of(plain),
  };
}

export function decryptSecret(input: {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}): string {
  if (input.keyVersion !== CURRENT_KEY_VERSION) {
    throw new Error(`keyVersion não suportada: ${input.keyVersion}`);
  }
  const key = requireKey();
  const iv = Buffer.from(input.iv, 'base64');
  const authTag = Buffer.from(input.authTag, 'base64');
  if (iv.length !== IV_BYTES) throw new Error('iv inválido');
  if (authTag.length !== TAG_BYTES) throw new Error('authTag inválido');
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(authTag);
  return Buffer.concat([
    decipher.update(Buffer.from(input.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
