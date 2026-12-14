/**
 * Splits large values across several keys. Expo Secure Store warns above ~2 KB per
 * value, and a Supabase session (JWT + refresh token + user) is often larger.
 * Pure over an injected key-value store so it can be unit-tested.
 */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export const CHUNK_SIZE = 1800;

/** Secure Store keys allow only [A-Za-z0-9._-]. */
export function safeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, '_');
}

export function createChunkedStorage(store: KeyValueStore, chunkSize = CHUNK_SIZE): KeyValueStore {
  const countKey = (k: string) => `${safeKey(k)}.n`;
  const partKey = (k: string, i: number) => `${safeKey(k)}.${i}`;

  async function removeItem(key: string) {
    const n = Number((await store.getItem(countKey(key))) ?? '0');
    for (let i = 0; i < n; i++) await store.removeItem(partKey(key, i));
    await store.removeItem(countKey(key));
  }

  return {
    async getItem(key) {
      const raw = await store.getItem(countKey(key));
      if (raw === null) return null;
      const n = Number(raw);
      const parts: string[] = [];
      for (let i = 0; i < n; i++) {
        const part = await store.getItem(partKey(key, i));
        if (part === null) return null; // incomplete write: treat as signed out
        parts.push(part);
      }
      return parts.join('');
    },
    async setItem(key, value) {
      await removeItem(key);
      const n = Math.max(1, Math.ceil(value.length / chunkSize));
      for (let i = 0; i < n; i++)
        await store.setItem(partKey(key, i), value.slice(i * chunkSize, (i + 1) * chunkSize));
      await store.setItem(countKey(key), String(n));
    },
    removeItem,
  };
}
