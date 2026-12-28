import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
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

/** The web app, as each server gives it to its people (F2-206). */
export default defineConfig({
  root: here('.'),
  cacheDir: here('../node_modules/.vite-web-app'),
  plugins: [withPages()],
  // Nothing inside the page: its policy forbids it.
  build: { outDir: here('../dist/web-app'), emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 1_000, modulePreload: { polyfill: false } },
});
