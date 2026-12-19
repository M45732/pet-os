import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Envelope encryption for BYOK keys (ADR 0008). A fresh 256-bit data key per
 * secret encrypts the secret with AES-256-GCM; the KEK wraps the data key.
 * The associated data binds the ciphertext to its owner, provider and row.
 */

export interface Kek {
  id: string;
  key: Buffer;
}

export interface EncryptedSecret {
  keyId: string;
  /** base64url(nonce ‖ tag ‖ wrapped data key) */
  wrappedKey: string;
  /** base64url nonce of the secret encryption */
  nonce: string;
  /** base64url(tag ‖ ciphertext) */
  ciphertext: string;
}

const b64 = (b: Buffer) => b.toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url');

/** Parses `CREDENTIALS_KEK` (base64, 32 bytes) and `CREDENTIALS_KEK_ID`. */
export function kekFromEnv(value: string | undefined, id: string | undefined): Kek | null {
  if (!value) return null;
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('CREDENTIALS_KEK must be 32 bytes, base64 encoded');
  const keyId = id && /^[A-Za-z0-9_-]{1,32}$/.test(id) ? id : 'k1';
  return { id: keyId, key };
}

function seal(key: Buffer, plaintext: Buffer, aad: Buffer): { nonce: Buffer; sealed: Buffer } {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { nonce, sealed: Buffer.concat([cipher.getAuthTag(), ct]) };
}

function open(key: Buffer, nonce: Buffer, sealed: Buffer, aad: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(aad);
  decipher.setAuthTag(sealed.subarray(0, 16));
  return Buffer.concat([decipher.update(sealed.subarray(16)), decipher.final()]);
}

export function credentialAad(userId: string, provider: string, connectionId: string): string {
  return `pet-agent:provider-credential:v1:${userId}:${provider}:${connectionId}`;
}

export function encryptSecret(kek: Kek, secret: string, aad: string): EncryptedSecret {
  const dataKey = randomBytes(32);
  const aadBuf = Buffer.from(aad, 'utf8');
  const body = seal(dataKey, Buffer.from(secret, 'utf8'), aadBuf);
  const wrap = seal(kek.key, dataKey, Buffer.from(`wrap:${aad}`, 'utf8'));
  dataKey.fill(0);
  return {
    keyId: kek.id,
    wrappedKey: b64(Buffer.concat([wrap.nonce, wrap.sealed])),
    nonce: b64(body.nonce),
    ciphertext: b64(body.sealed),
  };
}

/** Throws if the KEK, the AAD or any byte of the stored values does not match. */
export function decryptSecret(keks: readonly Kek[], enc: EncryptedSecret, aad: string): string {
  const kek = keks.find((k) => k.id === enc.keyId);
  if (!kek) throw new Error(`unknown key id ${enc.keyId}`);
  const wrapped = unb64(enc.wrappedKey);
  const dataKey = open(
    kek.key,
    wrapped.subarray(0, 12),
    wrapped.subarray(12),
    Buffer.from(`wrap:${aad}`, 'utf8'),
  );
  try {
    return open(
      dataKey,
      unb64(enc.nonce),
      unb64(enc.ciphertext),
      Buffer.from(aad, 'utf8'),
    ).toString('utf8');
  } finally {
    dataKey.fill(0);
  }
}

/** Last four characters for the UI; never more. */
export function keyHint(secret: string): string {
  return `…${secret.slice(-4)}`;
}

/** Stable request hash for idempotency (same as the web handlers). */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
