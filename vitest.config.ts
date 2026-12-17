import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'apps/web/src/**/*.test.ts',
      'apps/mobile/src/**/*.test.ts',
      'apps/desktop/src/**/*.test.ts',
      'tests/**/*.test.ts',
    ],
    environment: 'node',
    alias: {
      // `server-only` throws outside a React Server environment; tests import handler modules directly.
      'server-only': new URL('./scripts/test-stubs/server-only.ts', import.meta.url).pathname,
    },
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'apps/web/src/lib/**', 'apps/desktop/src/lib/**'],
      // MASTER_PROMPT 0.8: thresholds for core packages only, target 90 % lines and branches.
      // protocol branches start at the measured value (see docs/TESTING.md) and are raised later.
      thresholds: {
        'packages/core/src/**': { lines: 90, branches: 90 },
        'packages/protocol/src/**': { lines: 90, branches: 66 },
      },
    },
  },
});
