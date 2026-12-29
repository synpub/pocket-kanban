/**
 * Makes the two keys that sign the releases (F2-219), once and for all: a CLI that trusts one key accepts no other.
 *
 *   node scripts/make-release-key.mjs <file>      where the private key goes, outside the repository
 *
 * The public one goes in cli/release-key.txt, to be committed. Who loses the private one cannot publish updates any
 * more, and whoever steals it can publish theirs: keep it in a password manager, and not only on this computer.
 */
import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [file] = process.argv.slice(2);
if (!file) throw new Error('Say where the private key goes');
const path = resolve(file);
if (!relative(ROOT, path).startsWith('..')) throw new Error('Not in the repository: it must never be published');

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const publicFile = new URL('../cli/release-key.txt', import.meta.url);
if (existsSync(publicFile)) throw new Error('cli/release-key.txt is already there: who has installed a CLI with it would accept no other');
// The private one first: a public one alone would be of no use. It never takes the place of another file.
await writeFile(path, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
await writeFile(publicFile, `${publicKey.export({ format: 'der', type: 'spki' }).toString('base64')}\n`, { flag: 'wx' });
process.stdout.write(`Private key: ${path}\nPublic key: cli/release-key.txt\n`);
