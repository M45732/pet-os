import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { z } from 'zod';

/**
 * The runner's identity: its Ed25519 private key, its runtime id and the server
 * key that signs task envelopes. Stored as a 0600 file in the state directory,
 * optionally encrypted with a passphrase (scrypt + AES-256-GCM).
 */
export const IdentitySchema = z.object({
  version: z.literal(1),
  serverUrl: z.url(),
  runtimeId: z.uuid(),
  name: z.string().min(1).max(50),
  runtimeMode: z.enum(['personal_local', 'personal_remote']),
  privateKey: z.string().min(40),
  serverPublicKey: z.string().length(43),
  pairedAt: z.iso.datetime(),
});
export type Identity = z.infer<typeof IdentitySchema>;

const SealedSchema = z.object({
  sealed: z.literal(1),
  salt: z.string(),
  iv: z.string(),
  tag: z.string(),
  data: z.string(),
});

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function keyFrom(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, SCRYPT);
}

export function serializeIdentity(id: Identity, passphrase: string | null): string {
  const plain = JSON.stringify(IdentitySchema.parse(id));
  if (!passphrase) return plain;
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(passphrase, salt), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return JSON.stringify({
    sealed: 1,
    salt: salt.toString('base64url'),
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    data: data.toString('base64url'),
  });
}

export function parseIdentity(text: string, passphrase: string | null): Identity {
  const raw: unknown = JSON.parse(text);
  const sealed = SealedSchema.safeParse(raw);
  if (!sealed.success) return IdentitySchema.parse(raw);
  if (!passphrase) throw new Error('the identity is encrypted: set PET_RUNNER_PASSPHRASE');
  const s = sealed.data;
  const decipher = createDecipheriv(
    'aes-256-gcm',
    keyFrom(passphrase, Buffer.from(s.salt, 'base64url')),
    Buffer.from(s.iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(s.tag, 'base64url'));
  let plain: string;
  try {
    plain = Buffer.concat([
      decipher.update(Buffer.from(s.data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new Error('wrong passphrase or damaged identity file');
  }
  return IdentitySchema.parse(JSON.parse(plain));
}
