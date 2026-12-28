import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { build, defineConfig, type Plugin } from 'vite';
import { notices } from '../scripts/notices';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** The addresses of the links (F2-231): the same page, which looks at where it is. */
const PAGES = ['setup', 'invite', 'reset', 'connect'];
const withPages = (): Plugin => ({
  name: 'with-pages',
  enforce: 'post',
  generateBundle(_, bundle) {
    const index = bundle['index.html'];
    if (index?.type !== 'asset') throw new Error('There is no index.html');
    for (const name of PAGES) this.emitFile({ type: 'asset', fileName: `${name}.html`, source: index.source });
    this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt', source: notices() });
  },
});

/** What shows the notifications while the web app is closed. It is a file of its own, whose name never changes. */
const withPush = (): Plugin => ({
  name: 'with-push',
  async generateBundle() {
    const built = await build({
      configFile: false, logLevel: 'error', root: here('.'), publicDir: false,
      build: { write: false, rolldownOptions: { input: here('push.ts'), output: { format: 'iife', entryFileNames: 'push.js', codeSplitting: false } } },
    });
    const output = (Array.isArray(built) ? built[0]! : built) as { output: readonly { type: string; code?: string }[] };
    const [chunk, ...others] = output.output;
    if (chunk?.type !== 'chunk' || others.length) throw new Error('push.js must be only one file');
    this.emitFile({ type: 'asset', fileName: 'push.js', source: chunk.code! });
    this.emitFile({ type: 'asset', fileName: 'icon.png', source: readFileSync(here('../public/icon/128.png')) });
  },
});

/** The web app, as each server gives it to its people (F2-206). */
export default defineConfig({
  root: here('.'),
  cacheDir: here('../node_modules/.vite-web-app'),
  plugins: [withPages(), withPush()],
  // Nothing inside the page: its policy forbids it.
  build: { outDir: here('../dist/web-app'), emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 1_000, modulePreload: { polyfill: false } },
});
