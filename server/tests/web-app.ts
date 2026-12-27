import { join } from 'node:path';
import { build } from 'vite';

/** The server gives the web app to its people: without it, Cloudflare's local runtime does not even start. */
export const setup = async (): Promise<void> => {
  await build({ configFile: join(import.meta.dirname, '../../web-app/vite.config.ts'), logLevel: 'error' });
};
