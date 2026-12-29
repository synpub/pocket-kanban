import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as v from 'valibot';
import { Problem } from './problem';

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
export const SERVER_NAME = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;

const FileSchema = v.strictObject({
  /** Also written on the server, to recognize it. */
  id: v.pipe(v.string(), v.uuid()),
  name: v.pipe(v.string(), v.regex(SERVER_NAME)),
  /** On Cloudflare. Null if it runs somewhere else, such as in a container (F2-229): from here it can only be used, and not changed. */
  account: v.nullable(v.strictObject({ id: v.pipe(v.string(), v.regex(/^[0-9a-f]{32}$/)), name: v.string() })),
  address: v.pipe(v.string(), v.url()),
  /** Whoever has it can read everything (F2-217). */
  operatorKey: v.pipe(v.string(), v.minLength(40)),
  /** The last one installed from here. Null until it has worked once. */
  version: v.nullable(v.string()),
  /** The one before, if it can come back without losing anything. */
  previous: v.nullable(v.string()),
  /** One of their own, if they have it. */
  domain: v.nullable(v.string()),
});
/** What this computer knows about a server. The rest is asked to who hosts it, since it could have been changed from another computer. */
export type ServerFile = v.InferOutput<typeof FileSchema>;
/** What must not stay on the disk, also when the person stops the program: it may be a secret. */
const passing = new Set<string>();
function stop(): void {
  for (const folder of passing) rmSync(folder, { recursive: true, force: true });
  process.exit(130);
}

type Place = Pick<ServerFile, 'name' | 'account'>;
/** The same name can be on several accounts. */
const fileOf = ({ name, account }: Place): string => `${name}.${account?.id ?? 'own'}.json`;

/** The folder of the CLI, that nobody else can read. */
export class Home {
  constructor(readonly path: string) {}

  static default(): Home { return new Home(process.env.POCKET_KANBAN_HOME || join(homedir(), '.pocket-kanban')); }

  async folder(name: string): Promise<string> {
    const path = join(this.path, name);
    await mkdir(path, { recursive: true, mode: 0o700 });
    await chmod(this.path, 0o700);
    return path;
  }

  async servers(): Promise<readonly ServerFile[]> {
    const folder = await this.folder('servers');
    const names = (await readdir(folder)).filter((name) => name.endsWith('.json')).sort();
    return Promise.all(names.map(async (name) => {
      const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), FileSchema), await readFile(join(folder, name), 'utf8'));
      if (!parsed.success) throw new Problem(`The file ${join(folder, name)} is damaged.`, 'Delete it, and then run "pocket-kanban connect" to make a new one.');
      return parsed.output;
    }));
  }

  /** Whole or not at all: without this file, the server has to be connected again. */
  async save(server: ServerFile): Promise<ServerFile> {
    const path = join(await this.folder('servers'), fileOf(server));
    const partial = `${path}.${randomUUID()}`;
    await writeFile(partial, `${JSON.stringify(v.parse(FileSchema, server), null, 2)}\n`, { mode: 0o600 });
    await rename(partial, path);
    return server;
  }

  async forget(server: Place): Promise<void> { await rm(join(await this.folder('servers'), fileOf(server)), { force: true }); }

  /** A file that is there only while it is needed. */
  async withFile<T>(name: string, content: string, use: (path: string) => Promise<T>): Promise<T> {
    const folder = join(await this.folder('tmp'), randomUUID());
    await mkdir(folder, { mode: 0o700 });
    if (!passing.size) SIGNALS.forEach((signal) => process.once(signal, stop));
    passing.add(folder);
    try {
      const path = join(folder, name);
      await writeFile(path, content, { mode: 0o600 });
      return await use(path);
    } finally {
      await rm(folder, { recursive: true, force: true });
      passing.delete(folder);
      if (!passing.size) SIGNALS.forEach((signal) => process.off(signal, stop));
    }
  }
}
