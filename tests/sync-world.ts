import { db } from '../src/storage/db';
import type { Place } from '../src/sync/copies';
import type { SessionDelays } from '../src/sync/shared-session';
import { FileRefused, Unreachable, type Remote, type WireEvents } from '../src/sync/remote';
import type { TestOrg } from '../server/tests/helpers';
import type { Browser } from '../server/tests/helpers';
import type { Socket } from '../server/tests/world';

/** The tests cannot wait. */
export const QUICK: SessionDelays = { retry: [1, 2, 4], ping: 60_000, pong: 1_000, send: 1, full: 20, save: 5 };

/** The network between a browser and the real server, in memory. */
export class Network implements Remote {
  online = true;
  socket: Socket | null = null;
  /** Messages to the server go through here: null loses one. */
  filter: (text: string) => string | null = (text) => text;
  uploads = 0;

  constructor(private readonly org: TestOrg, private readonly browser: Browser, private readonly board = org.alpha) {}

  private async ask(method: string, path: string): Promise<unknown> {
    if (!this.online) throw new Unreachable('offline');
    const { data, error } = await this.browser.call(method, `/api/boards/${this.board}${path}`);
    if (!error) return data;
    throw new Unreachable(error.code === 'signed-out' ? 'signed-out' : error.code === 'not-found' ? 'ended' : 'server');
  }

  async connect({ onText, onClose }: WireEvents) {
    const { ticket } = await this.ask('POST', '/ticket') as { ticket: string };
    const socket = this.org.server.world.connect(this.board, ticket);
    if (!socket || !this.online) throw new Unreachable('server');
    this.socket = socket;
    // As on a real network, what is sent arrives later, in order.
    socket.onMessage = (text) => { setImmediate(() => onText(text)); };
    socket.onClose = (code) => { setImmediate(() => onClose(code)); };
    return {
      send: (text: string) => {
        if (text === 'ping') return void socket.onMessage?.('pong');
        const sent = this.filter(text);
        if (sent !== null) setImmediate(() => void (socket.isOpen && socket.tell(sent)));
      },
      close: () => { socket.onClose = null; socket.close(1000); },
    };
  }

  /** As when the network goes away. */
  drop(): void { this.socket?.close(1006); }
  goOffline(): void {
    this.online = false;
    this.drop();
  }

  private file(method: string, sha: string, body?: Blob): Promise<Response> {
    return Promise.resolve(body?.arrayBuffer()).then((bytes) => this.org.server.serve(new Request(`https://kanban.example/api/boards/${this.board}/files/${sha}`, {
      method, headers: { cookie: this.browser.cookie!, ...(method === 'GET' ? {} : { origin: 'https://kanban.example', 'content-length': String(bytes!.byteLength) }) }, ...(bytes ? { body: bytes } : {}),
    })));
  }

  async upload(sha: string, content: Blob): Promise<void> {
    if (!this.online) throw new Unreachable('offline');
    this.uploads += 1;
    const response = await this.file('PUT', sha, content);
    if (response.ok) return;
    const { error } = await response.json() as { error: { code: string } };
    if (error.code === 'files-full') throw new FileRefused('files-full');
  }

  async download(sha: string): Promise<Blob | null> {
    if (!this.online) throw new Unreachable('offline');
    const response = await this.file('GET', sha);
    return response.ok ? await response.blob() : null;
  }

  async history(before: number | null, count: number, card?: string) {
    return await this.ask('GET', `/history?count=${count}${before === null ? '' : `&before=${before}`}${card ? `&card=${card}` : ''}`) as never;
  }
}

export const placeOf = (org: TestOrg, user: string): Place => ({ server: '', user, board: org.alpha });

export async function until(check: () => unknown, what: string | (() => string) = 'it'): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > 5_000) throw new Error(`Waited too long for ${typeof what === 'string' ? what : what()}`);
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
}

/** The names that the tests give to other browsers of the same person: for the storage they are servers, and it wants to know them. */
export async function knowServers(...ids: readonly string[]): Promise<void> {
  const database = await db();
  await Promise.all(ids.map((id) => database.put('servers', { id } as never)));
}
