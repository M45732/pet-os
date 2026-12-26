import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'apps/web/src/**/*.test.ts',
      'apps/mobile/src/**/*.test.ts',
      'apps/desktop/src/**/*.test.ts',
      'apps/worker/src/**/*.test.ts',
      'apps/runner/src/**/*.test.ts',
      'scripts/**/*.test.mjs',
    ],
    environment: 'node',
    alias: {
      // `server-only` throws outside a React Server environment; tests import handler modules directly.
      'server-only': new URL('./scripts/test-stubs/server-only.ts', import.meta.url).pathname,
    },
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'apps/web/src/lib/**', 'apps/desktop/src/lib/**'],
    },
  },
});
