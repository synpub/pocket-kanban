import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    // The interface is tested in a real browser, see e2e. Here the real Blob and structuredClone matter more than a DOM.
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8', include: ['src/**/*.ts'], exclude: ['src/ui/**'],
      thresholds: { lines: 80, functions: 80, statements: 80, branches: 80 },
    },
  },
});
