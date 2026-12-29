import { randomBytes, randomUUID } from 'node:crypto';
import type { Account } from '../cloud';
import { accountOf, ownVersion, pickServer, signIn, signInFor, type Context } from '../context';
import { SERVER_NAME, type ServerFile } from '../home';
import { Problem } from '../problem';
import { deploy } from './deploy';
import { showToken } from './token';

/** 256 bits: nobody can guess it (F2-217). */
export const newOperatorKey = (): string => randomBytes(32).toString('base64url');
export const OPERATOR_KEY = 'OPERATOR_KEY';

const DEFAULT_NAME = 'pocket-kanban';
const checkName = (name: string): string | null => (SERVER_NAME.test(name) ? null : 'Only small letters, numbers and hyphens, up to 50.');

export async function pickAccount({ cloud, terminal }: Context): Promise<Account> {
  const accounts = await cloud.accounts();
  if (!accounts.length) throw new Problem('There is no account on Cloudflare that you can use.');
  return accounts.length === 1 ? accounts[0]! : terminal.choose('Which account of Cloudflare?', accounts.map((account) => ({ label: account.name, value: account })));
}

/** The free name of the account, for its addresses. It is asked only once in the life of the account. */
async function ensureOwnName({ cloud, terminal }: Context, account: Account): Promise<string> {
  const found = await cloud.ownName(account);
  if (found) return found;
  terminal.say('Your account needs a name for its free addresses, such as "acme" in https://pocket-kanban.acme.workers.dev.');
  terminal.say('Everybody can see it, and it is the same for all that you will ever put on this account.');
  for (;;) {
    const name = await terminal.ask('Name of the account', { check: checkName });
    if (await cloud.takeName(account, name)) return name;
    terminal.say('Somebody else already has it. Please choose another one.');
  }
}

/** Never on top of something else: only on a name that is free (F2-212). */
async function pickName({ cloud, terminal }: Context, account: Account, ownName: string): Promise<string> {
  terminal.say(`The name of the server becomes part of its address: https://<name>.${ownName}.workers.dev`);
  for (;;) {
    const name = await terminal.ask('Name of the server', { initial: DEFAULT_NAME, check: checkName });
    if (!await cloud.find(account, name)) return name;
    terminal.say(`On this account there is already something called "${name}". Please choose another name.`);
    terminal.say('If it is your server, stop here and run "pocket-kanban connect".');
  }
}

async function prepare(context: Context): Promise<ServerFile> {
  const { cloud, home, terminal } = context;
  terminal.step('1. Your account on Cloudflare');
  terminal.say('The server runs on an account of yours. The free plan is enough, and needs no payment card.');
  if (!await cloud.isSignedIn() && !await terminal.confirm('Do you already have an account on Cloudflare?', true)) {
    terminal.say(`Create it on ${cloud.signUpPage}, and confirm your email address.`);
    terminal.open(cloud.signUpPage);
    while (!await terminal.confirm('Is your account ready?', true));
  }
  await signIn(context);
  const account = await pickAccount(context);
  terminal.say(`Account: ${account.name}`);

  terminal.step('2. The address of the server');
  const ownName = await ensureOwnName(context, account);
  const name = await pickName(context, account, ownName);
  return home.save({ id: randomUUID(), name, account, address: cloud.addressOf(ownName, name), operatorKey: newOperatorKey(), version: null, previous: null, domain: null });
}

/** What was left halfway goes on, with the same name and the same key. */
async function findHalfway({ home, terminal }: Context): Promise<ServerFile | null> {
  const halfway = (await home.servers()).find(({ version }) => version === null);
  if (!halfway) return null;
  terminal.say(`The installation of "${halfway.name}" was not complete: going on from where it was.`);
  return halfway;
}

export async function install(context: Context): Promise<ServerFile> {
  const { home, program, terminal } = context;
  const halfway = await findHalfway(context);
  if (!halfway && (await home.servers()).length && !await terminal.confirm('This computer already has a server. Install another one?')) return pickServer(context);
  const server = halfway ?? await prepare(context);
  const account = halfway ? await signInFor(context, server) : accountOf(server);

  terminal.step('3. The server');
  terminal.say(`Creating the server, with its database, and uploading the web app: ${server.address}`);
  const version = await ownVersion(context);
  await deploy(context, account, server, { folder: program, version, isNew: true, secrets: { [OPERATOR_KEY]: server.operatorKey } });
  const done = await home.save({ ...server, version: version.version });

  terminal.step('4. The first admin');
  terminal.say('The server is ready. Open this link in your browser, to create your Org and become its first admin:');
  await showToken(context, done);
  terminal.say('\nTo restore a backup instead, run "pocket-kanban restore <file>" before using it.');
  return done;
}
