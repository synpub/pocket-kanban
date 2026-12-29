import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createTestHarness } from 'wrangler';
import { OPERATOR } from './helpers';

/**
 * Where the tests of the runtime find a server: in Cloudflare's local runtime or, with CONTAINER_IMAGE, in a container
 * made from that image, which must behave in the same way (F2-229).
 *
 *   CONTAINER_IMAGE=pocket-kanban:dev npx vitest run --config server/vitest.config.ts tests/runtime tests/container
 */
export const CONTAINER_IMAGE = process.env.CONTAINER_IMAGE ?? '';
/** Long enough for the container, which refuses a short one. */
export const KEY = CONTAINER_IMAGE ? `${OPERATOR}-of-this-container-and-no-other` : OPERATOR;
export const operator = { authorization: `Bearer ${KEY}` };

export interface Target {
  readonly origin: string;
  readonly fetch: (url: string, init?: object) => Promise<Response>;
  readonly close: () => Promise<void>;
}

const docker = (...args: readonly string[]): string => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const server = createServer().on('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number };
    server.close(() => resolve(port));
  });
});

/** As in compose.yaml. */
const LOCKED = ['--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true'];

export class Container implements Target {
  private constructor(readonly origin: string, readonly id: string) {}

  /** `address`: the one that people would open, if there is a proxy in front. */
  static async start({ image = CONTAINER_IMAGE, address }: { readonly image?: string; readonly address?: string } = {}): Promise<Container> {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const id = docker('run', '--detach', '--publish', `127.0.0.1:${port}:8080`, '--env', `ADDRESS=${address ?? origin}`, '--env', `OPERATOR_KEY=${KEY}`, ...LOCKED, image);
    const container = new Container(origin, id);
    await container.ready();
    return container;
  }

  readonly fetch = (url: string, init?: object): Promise<Response> => fetch(url, init as RequestInit);

  async ready(): Promise<void> {
    for (let n = 0; n < 100; n += 1) {
      if (await fetch(`${this.origin}/api/server`).then(({ ok }) => ok, () => false)) return;
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    const log = docker('logs', this.id);
    await this.close();
    throw new Error(`The container does not answer: ${log}`);
  }

  async restart(): Promise<void> {
    docker('restart', this.id);
    await this.ready();
  }

  /** With its volume, which nobody else uses. */
  async close(): Promise<void> { docker('rm', '--force', '--volumes', this.id); }
}

export async function startLocal(key = KEY): Promise<Target & { readonly env: () => Promise<unknown> }> {
  const harness = createTestHarness({ root: join(import.meta.dirname, '..'), workers: [{ configPath: './wrangler.jsonc', secrets: { OPERATOR_KEY: key } }] });
  const { url: { origin } } = await harness.listen();
  return {
    origin, close: () => harness.close(), env: () => harness.getWorker().getEnv(),
    fetch: async (url, init) => await harness.fetch(url, init as never) as unknown as Response,
  };
}

export const startTarget = (): Promise<Target> => (CONTAINER_IMAGE ? Container.start() : startLocal());
