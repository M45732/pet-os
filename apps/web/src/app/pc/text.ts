import { catalogues, type MessageKey } from '@pet-agent/i18n';

const own = (group: object, name: string) => Object.hasOwn(group, name);

/** Why a command failed: named by the server, the PC or ChatGPT on the PC. */
export function failureKey(name: string | null): MessageKey {
  const { pcRemote, desktop } = catalogues.en;
  if (name && own(pcRemote.failure, name)) return `pcRemote.failure.${name}` as MessageKey;
  if (name && own(desktop.pc.failure, name)) return `desktop.pc.failure.${name}` as MessageKey;
  if (name && own(desktop.ai.failure, name)) return `desktop.ai.failure.${name}` as MessageKey;
  return 'errors.generic';
}

/** Why the server refused a request. */
export function refusalKey(message: string | null): MessageKey {
  return message && own(catalogues.en.pcRemote.error, message)
    ? (`pcRemote.error.${message}` as MessageKey)
    : 'errors.generic';
}
