import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** What Wrangler needs only to upload something that is already built: neither the local runtime nor the bundler, which weigh 160 MB. */
const NEEDED = ['wrangler', 'miniflare', 'undici', 'unenv', 'path-to-regexp', '@cloudflare/kv-asset-handler', '@cloudflare/unenv-preset', '@cloudflare/workers-utils'];
const isUseful = (path) => !/\.(?:map|d\.ts|d\.mts|d\.cts)$|\/node_modules\/wrangler\/node_modules(?:\/|$)|\/node_modules\/wrangler\/(?:templates|config-schema\.json)/.test(path);

/** Wrangler only asks where the runtime is, and nobody uses it. */
const WORKERD = (version) => `module.exports = { default: '', version: '${version}', compatibilityDate: '${version.split('.')[1].replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')}' };\n`;
/** Wrangler uses the bundler to know what a file exports, even with nothing to bundle, and to write its messages. */
const ESBUILD = (version) => `const { readFileSync } = require('node:fs');
const { basename } = require('node:path');
const line = ({ text, notes = [] }) => [text, ...notes.map((note) => note.text)].join('\\n');
async function build({ entryPoints: [file], bundle }) {
  if (bundle !== false) throw new Error('Nothing can be built here');
  const exports = [...readFileSync(file, 'utf8').matchAll(/export\\s*\\{([^}]*)\\}/g)].flatMap(([, list]) => list.split(',').map((each) => each.trim().split(/\\s+as\\s+/).at(-1)));
  return { errors: [], warnings: [], outputFiles: [], metafile: { inputs: {}, outputs: { [basename(file)]: { entryPoint: basename(file), exports, imports: [], inputs: {}, bytes: 0 } } } };
}
module.exports = { version: '${version}', build, formatMessagesSync: (messages) => messages.map(line), formatMessages: async (messages) => messages.map(line) };
`;

const versionOf = async (folder) => JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')).version;

/** Fails if something comes without its license. */
async function checkLicense(folder, name) {
  if (!(await readdir(folder)).some((file) => /^licen[cs]e/i.test(file)) && !MISSING_LICENSES.has(name)) throw new Error(`${name} comes without a license file`);
}
/** Their license is the one of the repository they come from, Cloudflare's workers-sdk, which is added next to them. */
const MISSING_LICENSES = new Set(['wrangler', 'miniflare', '@cloudflare/kv-asset-handler', '@cloudflare/unenv-preset', '@cloudflare/workers-utils']);

export async function copyWrangler(from, to) {
  await rm(to, { recursive: true, force: true });
  for (const name of NEEDED) {
    await checkLicense(join(from, name), name);
    await cp(join(from, name), join(to, name), { recursive: true, dereference: true, filter: isUseful });
  }
  for (const [name, write] of [['workerd', WORKERD], ['esbuild', ESBUILD]]) {
    const version = await versionOf(join(from, name));
    await mkdir(join(to, name), { recursive: true });
    await writeFile(join(to, name, 'package.json'), JSON.stringify({ name, version, main: 'index.js', description: 'A stand-in made by Pocket Kanban: it does only what is needed to upload the server' }));
    await writeFile(join(to, name, 'index.js'), write(version));
  }
}
