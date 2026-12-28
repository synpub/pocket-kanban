import { orgApi, type OrgApi } from '../org/api';
import { hasAccess } from '../org/access';
import { OrgError } from '../org/error';
import type { ConnectedServer } from '../org/server-record';
import { changeServer, endSession, listServers, readServer } from '../storage/servers';
import { countUnsent } from '../storage/shared';
import { Errands } from '../sync/errands';
import { remoteBoard } from '../sync/http-remote';
import type { Remote } from '../sync/remote';
import { SESSION_DELAYS, type SessionDelays } from '../sync/shared-session';
import { visit } from '../sync/visit';
import { clearAlert, heard, showBadge } from './unread';

type Reachable = ConnectedServer & { readonly session: string };

export interface RoundsOptions {
  readonly api: (server: Reachable) => Pick<OrgApi, 'boards' | 'unread'>;
  readonly remote: (server: Reachable, board: string) => Remote;
  readonly delays: SessionDelays;
  readonly onError: (error: unknown) => void;
}

const THROUGH_THE_NETWORK: Omit<RoundsOptions, 'onError'> = {
  api: ({ origin, session, user }) => orgApi({ origin, session, user: user.id }),
  remote: ({ origin, session, user }, board) => remoteBoard({ origin, session, user: user.id, board }),
  delays: SESSION_DELAYS,
};

/** What the service worker does for the connected servers when no page does it (F2-248). */
export class Rounds {
  readonly #options: RoundsOptions;
  #running: Promise<void> | null = null;
  #again = false;

  constructor(options: Pick<RoundsOptions, 'onError'> & Partial<RoundsOptions>) { this.#options = { ...THROUGH_THE_NETWORK, ...options }; }

  /** Takes to each server what waits for it. Those with nothing to send are not even contacted. */
  run(): Promise<void> {
    this.#again = true;
    this.#running ??= this.#runAll().finally(() => { this.#running = null; });
    return this.#running;
  }

  /** Asks each server whether there is something new for the person (F2-283). */
  async check(): Promise<void> {
    await this.#attempt(async () => {
      await Promise.all((await listServers()).map((known) => this.#attempt(async () => {
        const server = await this.#reach(known);
        if (!server) return;
        const unread = await this.#options.api(server).unread().catch((error: unknown) => this.#failed(server, error));
        await heard(server.id, unread, false);
      })));
      // A server may have been disconnected, or its session may be over.
      await showBadge();
    });
  }

  /** One board, also if it has never been here. Tells whether nothing of it is waiting any more. */
  async visit(id: string, board: string): Promise<boolean> {
    const server = await this.#reach(await readServer(id));
    if (!server?.boards.some((one) => one.id === board)) return false;
    const { onError, remote, delays } = this.#options;
    const { outcome, leave } = visit({ server: id, user: server.user.id, board }, remote(server, board), delays, {
      onError, onLost: () => {}, onOver: (why) => { if (why === 'signed-out') void this.#over(server); },
    });
    const found = await outcome;
    await leave();
    // It must not be proposed again.
    if (found === 'ended') await this.#attempt(async () => { await this.#listOf(server); });
    return found === 'done';
  }

  async #runAll(): Promise<void> {
    while (this.#again) {
      this.#again = false;
      await this.#attempt(async () => {
        // One that cannot be reached does not make the others wait.
        await Promise.all((await listServers()).map((server) => this.#attempt(() => this.#send(server))));
      });
    }
  }

  async #send(known: ConnectedServer): Promise<void> {
    if (!await countUnsent(known.id, known.user.id)) return;
    const server = await this.#reach(known);
    if (!server) return;
    const { onError, remote, delays } = this.#options;
    const errands = new Errands({ server: server.id, user: server.user.id, remote: (board) => remote(server, board), delays, isOpen: () => false }, {
      // What was refused is written down: the person sees it the next time that they open the shared boards.
      onError, onLost: () => {}, onOver: (why) => { if (why === 'signed-out') void this.#over(server); },
    });
    await errands.run(await this.#listOf(server));
  }

  async #listOf(server: Reachable): Promise<readonly string[]> {
    const boards = await this.#options.api(server).boards().catch((error: unknown) => this.#failed(server, error));
    await changeServer(server.id, { boards });
    return boards.map(({ id }) => id);
  }

  async #failed(server: Reachable, error: unknown): Promise<never> {
    if (error instanceof OrgError && error.code === 'signed-out') await this.#over(server);
    throw error;
  }

  /** Null if the session has ended, or the user has taken away the access to the address. */
  async #reach(server: ConnectedServer | null): Promise<Reachable | null> {
    if (!server || server.session === null || !await hasAccess(server.origin)) return null;
    return { ...server, session: server.session };
  }

  #over({ id, session }: Reachable): Promise<void> {
    return this.#attempt(async () => {
      await endSession(id, session);
      await clearAlert(id);
    });
  }

  async #attempt(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      // Without a connection there is nothing to say: it will be tried again.
      if (!(error instanceof OrgError)) this.#options.onError(error);
    }
  }
}
