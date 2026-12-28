import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cloudflare } from '../cloudflare/cloud';
import { Wrangler } from '../cloudflare/wrangler';
import { Home } from '../home';
import { ACCOUNT } from './fakes';

let folder: string;
let home: Home;
let http: Server;
const requests: { readonly what: string; readonly body: unknown }[] = [];
const answers = new Map<string, { readonly status: number; readonly body: unknown }>();
const good = (result: unknown) => ({ status: 200, body: { success: true, errors: [], result } });

/** In place of Wrangler: it only says how it was started. */
const PROGRAM = `
const [name] = process.argv.slice(2);
if (name === 'login') console.log('Visit this link to authenticate: https://dash.cloudflare.com/oauth2/auth?state=a&scope=b');
else console.log(JSON.stringify({ home: require('node:os').homedir(), config: process.env.XDG_CONFIG_HOME, args: process.argv.slice(2) }));`;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pocket-kanban-cloudflare-'));
  home = new Home(join(folder, 'home'));
  await mkdir(join(folder, 'node_modules/wrangler/wrangler-dist'), { recursive: true });
  await writeFile(join(folder, 'node_modules/wrangler/wrangler-dist/cli.js'), PROGRAM);
  http = createServer(async (incoming, outgoing) => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Uint8Array);
    const what = `${incoming.method} ${incoming.url!.split('?')[0]}`;
    requests.push({ what, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null });
    const { status, body } = answers.get(what) ?? good(null);
    outgoing.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => { http.listen(0, '127.0.0.1', resolve); });
  vi.stubEnv('CLOUDFLARE_API_BASE_URL', `http://127.0.0.1:${(http.address() as AddressInfo).port}`);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  [requests.length] = [0];
  answers.clear();
  http.closeAllConnections();
  http.close();
  await rm(folder, { recursive: true, force: true });
});

describe('Wrangler', () => {
  it('finds nothing of the person who uses this computer, not even an old folder in their home', async () => {
    const said = JSON.parse(await new Wrangler(home, folder, () => {}).run(['whoami'])) as { home: string; config: string };
    expect(said).toMatchObject({ home: join(home.path, 'cloudflare'), config: join(home.path, 'cloudflare') });
  });

  it('leaves the browser to this program, which opens the one of the person', async () => {
    const opened: string[] = [];
    vi.stubEnv('SSH_CONNECTION', '');
    await new Cloudflare(home, folder, (address) => opened.push(address)).signIn();
    expect(opened).toEqual(['https://dash.cloudflare.com/oauth2/auth?state=a&scope=b']);
  });
});

describe('a domain', () => {
  const path = `/accounts/${ACCOUNT.id}/workers`;

  it('is added to those that the server already has, and never taken from something else', async () => {
    vi.stubEnv('POCKET_KANBAN_CLOUDFLARE_TOKEN', 'a-token');
    answers.set(`GET ${path}/domains`, good([{ hostname: 'old.example.com', service: 'pocket-kanban' }, { hostname: 'www.example.com', service: 'my-site' }]));
    await new Cloudflare(home, folder, () => {}).addDomain(ACCOUNT, 'pocket-kanban', 'kanban.example.com');
    expect(requests.at(-1)).toEqual({ what: `PUT ${path}/scripts/pocket-kanban/domains/records`, body: {
      override_scope: true, override_existing_origin: false, override_existing_dns_record: false, origins: [{ hostname: 'old.example.com' }, { hostname: 'kanban.example.com' }],
    } });
  });
});
