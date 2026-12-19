import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

/**
 * Field-level encryption for passenger and customer PII.
 *
 * Format: v1.<keyId>.<iv b64url>.<tag b64url>.<ciphertext b64url>
 * AES-256-GCM with a random 96-bit IV per value. The record id is bound in as additional
 * authenticated data, so a ciphertext copied onto another row fails to decrypt.
 *
 * Production replaces the local key with KMS envelope encryption (same interface).
 */
export interface FieldCipher {
  readonly keyId: string;
  encrypt(plaintext: string, aad: string): string;
  decrypt(ciphertext: string, aad: string): string;
  /** Deterministic keyed hash for equality lookups (e.g. email), never reversible. */
  lookupHash(value: string): string;
}

export const FIELD_CIPHER = Symbol('FIELD_CIPHER');

export class LocalAesGcmCipher implements FieldCipher {
  private readonly key: Buffer;

  constructor(
    base64Key: string,
    private readonly hmacSecret: string,
    readonly keyId = 'local-1',
  ) {
    this.key = Buffer.from(base64Key, 'base64');
    if (this.key.length !== 32) throw new Error('FIELD_ENCRYPTION_KEY must decode to exactly 32 bytes');
  }

  encrypt(plaintext: string, aad: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return ['v1', this.keyId, iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
  }

  decrypt(ciphertext: string, aad: string): string {
    const parts = ciphertext.split('.');
    if (parts.length !== 5 || parts[0] !== 'v1') throw new Error('Unrecognised ciphertext format');
    const [, keyId, ivB64, tagB64, ctB64] = parts as [string, string, string, string, string];
    if (keyId !== this.keyId) throw new Error(`Ciphertext was encrypted with unknown key ${keyId}`);
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivB64, 'base64url'));
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64url')), decipher.final()]).toString('utf8');
  }

  lookupHash(value: string): string {
    return createHmac('sha256', this.hmacSecret).update(value.trim().toLowerCase()).digest('hex');
  }
}
