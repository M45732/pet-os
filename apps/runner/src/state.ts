import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { RunnerAuditEntry } from '@pet-agent/agent';
import { parseIdentity, serializeIdentity, type Identity } from './identity';

/**
 * Files in the state directory (default ~/.pet-runner, mode 0700):
 * identity.json (0600), PAUSED (local kill switch), audit.jsonl (no content).
 */
export function createState(dir: string, passphrase: string | null) {
  const identityPath = join(dir, 'identity.json');
  const pausePath = join(dir, 'PAUSED');
  const auditPath = join(dir, 'audit.jsonl');
  const ensureDir = () => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  };
  return {
    dir,
    hasIdentity: () => existsSync(identityPath),
    loadIdentity(): Identity | null {
      if (!existsSync(identityPath)) return null;
      return parseIdentity(readFileSync(identityPath, 'utf8'), passphrase);
    },
    saveIdentity(id: Identity) {
      ensureDir();
      writeFileSync(identityPath, serializeIdentity(id, passphrase), { mode: 0o600 });
      chmodSync(identityPath, 0o600);
    },
    /** Forget the key locally. The server side is revoked in the web app. */
    removeIdentity() {
      rmSync(identityPath, { force: true });
    },
    isPausedByFile: () => existsSync(pausePath),
    setPaused(paused: boolean) {
      ensureDir();
      if (paused) writeFileSync(pausePath, `${new Date().toISOString()}\n`, { mode: 0o600 });
      else rmSync(pausePath, { force: true });
    },
    audit(entry: RunnerAuditEntry) {
      ensureDir();
      appendFileSync(auditPath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    },
    auditPath,
  };
}

export type RunnerState = ReturnType<typeof createState>;
