import { defineConfig } from '@playwright/test';
import type { Target } from './e2e/fixtures';

/** The same tests on the plain web page and on the built extension. */
export default defineConfig<Target>({
  testDir: 'e2e',
  fullyParallel: true,
  timeout: 15_000,
  forbidOnly: true,
  reporter: 'list',
  projects: [{ name: 'web', use: { target: 'web' } }, { name: 'extension', use: { target: 'extension' } }],
  webServer: { command: 'npm run web', url: 'http://localhost:5199/', reuseExistingServer: true },
});
