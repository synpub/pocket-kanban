import { t } from '../i18n';
import type { ConnectedServer } from '../org/server-record';
import { listBoards } from '../storage/boards';
import { listServers } from '../storage/servers';
import type { MenuItem } from './menu';
import { CONNECT_ADDRESS, copyAddress, localAddress, sharedAddress } from './places';

/** Leaves this page for another one of the extension. */
export type Go = (address: string) => void;

const choice = (label: string, run: () => void): MenuItem => ({ label, run, checked: false, radio: true });

function boardsOf({ id, boards, session }: ConnectedServer, go: Go): readonly MenuItem[] {
  if (session === null) return [{ label: t.org.servers.again, icon: 'person', run: () => go(sharedAddress(id)) }];
  if (!boards.length) return [{ label: t.org.noBoards.user, run: () => go(sharedAddress(id)) }];
  return boards.map(({ id: board, name, rights }) => choice(rights === 'read' ? t.org.menu.readOnlyBoard(name) : name, () => go(sharedAddress(id, board))));
}

/**
 * All the boards of the extension: first the local ones, then those of each Org, with its name (F2-242). `here` is the
 * server of this page, empty for the local boards, and `own` are its boards. With no servers there is nothing to divide.
 */
export async function groupBoards(here: string, own: readonly MenuItem[], go: Go): Promise<readonly MenuItem[]> {
  const servers = await listServers();
  if (!servers.length) return own;
  const local = here === '' ? own : (await listBoards()).map(({ id, name }) => choice(name, () => go(localAddress(id))));
  return [
    { group: t.org.servers.local, items: local.length ? local : [{ label: t.page.createBoard, icon: 'plus', run: () => go(localAddress()) }] },
    ...servers.map((server) => ({ group: server.org, items: server.id === here ? own : boardsOf(server, go) })),
  ];
}

export const connectItem = (go: Go): MenuItem => ({ label: t.org.servers.connect, icon: 'cloud', run: () => go(CONNECT_ADDRESS) });

/** Only admins can copy a board to a server, and only while they are signed in there (F2-245). */
export const copyItems = async (board: string, go: Go): Promise<readonly MenuItem[]> => (await listServers())
  .filter(({ user, session }) => session !== null && user.role === 'admin')
  .map(({ id, org }) => ({ label: t.org.copying.menu(org), icon: 'cloudUp', run: () => go(copyAddress(id, board)) }));

/** The boards of the servers, apart from one. */
export async function boardsOnServers(except = ''): Promise<readonly string[]> {
  return (await listServers()).filter(({ id }) => id !== except).flatMap(({ boards }) => boards.map(({ id }) => id));
}
