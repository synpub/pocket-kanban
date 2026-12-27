import { defineConfig } from '@playwright/test';
import type { Target } from './e2e/fixtures';

/** The same tests on the plain web page and on the built extension. Those of the shared boards need a server: each worker starts its own. */
export default defineConfig<Target>({
  testDir: 'e2e',
  fullyParallel: true,
  timeout: 15_000,
  forbidOnly: true,
  reporter: 'list',
  projects: [
    { name: 'web', testIgnore: 'shared/**', use: { target: 'web' } },
    { name: 'extension', testIgnore: 'shared/**', use: { target: 'extension' } },
    { name: 'shared', testMatch: 'shared/**/*.spec.ts', timeout: 30_000 },
  ],
  webServer: { command: 'npm run web', url: 'http://localhost:5199/', reuseExistingServer: true },
});
