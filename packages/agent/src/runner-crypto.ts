import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import {
  runnerEnvelopeSigningInput,
  runnerRequestSigningInput,
  type RunnerTaskEnvelope,
} from '@pet-agent/protocol';
import { sha256Hex } from './crypto';

/**
 * Ed25519 signatures for the Personal Runner protocol (ADR 0009). The runner signs
 * every request with its own key; the server signs every task envelope with its key.
 * Public keys travel as raw 32 bytes in base64url, private keys as PKCS#8 DER base64url.
 */

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export interface Ed25519KeyPair {
  publicKey: string;
  privateKey: string;
}

export function generateEd25519KeyPair(): Ed25519KeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey: rawPublicKey(publicKey),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
  };
}

function rawPublicKey(key: KeyObject): string {
  return key
    .export({ format: 'der', type: 'spki' })
    .subarray(SPKI_ED25519_PREFIX.length)
    .toString('base64url');
}

export function privateKeyObject(pkcs8: string): KeyObject {
  const key = createPrivateKey({
    key: Buffer.from(pkcs8, 'base64url'),
    format: 'der',
    type: 'pkcs8',
  });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('not an Ed25519 private key');
  return key;
}

export function publicKeyObject(raw: string): KeyObject {
  const bytes = Buffer.from(raw, 'base64url');
  if (bytes.length !== 32) throw new Error('Ed25519 public key must be 32 bytes');
  return createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, bytes]),
    format: 'der',
    type: 'spki',
  });
}

export function publicKeyOf(pkcs8: string): string {
  return rawPublicKey(createPublicKey(privateKeyObject(pkcs8)));
}

function signText(privateKey: KeyObject, text: string): string {
  return sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64url');
}

function verifyText(publicKey: KeyObject, text: string, signature: string): boolean {
  try {
    const sig = Buffer.from(signature, 'base64url');
    if (sig.length !== 64) return false;
    return verify(null, Buffer.from(text, 'utf8'), publicKey, sig);
  } catch {
    return false;
  }
}

export interface RequestParts {
  method: string;
  path: string;
  runtimeId: string;
  seq: number;
  body: string;
}

function requestInput(p: RequestParts): string {
  return runnerRequestSigningInput({
    method: p.method,
    path: p.path,
    runtimeId: p.runtimeId,
    seq: p.seq,
    bodySha256: sha256Hex(p.body),
  });
}

export function signRunnerRequest(privateKey: KeyObject, parts: RequestParts): string {
  return signText(privateKey, requestInput(parts));
}

export function verifyRunnerRequest(
  publicKeyRaw: string,
  parts: RequestParts,
  signature: string,
): boolean {
  let key: KeyObject;
  try {
    key = publicKeyObject(publicKeyRaw);
  } catch {
    return false;
  }
  return verifyText(key, requestInput(parts), signature);
}

export function signEnvelope(serverKey: KeyObject, payload: string): RunnerTaskEnvelope {
  return { payload, signature: signText(serverKey, runnerEnvelopeSigningInput(payload)) };
}

export function verifyEnvelope(serverPublicKeyRaw: string, envelope: RunnerTaskEnvelope): boolean {
  let key: KeyObject;
  try {
    key = publicKeyObject(serverPublicKeyRaw);
  } catch {
    return false;
  }
  return verifyText(key, runnerEnvelopeSigningInput(envelope.payload), envelope.signature);
}

/** `RUNNER_SIGNING_KEY`: PKCS#8 Ed25519 key, base64url (generate with `pnpm runner:keygen`). */
export function runnerSigningKeyFromEnv(value: string | undefined): KeyObject | null {
  if (!value) return null;
  return privateKeyObject(value.trim());
}

export function rawPublicKeyOfKey(key: KeyObject): string {
  return rawPublicKey(createPublicKey(key));
}
