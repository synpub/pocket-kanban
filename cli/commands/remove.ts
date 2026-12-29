import { SERVER_ID, type Account, type Setup } from '../cloud';
import { SAME_ACCOUNT } from '../../server/core/files/place';
import { chooseServer, signInFor, type Context } from '../context';
import type { ServerFile } from '../home';
import { Problem } from '../problem';
import { saveBackup } from './backup';

/** Also one whose installation was not complete. */
async function pickAny({ home, terminal }: Context, name?: string): Promise<ServerFile> {
  const servers = (await home.servers()).filter((server) => name === undefined || server.name === name);
  if (!servers.length) throw new Problem('This computer does not know this server.');
  return chooseServer(terminal, servers);
}

async function offerBackup(context: Context, server: ServerFile): Promise<void> {
  const { clientOf, terminal } = context;
  try {
    if ((await clientOf(server).status()).org === null) return;
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return terminal.warn(`${error.message}${error.advice ? ` ${error.advice}` : ''}\n  Now its content cannot be saved: if you go on, it is lost.`);
  }
  if (await terminal.confirm('Make a backup first?', true)) await saveBackup(context, server);
}

async function removeFrom(context: Context, account: Account, server: ServerFile): Promise<void> {
  const { cloud, terminal } = context;
  await offerBackup(context, server);
  const typed = await terminal.ask(`To delete it, type its name (${server.name})`);
  if (typed !== server.name) throw new Problem('The name is not the same: nothing has been deleted.');
  await cloud.remove(account, server.name);
  if (await cloud.find(account, server.name)) throw new Problem('Cloudflare has not deleted the server.', 'Try again, or delete it from the site of Cloudflare.');
}

function sayWhatIsLeft({ cloud, terminal }: Context, account: Account, { settings: { FILES_PLACE: place }, bucket }: Setup): void {
  if (bucket) terminal.say(`The attachments on R2 are still there: delete the bucket "${bucket}" on ${cloud.bucketPage(account)}`);
  if (place && place !== SAME_ACCOUNT) terminal.say('The attachments in the external storage are still there: delete them from its site, in the folder "pocket-kanban".');
}

/** What is somewhere else is deleted there. */
async function forget({ home, terminal }: Context, server: ServerFile): Promise<void> {
  terminal.say(`The server ${server.address} is not on Cloudflare: this computer can only forget its key. The server stays as it is.`);
  if (!await terminal.confirm('Should this computer forget it?')) throw new Problem('Nothing has been changed.');
  await home.forget(server);
  terminal.say('This computer has forgotten it.');
}

export async function remove(context: Context, name?: string): Promise<void> {
  const { cloud, home, terminal } = context;
  const server = await pickAny(context, name);
  if (!server.account) return forget(context, server);
  terminal.warn(`This deletes the server ${server.address} for everybody: its people, its boards, their history and their attachments. It cannot be undone.`);
  const account = await signInFor(context, server);
  const setup = await cloud.find(account, server.name);
  if (setup && setup.settings[SERVER_ID] !== server.id) {
    terminal.warn(`On the account "${account.name}" there is now something else called "${server.name}": it will not be touched.`);
    if (!await terminal.confirm('Should this computer forget it?')) throw new Problem('Nothing has been changed.');
  } else if (setup) await removeFrom(context, account, server);
  await home.forget(server);
  if (!setup || setup.settings[SERVER_ID] !== server.id) return terminal.say('The server was not there any more: this computer has forgotten it.');
  terminal.say('The server has been deleted.');
  sayWhatIsLeft(context, account, setup);
}
