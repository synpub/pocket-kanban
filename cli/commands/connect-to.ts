import { randomUUID } from 'node:crypto';
import type { Context } from '../context';
import { ServerProblem } from '../client';
import { SERVER_NAME } from '../home';
import { Problem } from '../problem';

const KEY = /^[\w-]{40,200}$/;
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

/** The key goes there at each request: never without HTTPS, except on this computer (F2-290). */
function originOf(text: string): string {
  const url = URL.canParse(text) ? new URL(text) : null;
  const isSafe = url !== null && (url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL.includes(url.hostname)));
  if (!isSafe || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Problem('This is not the address of a server.', 'Write it like this: https://kanban.example.com');
  return url.origin;
}

/** A server that is not on Cloudflare, such as one in a container (F2-229): whoever installed it has chosen its key. */
export async function connectTo({ clientOf, home, terminal }: Context, given: string, givenName?: string): Promise<void> {
  const address = originOf(given);
  if (!await clientOf({ address, operatorKey: '' }).info(3)) throw new Problem(`What answers at ${address} is not a server of Pocket Kanban.`, 'Nothing has been changed.');
  const checkName = (text: string): string | null => (SERVER_NAME.test(text) ? null : 'Use only small letters, digits and hyphens.');
  const servers = await home.servers();
  const free = ['pocket-kanban', 'pocket-kanban-docker'].find((each) => !servers.some((server) => server.name === each && server.address !== address)) ?? '';
  const name = givenName ?? await terminal.ask('A name for it, on this computer', { initial: free, check: checkName });
  if (checkName(name)) throw new Problem(checkName(name)!);
  const known = servers.find((server) => server.name === name);
  if (known && (known.account || known.address !== address)) throw new Problem(`This computer already has a server called "${name}": ${known.address}`, 'Choose another name.');
  const operatorKey = await terminal.askSecret('Its OPERATOR_KEY');
  const wrongKey = new Problem('This is not the OPERATOR_KEY of the server.', 'It is where you wrote it to start the container, for example in the file .env. Nothing has been changed.');
  if (!KEY.test(operatorKey)) throw wrongKey;
  const { version } = await clientOf({ address, operatorKey }).status().catch((error: unknown) => {
    throw error instanceof ServerProblem && error.code === 'signed-out' ? wrongKey : error;
  });
  await home.save({ id: known?.id ?? randomUUID(), name, account: null, address, operatorKey, version, previous: null, domain: null });
  terminal.say(`Connected: this computer can now back up ${address}, and restore a backup there.`);
}
