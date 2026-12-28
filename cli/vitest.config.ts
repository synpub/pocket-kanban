import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: import.meta.dirname,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      // What talks to Cloudflare, and the program as a whole, are tried in another process by tests/program.test.ts.
      provider: 'v8', include: ['**/*.ts'], exclude: ['tests/**', 'main.ts', 'cloudflare/**', '*.config.ts'],
      thresholds: { lines: 80, functions: 80, statements: 80, branches: 80 },
    },
  },
});
