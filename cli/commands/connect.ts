import * as v from 'valibot';
import { SERVER_ID, type Account } from '../cloud';
import { signIn, type Context } from '../context';
import { SERVER_NAME, type ServerFile } from '../home';
import { Problem } from '../problem';
import { newOperatorKey, OPERATOR_KEY, pickAccount } from './install';

const TIMES = 30;
const WAIT = 2_000;

const notOurs = (name: string): Problem => new Problem(`What is called "${name}" on this account is not a server of Pocket Kanban.`, 'Nothing has been changed.');

/** The new key takes some seconds to arrive everywhere. */
async function waitForKey({ clientOf, terminal, wait }: Context, server: ServerFile): Promise<string> {
  const progress = terminal.progress('Waiting for the new key');
  try {
    for (let n = 1; ; n += 1) {
      try {
        const { version } = await clientOf(server).status();
        progress.to(1, 1);
        return version;
      } catch (error) {
        if (n >= TIMES) throw error;
        progress.to(n, TIMES + 1);
        await wait(WAIT);
      }
    }
  } finally {
    progress.end();
  }
}

async function find({ clientOf, cloud, terminal }: Context, account: Account, name: string, known: ServerFile | undefined): Promise<{ readonly address: string; readonly version: string }> {
  const ownName = await cloud.ownName(account);
  if (!ownName) throw new Problem('There is no server on this account.');
  const address = known?.address ?? cloud.addressOf(ownName, name);
  // Whatever answers there must be ours: its secrets are about to change.
  const info = await clientOf({ address, operatorKey: '' }).info(3);
  if (!info) throw notOurs(name);
  terminal.say(`Found: ${address}`);
  return { address, version: info.version };
}

/** From another computer, or if the key was lost: being able to change the server is what proves whose it is (F2-217). */
export async function connect(context: Context, givenName?: string): Promise<void> {
  const { cloud, home, terminal } = context;
  await signIn(context);
  const account = await pickAccount(context);
  const name = givenName ?? await terminal.ask('Name of the server', { initial: 'pocket-kanban', check: (text) => (SERVER_NAME.test(text) ? null : 'This is not the name of a server.') });
  const setup = SERVER_NAME.test(name) ? await cloud.find(account, name) : null;
  if (!setup) throw new Problem(`On the account "${account.name}" there is no server called "${name}".`);
  const id = v.safeParse(v.pipe(v.string(), v.uuid()), setup.settings[SERVER_ID]);
  if (!id.success) throw notOurs(name);
  const known = (await home.servers()).find((server) => server.name === name && server.account?.id === account.id);
  const { address, version } = await find(context, account, name, known);
  terminal.say('This computer will receive a new key. If another one was used to manage the server, it will have to do the same to go on.');
  if (!await terminal.confirm('Go on?', true)) throw new Problem('Nothing has been changed.');
  // Saved before it is used: if something stops here, the same command can be run again.
  const server = await home.save({ id: id.output, name, account, address, operatorKey: newOperatorKey(), version, previous: null, domain: known?.domain ?? null });
  await cloud.setSecret(account, name, OPERATOR_KEY, server.operatorKey);
  await home.save({ ...server, version: await waitForKey(context, server) });
  terminal.say(`Connected: this computer can now manage ${address}`);
}
