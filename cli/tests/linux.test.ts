import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeCloudflare } from './fake-cloudflare';
import { inTerminal, Site } from './site';

/**
 * The script and the CLI on Linux, in containers that must have curl and tar:
 *
 *   LINUX_IMAGES="ubuntu:24.04 fedora:43" npx vitest run --config cli/vitest.config.ts tests/linux.test.ts
 *
 * The copy of Node comes from another container, NODE_IMAGE.
 */
const IMAGES = (process.env.LINUX_IMAGES ?? '').split(' ').filter(Boolean);
const NODE_IMAGE = process.env.NODE_IMAGE ?? 'node:24-slim';
const HOST = 'host.docker.internal';
const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim();

/** The server refuses what does not travel over HTTPS, unless it comes from the same computer: here it seems so. */
async function passOn(port: number): Promise<Server> {
  const server = createServer((incoming, outgoing) => {
    const onward = request({ host: '127.0.0.1', port, method: incoming.method, path: incoming.url, headers: { ...incoming.headers, host: `127.0.0.1:${port}` } }, (response) => {
      outgoing.writeHead(response.statusCode!, response.headers);
      response.pipe(outgoing);
    });
    onward.on('error', () => outgoing.destroy());
    incoming.pipe(onward);
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return server;
}

/** As the archive on the site of Node, with the only two files that are used. */
async function makeNode(site: Site): Promise<{ readonly version: string; readonly platform: string; readonly sha: string }> {
  const [version, arch] = docker('run', '--rm', '--entrypoint', 'node', NODE_IMAGE, '-p', 'process.versions.node + " " + process.arch').split(' ') as [string, string];
  const name = `node-v${version}-linux-${arch}`;
  await mkdir(site.path('made', name, 'bin'), { recursive: true });
  const container = docker('create', NODE_IMAGE);
  try {
    docker('cp', `${container}:/usr/local/bin/node`, site.path('made', name, 'bin/node'));
    docker('cp', `${container}:/usr/local/LICENSE`, site.path('made', name, 'LICENSE'));
  } finally {
    docker('container', 'rm', container);
  }
  execFileSync('tar', [...(process.platform === 'darwin' ? ['--no-xattrs', '--no-mac-metadata'] : []), '-cf', site.path('node.tar'), '-C', site.path('made'), name], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  execFileSync('gzip', ['-1', site.path('node.tar')]);
  await rename(site.path('node.tar.gz'), site.path(`${name}.tar.gz`));
  return { version, platform: `linux-${arch}`, sha: createHash('sha256').update(await readFile(site.path(`${name}.tar.gz`))).digest('hex') };
}

describe.skipIf(!IMAGES.length)('on Linux', () => {
  let site: Site;
  let cloudflare: FakeCloudflare;

  beforeAll(async () => {
    [site, cloudflare] = await Promise.all([new Site(HOST).start(), new FakeCloudflare().start()]);
    await site.publish('2.0.0', await makeNode(site));
  }, 120_000);
  afterAll(async () => { await Promise.all([site.stop(), cloudflare.stop()]); });

  it.each(IMAGES)('%s: installs, shows, removes', async (image) => {
    const name = `on-${image.replace(/[^a-z0-9]+/g, '-')}`.slice(0, 40).replace(/-$/, '');
    const door = await passOn(await cloudflare.portOf('a'.repeat(32), name));
    const steps = [`curl -fsS ${site.address}/latest/download/install.sh | sh`, 'cd "$HOME/.pocket-kanban/bin"', './pocket-kanban status', './pocket-kanban remove'];
    const env = { POCKET_KANBAN_CLOUDFLARE_TOKEN: 'a-token', CLOUDFLARE_API_BASE_URL: cloudflare.address.replace('127.0.0.1', HOST), POCKET_KANBAN_ADDRESS: `http://${HOST}:${(door.address() as AddressInfo).port}` };
    const { code, text } = await inTerminal(
      ['docker', 'run', '--rm', '-it', '--add-host', `${HOST}:host-gateway`, ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]), '--entrypoint', 'sh', image, '-c', steps.join(' && ')],
      [...(cloudflare.ownNames.size ? [] : [['Name of the account', 'acme'] as const]), ['Name of the server', name], ['type its name', name]], { HOME: homedir() },
    );
    door.closeAllConnections();
    door.close();
    expect([code, text]).toEqual([0, expect.stringContaining('The server has been deleted')]);
    expect(text).toContain('not created yet');
    expect(cloudflare.scripts.size).toBe(0);
  }, 150_000);
});
