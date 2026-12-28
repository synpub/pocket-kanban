import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');
const PLATFORMS = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'];

/** GitHub and the site of Node, on this computer, with releases made as the real ones. */
export class Site {
  folder = '';
  address = '';
  /** Of the last release published. */
  latest = '';
  #http!: Server;
  /** `host`: how this computer is called by who downloads. */
  constructor(private readonly host = '127.0.0.1') {}

  async start(): Promise<this> {
    this.folder = await mkdtemp(join(tmpdir(), 'pocket-kanban-site-'));
    await writeFile(this.path('key.pem'), generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }));
    this.#http = createServer(async ({ url }, response) => {
      const path = url!.startsWith('/node/') ? url!.split('/').at(-1)! : url!.replace('/latest/download/', `${this.latest}/`).replace(/^\/download\/v/, '');
      const content = path === 'key.pem' ? null : await readFile(this.path(path)).catch(() => null);
      response.writeHead(content ? 200 : 404).end(content);
    });
    await new Promise<void>((resolve) => { this.#http.listen(0, '127.0.0.1', resolve); });
    this.address = `http://${this.host}:${(this.#http.address() as AddressInfo).port}`;
    return this;
  }
  async stop(): Promise<void> {
    this.#http.closeAllConnections();
    this.#http.close();
    await rm(this.folder, { recursive: true, force: true });
  }

  path(...names: string[]): string { return join(this.folder, ...names); }

  /** `node`: the copy that the script installs, already in the folder of the site, and its SHA-256. */
  async publish(version: string, node: { readonly version: string; readonly platform: string; readonly sha: string }): Promise<void> {
    const { makeRelease } = await import(join(ROOT, 'scripts/make-release.mjs')) as { makeRelease: (options: object) => Promise<unknown> };
    await makeRelease({
      out: this.path(version), keyFile: this.path('key.pem'), releases: this.address, protocols: '=http', version,
      node: { version: node.version, address: `${this.address}/node`, sha256: Object.fromEntries(PLATFORMS.map((name) => [name, name === node.platform ? node.sha : '0'.repeat(64)])) },
    });
    this.latest = version;
  }
}

export interface Ran { readonly code: number; readonly text: string }
export type Answers = readonly (readonly [string, string])[];

/** In a real terminal, where the questions are answered. */
export function inTerminal(command: readonly string[], answers: Answers, env: Readonly<Record<string, string>>): Promise<Ran> {
  return new Promise((resolve) => {
    const child = spawn('python3', [join(import.meta.dirname, 'answer.py'), JSON.stringify(answers), ...command], { env: { PATH: process.env.PATH!, TERM: 'xterm', ...env } });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part: Buffer) => { text += part.toString(); });
    child.on('close', (code) => resolve({ code: code ?? -1, text }));
  });
}
