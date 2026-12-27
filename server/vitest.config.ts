import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: import.meta.dirname,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/web-app.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      // The files in cloudflare/ run in another process, where coverage does not see them: tests/runtime.test.ts tries them.
      provider: 'v8', include: ['core/**/*.ts', 'http/**/*.ts'],
      thresholds: { lines: 80, functions: 80, statements: 80, branches: 80 },
    },
  },
});
