import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    // The interface is tested in a real browser, see e2e. Here the real Blob and structuredClone matter more than a DOM.
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    // Those with thousands of random cases take under a second, but not when the browser tests run at the same time.
    testTimeout: 30_000,
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8', include: ['src/**/*.ts'], exclude: ['src/ui/**'],
      thresholds: { lines: 80, functions: 80, statements: 80, branches: 80 },
    },
  },
});
