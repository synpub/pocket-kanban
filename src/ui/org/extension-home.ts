import { wakeWorker } from '../../background/messages';
import { messageFor } from '../../errors';
import { askNotifications, clearAlert, heard, mayNotify, showBadge } from '../../background/unread';
import { LANGUAGE, t } from '../../i18n';
import { returnAccess } from '../../org/access';
import { isSpoken, tooFar } from '../../org/connect';
import { OrgError } from '../../org/error';
import type { ConnectedServer } from '../../org/server-record';
import { listBoards } from '../../storage/boards';
import { changeServer, endSession, forgetServer, leftOn, listServers, readServer, watchServers } from '../../storage/servers';
import { boardsOnServers, connectItem, groupBoards, type Go } from '../board-groups';
import type { PageTools } from '../host';
import { localAddress } from '../places';
import type { Alerts, Home } from './home';

/** What is being typed is found again on the next page. */
const goFrom = ({ setAside, typing }: PageTools): Go => (address) => {
  if (typing()) setAside();
  location.assign(address);
};

/** What goes wrong in what nobody has asked for is only written down. */
const quietly = async (work: Promise<unknown>): Promise<void> => {
  try {
    await work;
  } catch (error) {
    console.warn('[Pocket Kanban]', messageFor(error));
  }
};

/** Chrome is asked only once for all the servers, but each one has its own choice. */
const alertsOf = (id: string): Alerts => ({
  text: t.org.notices.systemExtension,
  state: async () => ((await readServer(id))?.alerts && await mayNotify() ? 'on' : 'off'),
  turnOn: async () => {
    if (!await askNotifications()) return 'off';
    await changeServer(id, { alerts: true });
    return 'on';
  },
  turnOff: async () => {
    await changeServer(id, { alerts: false });
    await clearAlert(id);
    return 'off';
  },
});

/** A server that the extension is connected to. */
export function extensionHome(server: ConnectedServer): Home {
  const { id, origin, org, session } = server;
  const { servers } = t.org;
  /** Disconnected here, on purpose: the page already knows where to go. */
  let leaving = false;
  let last = server.last?.board ?? null;
  const now = async (): Promise<ConnectedServer> => await readServer(id) ?? server;
  return {
    server: id, origin, ...(session ? { session } : {}), recommends: false, stale: true,
    settings: { asBrowser: t.settings.languageOfChrome },
    farewell: {
      label: servers.disconnect, question: servers.question(org), confirm: servers.confirm, always: true,
      text: (left) => (left ? `${servers.unsent(left)} ${servers.questionText}` : servers.questionText),
    },
    alerts: alertsOf(id),
    heard: (unread, seen) => heard(id, unread, seen),
    last: () => last,
    opened: (board) => {
      if (last === board) return;
      last = board;
      void quietly(changeServer(id, { last: { board, at: Date.now() } }));
    },
    // What is kept here is under the ID of the person: the server cannot say that they are now somebody else.
    learned: async (user, boards) => { await changeServer(id, (known) => (known.user.id === user.id ? { user, boards } : {})); },
    started: async (api) => {
      await quietly(changeServer(id, { language: LANGUAGE }));
      if (last) await quietly(changeServer(id, { last: { board: last, at: Date.now() } }));
      // What has not been sent yet is up to the service worker.
      addEventListener('pagehide', () => void wakeWorker());
      watchServers((changed) => void quietly((async () => {
        if (changed !== id || leaving) return;
        const next = await readServer(id);
        // Another page has disconnected it, or has connected it again.
        if (!next) location.replace(localAddress());
        else if (next.session !== session) location.reload();
      })()));
      await quietly(api.org().then(({ name }) => changeServer(id, { org: name })));
    },
    left: async () => leftOn(await now()),
    signOut: async (api) => {
      try {
        await api.signOut();
      } catch (error) {
        // The server may be gone for good, and it must be possible to disconnect it anyway. The secret is deleted here.
        if (!(error instanceof OrgError)) throw error;
      }
    },
    forget: async () => {
      leaving = true;
      await clearAlert(id);
      await forgetServer(await now());
      await returnAccess(origin, await listServers());
      await wakeWorker();
    },
    goodbye: () => location.assign(localAddress()),
    comeBack: async () => {
      if (session) await endSession(id, session);
      await Promise.all([clearAlert(id), showBadge()]);
      location.reload();
    },
    menu: async (own, page) => {
      const go = goFrom(page);
      return [...await groupBoards(id, own, go), 'separator', connectItem(go)];
    },
    elsewhere: async () => new Set([...await boardsOnServers(id), ...(await listBoards()).map((board) => board.id)]),
    outdated: async (api) => {
      const { protocol } = await api.server();
      return { text: isSpoken(protocol) ? t.org.statusText.outdated : messageFor(tooFar(protocol)) };
    },
  };
}
