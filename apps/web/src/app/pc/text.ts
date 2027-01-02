import { asksUser } from '@pet-agent/core';
import { catalogues, type MessageKey } from '@pet-agent/i18n';
import type { PcCommandView, PcRemoteStep } from '@pet-agent/protocol';

const own = (group: object, name: string) => Object.hasOwn(group, name);

/** Why a command failed: named by the server, the PC or ChatGPT on the PC. */
export function failureKey(name: string | null): MessageKey {
  const { pcRemote, desktop } = catalogues.en;
  if (name && own(pcRemote.failure, name)) return `pcRemote.failure.${name}` as MessageKey;
  if (name && own(desktop.pc.failure, name)) return `desktop.pc.failure.${name}` as MessageKey;
  if (name && own(desktop.ai.failure, name)) return `desktop.ai.failure.${name}` as MessageKey;
  return 'errors.generic';
}

export const failureOf = (c: PcCommandView): MessageKey | null =>
  c.status === 'failed' || c.status === 'expired' ? failureKey(c.failure) : null;

export const statusKey = (c: PcCommandView): MessageKey =>
  asksUser(c)
    ? 'desktop.pc.needsAnswer'
    : c.stopping
      ? 'pcRemote.stopping'
      : `pcRemote.status.${c.status}`;

export const stepResultKey = (state: PcRemoteStep['state']): MessageKey =>
  state.kind === 'done'
    ? `desktop.pc.outcome.${state.outcome}`
    : state.kind === 'failed'
      ? `desktop.pc.failure.${state.failure}`
      : 'pcRemote.running';

/** Why the server refused a request. */
export function refusalKey(message: string | null): MessageKey {
  return message && own(catalogues.en.pcRemote.error, message)
    ? (`pcRemote.error.${message}` as MessageKey)
    : 'errors.generic';
}
