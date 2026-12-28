import { countDrafts, dropDrafts } from '../board/drafts';
import type { ConnectedServer } from '../org/server-record';
import { db, write } from './db';
import { countLost, countUnsent, forgetPerson } from './shared';

const byName = (a: ConnectedServer, b: ConnectedServer): number => a.org.localeCompare(b.org) || a.id.localeCompare(b.id);
const boardsOf = ({ boards }: ConnectedServer): ReadonlySet<string> => new Set(boards.map(({ id }) => id));

let channel: BroadcastChannel | undefined;
const open = (): BroadcastChannel => (channel ??= new BroadcastChannel('pocket-kanban servers'));

/** Calls back with the ID of a server when another page of the extension connects it, changes it or disconnects it. */
export function watchServers(onChange: (id: string) => void): () => void {
  const listener = ({ data }: MessageEvent<string>): void => onChange(data);
  const source = open();
  source.addEventListener('message', listener);
  return () => source.removeEventListener('message', listener);
}

/** Those that the extension is connected to, by name. */
export const listServers = async (): Promise<readonly ConnectedServer[]> => (await (await db()).getAll('servers')).toSorted(byName);

export const readServer = async (id: string): Promise<ConnectedServer | null> => (await (await db()).get('servers', id)) ?? null;

export async function saveServer(server: ConnectedServer): Promise<void> {
  await write(['servers'], (tx) => tx.objectStore('servers').put(server));
  open().postMessage(server.id);
}

type Change = Partial<Omit<ConnectedServer, 'id'>>;

/** Null if it has been disconnected meanwhile: it must not come back. */
export async function changeServer(id: string, change: Change | ((server: ConnectedServer) => Change)): Promise<ConnectedServer | null> {
  const [before, after] = await write(['servers'], async (tx) => {
    const known = await tx.objectStore('servers').get(id);
    if (!known) return [null, null];
    const next = { ...known, ...(typeof change === 'function' ? change(known) : change) };
    await tx.objectStore('servers').put(next);
    return [known, next];
  });
  if (JSON.stringify(before) !== JSON.stringify(after)) open().postMessage(id);
  return after;
}

/** Unless meanwhile there is another one. */
export async function endSession(id: string, session: string): Promise<void> {
  const ended = await write(['servers'], async (tx) => {
    const known = await tx.objectStore('servers').get(id);
    if (known?.session !== session) return false;
    await tx.objectStore('servers').put({ ...known, session: null });
    return true;
  });
  if (ended) open().postMessage(id);
}

/** What would be lost by disconnecting it: never sent, refused and not yet seen, or still being typed (F2-243). */
export async function leftOn(server: ConnectedServer, store: Storage = localStorage): Promise<number> {
  const [unsent, lost] = await Promise.all([countUnsent(server.id, server.user.id), countLost(server.id, server.user.id)]);
  return unsent + lost + countDrafts(boardsOf(server), store);
}

/** Nothing of it stays here. */
export async function forgetServer(server: ConnectedServer, store: Storage = localStorage): Promise<void> {
  // First of all: from now on what other pages still have of it is not saved.
  await write(['servers'], (tx) => tx.objectStore('servers').delete(server.id));
  await forgetPerson(server.id, server.user.id);
  dropDrafts(boardsOf(server), store);
  open().postMessage(server.id);
}
