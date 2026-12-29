import { SERVER_ID, type Account, type Cloud, type Right, type Setup } from './cloud';
import type { ServerClient } from './client';
import type { Home, ServerFile } from './home';
import { Problem } from './problem';
import { readVersion, type Releases, type Version } from './release';
import type { Terminal } from './terminal';

/** What the commands work with. */
export interface Context {
  readonly terminal: Terminal;
  readonly home: Home;
  readonly cloud: Cloud;
  readonly releases: Releases;
  /** The folder of the version that is running. */
  readonly program: string;
  readonly clientOf: (server: Pick<ServerFile, 'address' | 'operatorKey'>) => ServerClient;
  readonly now: () => number;
  readonly wait: (ms: number) => Promise<void>;
  /** Goes on with another version of the CLI. */
  readonly restart: (folder: string, args: readonly string[]) => Promise<void>;
}

export const ownVersion = ({ program }: Pick<Context, 'program'>): Promise<Version> => readVersion(program);

export async function chooseServer(terminal: Terminal, servers: readonly ServerFile[]): Promise<ServerFile> {
  return servers.length === 1 ? servers[0]! : terminal.choose('Which server?', servers.map((server) => ({ label: `${server.name} (${server.address})`, value: server })));
}

/** One of those on this computer. */
export async function pickServer({ home, terminal }: Context, name?: string): Promise<ServerFile> {
  const servers = await home.servers();
  const ready = servers.filter(({ version }) => version !== null);
  if (name !== undefined) {
    const found = ready.filter((server) => server.name === name);
    if (!found.length) throw new Problem(`This computer does not know any server called "${name}".`, 'If it was installed from another computer, run "pocket-kanban connect".');
    return chooseServer(terminal, found);
  }
  if (!ready.length) {
    if (servers.length) throw new Problem('The installation is not complete.', 'Run "pocket-kanban install" again: it goes on from where it was.');
    throw new Problem('There is no server yet.', 'Run "pocket-kanban install" to make one, or "pocket-kanban connect" if it was installed from another computer.');
  }
  return chooseServer(terminal, ready);
}

/** Signs in to Cloudflare in the browser, only if it is needed. */
export async function signIn({ cloud, terminal }: Context, right: Right = 'servers'): Promise<void> {
  if (await cloud.isSignedIn(right)) return;
  terminal.say('Your browser is about to open, for you to sign in to Cloudflare and allow this program to manage your servers.');
  if (right === 'domains') terminal.say('This time it also asks to manage the addresses of your domains.');
  await cloud.signIn(right);
  if (!await cloud.isSignedIn(right)) throw new Problem('You are not signed in to Cloudflare.', 'Run the same command again.');
}

/** What only Cloudflare can do. Who installed the server somewhere else does it there. */
export function accountOf({ name, account }: ServerFile): Account {
  if (account) return account;
  throw new Problem(`The server "${name}" is not on Cloudflare: this command cannot change it.`, 'The guide says how to do it: https://github.com/synpub/pocket-kanban/blob/main/docs/DOCKER.md');
}

/** Signs in to the account where the server is. */
export async function signInFor(context: Context, server: ServerFile, right?: Right): Promise<Account> {
  const account = accountOf(server);
  const { cloud, terminal } = context;
  await signIn(context, right);
  if ((await cloud.accounts()).some(({ id }) => id === account.id)) return account;
  terminal.warn(`You are signed in to Cloudflare with another account. The server is on "${account.name}".`);
  if (!await terminal.confirm('Sign in again?', true)) throw new Problem('Nothing has been changed.');
  await cloud.signOut();
  await signIn(context, right);
  if ((await cloud.accounts()).some(({ id }) => id === account.id)) return account;
  throw new Problem(`This is not the account "${account.name}".`, 'Nothing has been changed.');
}

/** How it is set up, or null if there is nothing with its name. Whatever else has that name now must not be touched. */
export async function findOwn({ cloud }: Context, account: Account, server: ServerFile): Promise<Setup | null> {
  const found = await cloud.find(account, server.name);
  if (found && found.settings[SERVER_ID] !== server.id) {
    throw new Problem(`On the account "${account.name}" there is now something else called "${server.name}": it has not been touched.`,
      'If it is a server of yours, run "pocket-kanban connect". If not, "pocket-kanban remove" makes this computer forget the old one.');
  }
  return found;
}

export async function mustFindOwn(context: Context, account: Account, server: ServerFile): Promise<Setup> {
  const found = await findOwn(context, account, server);
  if (!found) throw new Problem(`The server "${server.name}" is no longer on the account "${account.name}".`, 'To make this computer forget it, run "pocket-kanban remove".');
  return found;
}

const TIMES = 60;
const WAIT = 5_000;

/** A new address can take some minutes before it works everywhere. */
export async function waitFor({ clientOf, terminal, wait }: Context, server: ServerFile, version: string): Promise<void> {
  const client = clientOf(server);
  const progress = terminal.progress('Waiting for the server to answer');
  try {
    for (let n = 1; n <= TIMES; n += 1) {
      const isHere = await client.info().then((info) => info?.version === version, () => false);
      // The page alone is not enough: the key has to work too.
      if (isHere && await client.status().then(() => true, () => false)) return progress.to(1, 1);
      progress.to(n, TIMES + 1);
      await wait(WAIT);
    }
  } finally {
    progress.end();
  }
  throw new Problem(`The server has been installed, but it does not answer yet at ${server.address}.`, 'A new address can take a while. Wait some minutes, and run the same command again.');
}
