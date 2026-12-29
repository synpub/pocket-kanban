/**
 * Makes what is published on GitHub for each version, in dist/release: the archive with the CLI, the server and the web
 * app, its description with the signature (F2-219), and the installation script.
 *
 *   npm run release -- --unsigned                       only to try it: whoever installs it could never update
 *   RELEASE_KEY_FILE=<private key> npm run release      signed; the public key must be the one in cli/release-key.txt
 */
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, runnerImport } from 'vite';
import { copyWrangler } from './release-tools.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const at = (...path) => join(ROOT, ...path);
const ARCHIVE = 'pocket-kanban.tar.gz';
const GITHUB = 'https://github.com/synpub/pocket-kanban/releases';
/** The copy of Node that the script installs, and its sums, from https://nodejs.org/dist/v24.24.0/SHASUMS256.txt */
const NODE = JSON.parse(await readFile(at('scripts/node.json'), 'utf8'));
const shaOf = (content) => createHash('sha256').update(content).digest('hex');
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'], ...options });

/** Only in the tests, to have two versions of the same thing. */
async function changeVersion(path, version) {
  const text = await readFile(path, 'utf8');
  const { version: own } = JSON.parse(await readFile(at('package.json'), 'utf8'));
  const parts = text.split(JSON.stringify(own));
  if (parts.length !== 2) throw new Error('The version is not where it was');
  await writeFile(path, parts.join(JSON.stringify(version)));
}

/** The server, already built: who installs it does not need the tools that make it. */
async function buildServer(folder, version) {
  run(at('node_modules/.bin/wrangler'), ['deploy', '--config', 'server/wrangler.jsonc', '--dry-run', '--minify', '--outdir', folder], { env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } });
  for (const name of await readdir(folder)) if (!/^worker\.js$|\.wasm$/.test(name)) await rm(join(folder, name));
  if (version) await changeVersion(join(folder, 'worker.js'), version);
  const text = (await readFile(at('server/wrangler.jsonc'), 'utf8')).replace(/^\s*\/\/.*$/gm, '');
  const { $schema: _, ...config } = JSON.parse(text);
  await writeFile(join(folder, 'wrangler.json'), JSON.stringify({ ...config, main: 'worker.js', no_bundle: true, rules: [{ type: 'CompiledWasm', globs: ['**/*.wasm'], fallthrough: false }] }, null, 2));
  return Object.keys(config.exports);
}

/** `releases`, `node`, `protocols` and `version` change only in the tests, where everything is on the same computer. */
export async function makeRelease({ out = at('dist/release'), keyFile = process.env.RELEASE_KEY_FILE, releases = GITHUB, node = NODE, protocols = '=https', version: given } = {}) {
  const folder = join(out, 'unpacked');
  await rm(out, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const privateKey = keyFile ? createPrivateKey(await readFile(keyFile)) : null;
  const trusted = releases === GITHUB ? (await readFile(at('cli/release-key.txt'), 'utf8').catch(() => '')).trim() : '';
  const key = privateKey ? createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64') : trusted;
  if (releases === GITHUB && privateKey && !trusted) throw new Error('cli/release-key.txt is missing: make the keys with scripts/make-release-key.mjs');
  if (releases === GITHUB && key !== trusted) throw new Error('This is not the private key of cli/release-key.txt: whoever has the version before could not update');

  const [classes] = await Promise.all([
    buildServer(join(folder, 'server'), given),
    cp(at('dist/web-app'), join(folder, 'web-app'), { recursive: true }),
    copyWrangler(at('node_modules'), join(folder, 'node_modules')),
    build({ configFile: at('cli/vite.config.ts'), logLevel: 'warn', define: { RELEASES: JSON.stringify(releases), RELEASE_KEY: JSON.stringify(key) }, build: { outDir: folder } }),
  ]);
  const { module: { about } } = await runnerImport(at('cli/about.ts'));
  const { module: { cliNotices } } = await runnerImport(at('scripts/notices.ts'));
  const version = { ...about(classes, '22.13.0'), ...(given ? { version: given } : {}) };
  await writeFile(join(folder, 'version.json'), JSON.stringify(version, null, 2));
  await writeFile(join(folder, 'THIRD-PARTY-NOTICES.txt'), cliNotices());
  await cp(at('LICENSE'), join(folder, 'LICENSE'));

  // On macOS, what it adds to each file would make tar complain on Linux.
  run('tar', [...(process.platform === 'darwin' ? ['--no-xattrs', '--no-mac-metadata'] : []), '-czf', join(out, ARCHIVE), '-C', folder, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  const archive = await readFile(join(out, ARCHIVE));
  const description = Buffer.from(JSON.stringify({ ...version, archive: { name: ARCHIVE, size: archive.length, sha256: shaOf(archive) } }, null, 2));
  await writeFile(join(out, 'release.json'), description);
  if (privateKey) await writeFile(join(out, 'release.json.sig'), sign(null, description, privateKey).toString('base64'));
  await writeFile(join(out, 'install.sh'), await installScript({ version: version.version, sha: shaOf(archive), releases, node, protocols }), { mode: 0o755 });
  await rm(folder, { recursive: true });
  return { version: version.version, size: archive.length, isSigned: privateKey !== null };
}

async function installScript({ version, sha, releases, node, protocols }) {
  const values = {
    VERSION: version, SHA256: sha, RELEASES: releases, PROTOCOLS: protocols, NODE_VERSION: node.version, NODE_ADDRESS: node.address,
    ...Object.fromEntries(Object.entries(node.sha256).map(([platform, sum]) => [`NODE_${platform.toUpperCase().replace('-', '_')}`, sum])),
  };
  const text = (await readFile(at('scripts/install.sh'), 'utf8')).replace(/@([A-Z0-9_]+)@/g, (_, name) => {
    if (!/^[\w:/.=,-]+$/.test(values[name] ?? '')) throw new Error(`${name} is missing, or cannot be in the script`);
    return values[name];
  });
  return text;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.RELEASE_KEY_FILE && !process.argv.includes('--unsigned')) throw new Error('RELEASE_KEY_FILE does not say where the private key is. To try a release without it, add --unsigned');
  const { version, size, isSigned } = await makeRelease();
  process.stdout.write(`Version ${version}, ${(size / 1e6).toFixed(1)} MB, ${isSigned ? 'signed' : 'NOT signed: do not publish it'}: dist/release\n`);
}
