/**
 * Makes in dist/container what goes in the Docker image, besides the runtime: the server, already built, and the web app.
 * The Dockerfile runs it, after "npm run web-app".
 */
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const at = (...path) => join(ROOT, ...path);
const OUT = at('dist/container');

/** The classes that hold the data are the same as on Cloudflare: written only there, they cannot become different. */
async function configuration() {
  const text = (await readFile(at('server/wrangler.jsonc'), 'utf8')).replace(/^\s*\/\/.*$/gm, '');
  const { name, compatibility_date, durable_objects, exports, assets } = JSON.parse(text);
  return {
    name, compatibility_date, durable_objects, exports, main: 'worker.js', no_bundle: true,
    assets: { ...assets, directory: '../web-app' },
    // Read from the environment. Without them the runtime does not start.
    secrets: { required: ['ADDRESS', 'OPERATOR_KEY'] },
  };
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const server = join(OUT, 'server');
execFileSync(at('node_modules/.bin/wrangler'), ['deploy', 'server/docker/worker.ts', '--config', 'server/wrangler.jsonc', '--dry-run', '--minify', '--outdir', server], {
  cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
});
for (const name of await readdir(server)) if (!/^worker\.js$|\.wasm$/.test(name)) await rm(join(server, name));
await writeFile(join(server, 'wrangler.json'), JSON.stringify(await configuration(), null, 2));
await cp(at('dist/web-app'), join(OUT, 'web-app'), { recursive: true });
await cp(at('LICENSE'), join(OUT, 'LICENSE'));
const { module: { containerNotices } } = await runnerImport(at('scripts/notices.ts'));
await writeFile(join(OUT, 'THIRD-PARTY-NOTICES.txt'), containerNotices());
