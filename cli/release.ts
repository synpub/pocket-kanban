import { spawn } from 'node:child_process';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { access, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as v from 'valibot';
import type { Home } from './home';
import { Problem } from './problem';

export const VERSION_FILE = 'version.json';
export const VersionNumber = v.pipe(v.string(), v.regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/));
const VersionSchema = v.object({
  version: VersionNumber,
  protocol: v.number(),
  /** How the data is saved: it changes when the server has something to convert. */
  data: v.string(),
  /** What holds the data: a new one cannot be taken away. */
  classes: v.array(v.string()),
  /** The oldest Node that can run the CLI. */
  node: VersionNumber,
});
/** What each version says about itself. */
export type Version = v.InferOutput<typeof VersionSchema>;

const LatestSchema = v.object({
  ...VersionSchema.entries,
  archive: v.object({ name: v.pipe(v.string(), v.regex(/^[\w.-]{1,80}$/)), size: v.pipe(v.number(), v.maxValue(100_000_000)), sha256: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)) }),
});
export type Latest = v.InferOutput<typeof LatestSchema>;

export function isNewer(one: string, other: string): boolean {
  const [a, b] = [one, other].map((text) => text.split('.').map(Number)) as [number[], number[]];
  const n = a.findIndex((part, index) => part !== b[index]);
  return n >= 0 && a[n]! > b[n]!;
}

/** Whether `older` can come back after `newer`, and find the data as it left it (F2-214). */
export const canGoBack = (newer: Version, older: Version): boolean =>
  newer.protocol === older.protocol && newer.data === older.data && newer.classes.every((name) => older.classes.includes(name));

const MINUTE = 60_000;
const DESCRIPTION = 20_000;

/** The versions on this computer, and those published (F2-219). */
export class Releases {
  /** `address`: of the page of the releases. `key`: the public one, as base64 of its SPKI form. */
  constructor(private readonly home: Home, private readonly address: string, private readonly key: string) {}

  async #get(path: string, limit: number): Promise<Buffer> {
    let response: Response;
    try {
      response = await fetch(`${this.address}/${path}`, { signal: AbortSignal.timeout(10 * MINUTE) });
    } catch {
      throw new Problem('GitHub does not answer.', 'Check your connection, and try again.');
    }
    if (!response.ok) throw new Problem(`The new version cannot be downloaded (${response.status}).`, 'Try again later.');
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response.body ?? []) {
      size += part.length;
      if (size > limit) throw new Problem('What was downloaded is larger than it should be.');
      parts.push(part);
    }
    return Buffer.concat(parts);
  }

  #isSigned(content: Buffer, signature: Buffer): boolean {
    if (!this.key) return false;
    try {
      return verify(null, content, createPublicKey({ key: Buffer.from(this.key, 'base64'), format: 'der', type: 'spki' }), Buffer.from(signature.toString('utf8'), 'base64'));
    } catch {
      return false;
    }
  }

  /** The last one published. Nothing of it is believed before its signature is checked. */
  async latest(): Promise<Latest> {
    const [content, signature] = await Promise.all([this.#get('latest/download/release.json', DESCRIPTION), this.#get('latest/download/release.json.sig', DESCRIPTION)]);
    if (!this.#isSigned(content, signature)) throw new Problem('The new version is not signed by Synapsis Publishing: it was not installed.', 'Try again later. If it happens again, please report it on GitHub.');
    const parsed = v.safeParse(LatestSchema, JSON.parse(content.toString('utf8')));
    if (!parsed.success) throw new Problem('The new version cannot be understood by this one.', 'Run the installation script again.');
    return parsed.output;
  }

  async #folder(version: string): Promise<string> { return join(await this.home.folder('versions'), version); }

  /** Null if it is not on this computer. */
  async find(version: string): Promise<{ readonly folder: string; readonly version: Version } | null> {
    const folder = await this.#folder(v.parse(VersionNumber, version));
    return access(join(folder, VERSION_FILE)).then(async () => ({ folder, version: await readVersion(folder) }), () => null);
  }

  /** Downloads it and puts it next to the others. */
  async download({ version, archive }: Latest): Promise<string> {
    const found = await this.find(version);
    if (found) return found.folder;
    const content = await this.#get(`download/v${version}/${archive.name}`, archive.size);
    if (createHash('sha256').update(content).digest('hex') !== archive.sha256) throw new Problem('The new version has not arrived as it should: it was not installed.', 'Try again.');
    const [folder, partial] = [await this.#folder(version), await this.home.folder(`tmp/${randomUUID()}`)];
    try {
      const path = join(partial, 'archive.tar.gz');
      await writeFile(path, content, { mode: 0o600 });
      const unpacked = await this.home.folder(join('tmp', partial.split('/').at(-1)!, 'unpacked'));
      await unpack(path, unpacked);
      if ((await readVersion(unpacked)).version !== version) throw new Problem('The new version is not what it says to be: it was not installed.');
      await rm(folder, { recursive: true, force: true });
      await rename(unpacked, folder);
      return folder;
    } finally {
      await rm(partial, { recursive: true, force: true });
    }
  }

  /** From now on, `pocket-kanban` starts this one. */
  async use(version: string): Promise<void> {
    const partial = join(this.home.path, `.current-${randomUUID()}`);
    await symlink(join('versions', version), partial);
    await rename(partial, join(this.home.path, 'current'));
  }
}

export async function readVersion(folder: string): Promise<Version> {
  return v.parse(VersionSchema, JSON.parse(await readFile(join(folder, VERSION_FILE), 'utf8')));
}

function unpack(archive: string, folder: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('tar', ['-xzf', archive, '-C', folder], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => { if (code === 0) resolve(); else reject(new Problem('The new version cannot be unpacked.', 'Check that there is enough space on the disk.')); });
  });
}
