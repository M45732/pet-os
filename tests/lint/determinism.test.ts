import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// MASTER_PROMPT 0.8: clock, randomness and IDs are injected in the domain core.
const eslint = new ESLint({ cwd: new URL('../..', import.meta.url).pathname });

async function messages(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === 'no-restricted-syntax')
    .map((m) => m.message);
}

describe('determinism lint rule', () => {
  const forbidden = [
    'export const t = Date.now();',
    'export const d = new Date();',
    'export const r = Math.random();',
    'export const id = crypto.randomUUID();',
  ];

  for (const code of forbidden) {
    it(`rejects \`${code}\` in packages/core`, async () => {
      expect(await messages(code, 'packages/core/src/example.ts')).toHaveLength(1);
    });

    it(`rejects \`${code}\` in packages/protocol`, async () => {
      expect(await messages(code, 'packages/protocol/src/example.ts')).toHaveLength(1);
    });
  }

  it('allows dates built from a value', async () => {
    expect(await messages('export const d = new Date(0);', 'packages/core/src/example.ts')).toEqual(
      [],
    );
  });

  it('allows the system clock adapter', async () => {
    expect(
      await messages(
        'export const systemClock = { now: () => new Date() };',
        'packages/core/src/shared/clock.ts',
      ),
    ).toEqual([]);
  });

  it('allows tests to use real time', async () => {
    expect(await messages('export const t = Date.now();', 'packages/core/src/x.test.ts')).toEqual(
      [],
    );
  });

  it('does not apply outside the domain core', async () => {
    expect(await messages('export const t = Date.now();', 'apps/web/src/lib/x.ts')).toEqual([]);
  });
});
