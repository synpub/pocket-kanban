import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** One file, that runs with Node and nothing else. `scripts/make-release.mjs` says where it goes and what it trusts. */
export default defineConfig({
  root: here('.'),
  cacheDir: here('../node_modules/.vite-cli'),
  ssr: { noExternal: true },
  build: { ssr: here('main.ts'), target: 'node22', emptyOutDir: false, minify: false, rolldownOptions: { output: { entryFileNames: 'cli.mjs' } } },
});
