import { describe, expect, it } from 'vitest';
import { createChunkedStorage, safeKey, type KeyValueStore } from './chunked-storage';

function memory(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    removeItem: async (k) => void data.delete(k),
  };
}

describe('createChunkedStorage', () => {
  it('round-trips values larger than one chunk', async () => {
    const mem = memory();
    const s = createChunkedStorage(mem, 10);
    const value = 'x'.repeat(35);
    await s.setItem('sb-auth-token', value);
    expect(await s.getItem('sb-auth-token')).toBe(value);
    expect(mem.data.get('sb-auth-token.n')).toBe('4');
  });
  it('removes old chunks when a value shrinks', async () => {
    const mem = memory();
    const s = createChunkedStorage(mem, 10);
    await s.setItem('k', 'y'.repeat(30));
    await s.setItem('k', 'short');
    expect([...mem.data.keys()].sort()).toEqual(['k.0', 'k.n']);
  });
  it('returns null for missing or incomplete values', async () => {
    const mem = memory();
    const s = createChunkedStorage(mem, 10);
    expect(await s.getItem('none')).toBeNull();
    await s.setItem('k', 'z'.repeat(25));
    mem.data.delete('k.1');
    expect(await s.getItem('k')).toBeNull();
  });
  it('sanitises keys for Secure Store', () => {
    expect(safeKey('sb-abc:auth/token')).toBe('sb-abc_auth_token');
  });
});
