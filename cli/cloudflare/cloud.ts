import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as v from 'valibot';
import type { Account, Cloud, Deployment, Right, Setup } from '../cloud';
import type { Home } from '../home';
import { localAddress } from '../local-address';
import { Problem } from '../problem';
import { plain } from '../terminal';
import { CloudflareApi, CloudflareProblem } from './api';
import { givenToken, Wrangler } from './wrangler';

/** To see the accounts, and to change the servers: neither the sites, nor the domains, nor anything that costs. */
const SCOPES: Readonly<Record<Right, readonly string[]>> = {
  servers: ['account:read', 'user:read', 'workers:write', 'workers_scripts:write'],
  domains: ['account:read', 'user:read', 'workers:write', 'workers_scripts:write', 'workers_routes:write', 'zone:read'],
};
const Token = v.object({ type: v.string(), token: v.string() });
const Who = v.object({ loggedIn: v.boolean(), tokenPermissions: v.nullish(v.array(v.string())) });
const Named = v.object({ id: v.string(), name: v.string() });
const Bindings = v.object({ bindings: v.array(v.object({ type: v.string(), name: v.string(), text: v.optional(v.string()), bucket_name: v.optional(v.string()) })) });
const BUCKET = 'FILES_BUCKET';
/** What Cloudflare answers when a name of its own is taken by somebody else, or a bucket is already there. */
const NAME_TAKEN = 10_031;
const BUCKET_EXISTS = 10_004;
const BUCKETS_OFF = 10_042;

/** The answer may come after something else that was said. */
function parseJson<S extends v.GenericSchema>(schema: S, text: string): v.InferOutput<S> | null {
  try {
    return v.parse(schema, JSON.parse(text.slice(text.indexOf('{'))));
  } catch {
    return null;
  }
}

export class Cloudflare implements Cloud {
  readonly signUpPage = 'https://dash.cloudflare.com/sign-up';
  readonly bucketPage = ({ id }: Account): string => `https://dash.cloudflare.com/${id}/r2/overview`;
  readonly httpsPage = ({ id }: Account, domain: string): string => `https://dash.cloudflare.com/${id}/${domain.split('.').slice(-2).join('.')}/ssl-tls/edge-certificates`;
  readonly #home: Home;
  readonly #wrangler: Wrangler;
  readonly #api: CloudflareApi;
  #token: { readonly value: string; readonly until: number } | null = null;

  constructor(home: Home, program: string, open: (address: string) => void) {
    this.#home = home;
    this.#wrangler = new Wrangler(home, program, open);
    this.#api = new CloudflareApi(() => this.#currentToken());
  }

  /** It lasts an hour, and Wrangler renews it. */
  async #currentToken(): Promise<string> {
    if (givenToken()) return givenToken()!;
    if (this.#token && this.#token.until > Date.now()) return this.#token.value;
    const found = parseJson(Token, await this.#wrangler.run(['auth', 'token', '--json']));
    if (!found) throw new Problem('You are not signed in to Cloudflare.');
    this.#token = { value: found.token, until: Date.now() + 10 * 60_000 };
    return found.token;
  }

  async isSignedIn(right: Right = 'servers'): Promise<boolean> {
    if (givenToken()) return true;
    const who = await this.#wrangler.run(['whoami', '--json']).then((text) => parseJson(Who, text), () => null);
    return Boolean(who?.loggedIn) && SCOPES[right].every((scope) => (who!.tokenPermissions ?? []).includes(scope));
  }

  async signIn(right: Right = 'servers'): Promise<void> {
    this.#token = null;
    // From another computer, the browser could not come back to this one.
    await this.#wrangler.signIn(SCOPES[right], Boolean(process.env.SSH_CONNECTION));
  }
  async signOut(): Promise<void> {
    this.#token = null;
    if (!givenToken()) await this.#wrangler.run(['logout']);
  }

  /** Whoever invites a person to their account chooses its name. */
  async accounts(): Promise<readonly Account[]> { return (await this.#api.all(Named, '/accounts')).map(({ id, name }) => ({ id, name: plain(name) })); }
  async ownName({ id }: Account): Promise<string | null> { return (await this.#api.find(v.object({ subdomain: v.string() }), `/accounts/${id}/workers/subdomain`))?.subdomain ?? null; }

  async takeName({ id }: Account, subdomain: string): Promise<boolean> {
    try {
      await this.#api.send('PUT', `/accounts/${id}/workers/subdomain`, { subdomain });
      return true;
    } catch (error) {
      if (error instanceof CloudflareProblem && (error.status === 409 || error.codes.includes(NAME_TAKEN))) return false;
      throw error;
    }
  }

  /** The variable is for the tests, where the servers are on this computer. */
  addressOf(ownName: string, server: string): string { return localAddress('POCKET_KANBAN_ADDRESS') ?? `https://${server}.${ownName}.workers.dev`; }

  async find({ id }: Account, name: string): Promise<Setup | null> {
    const bindings = (await this.#api.find(Bindings, `/accounts/${id}/workers/scripts/${name}/settings`))?.bindings;
    if (!bindings) return null;
    return {
      settings: Object.fromEntries(bindings.flatMap(({ type, name: key, text }) => (type === 'plain_text' && text !== undefined ? [[key, text]] : []))),
      bucket: bindings.find((binding) => binding.name === BUCKET)?.bucket_name ?? null,
    };
  }

  async deploy(account: Account, { name, folder, version, secrets, setup: { settings, bucket } }: Deployment): Promise<void> {
    const worker = join(folder, 'server');
    const base = JSON.parse(await readFile(join(worker, 'wrangler.json'), 'utf8')) as { readonly assets: object };
    const text = JSON.stringify({
      ...base, assets: { ...base.assets, directory: join(folder, 'web-app') },
      name, main: join(worker, 'worker.js'), vars: settings, keep_vars: false,
      ...(bucket ? { r2_buckets: [{ binding: BUCKET, bucket_name: bucket }] } : {}),
    });
    await this.#home.withFile('wrangler.json', text, (path) => this.#home.withFile('secrets.json', JSON.stringify(secrets), async (secretsPath) => {
      await this.#wrangler.run(['deploy', '--config', path, '--no-bundle', '--message', `Pocket Kanban ${version}`, ...(Object.keys(secrets).length ? ['--secrets-file', secretsPath] : [])], { account: account.id });
    }));
  }

  async setSecret({ id }: Account, server: string, name: string, text: string): Promise<void> { await this.#api.send('PUT', `/accounts/${id}/workers/scripts/${server}/secrets`, { name, text, type: 'secret_text' }); }
  deleteSecret({ id }: Account, server: string, name: string): Promise<void> { return this.#gone(`/accounts/${id}/workers/scripts/${server}/secrets/${name}`); }
  remove({ id }: Account, name: string): Promise<void> { return this.#gone(`/accounts/${id}/workers/scripts/${name}?force=true`); }

  /** Not with Wrangler: when it cannot ask, it takes the domain away from whatever is using it. */
  async addDomain({ id }: Account, server: string, hostname: string): Promise<void> {
    // The list takes the place of the one before: without those that are there already, their links would stop working.
    const before = (await this.#api.get(v.array(v.object({ hostname: v.string(), service: v.string() })), `/accounts/${id}/workers/domains?service=${server}`)).filter(({ service }) => service === server);
    await this.#api.send('PUT', `/accounts/${id}/workers/scripts/${server}/domains/records`, {
      override_scope: true, override_existing_origin: false, override_existing_dns_record: false,
      origins: [...new Set([...before.map((domain) => domain.hostname), hostname])].map((name) => ({ hostname: name })),
    });
  }

  /** What is no longer there does not have to be deleted. */
  async #gone(path: string): Promise<void> {
    try {
      await this.#api.send('DELETE', path);
    } catch (error) {
      if (!(error instanceof CloudflareProblem) || error.status !== 404) throw error;
    }
  }

  async createBucket(account: Account, name: string): Promise<void> {
    try {
      await this.#api.send('POST', `/accounts/${account.id}/r2/buckets`, { name });
    } catch (error) {
      if (!(error instanceof CloudflareProblem)) throw error;
      if (error.codes.includes(BUCKET_EXISTS)) return;
      if (error.codes.includes(BUCKETS_OFF)) throw new Problem('R2 is not active on this account.', `Activate it on ${this.bucketPage(account)}, and run the same command again.`);
      throw error;
    }
  }
}
