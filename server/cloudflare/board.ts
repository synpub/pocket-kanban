import { DurableObject } from 'cloudflare:workers';
import type { HistoryPage } from '../../src/sync/protocol';
import { SharedBoard } from '../core/board/board';
import type { Admitted, BoardCopy, BoardNews, Boards, Connection, HistoryQuery, Viewer } from '../core/board/ports';
import { SERVER_LIMITS } from '../core/limits';
import { Refused } from '../core/refused';
import { refusal } from '../http/answer';
import { orgOf, type Env } from './env';
import { filesOn } from './files';
import { dataOf, reply, type Reply } from './rpc';
import { Alarm, databaseOf } from './storage';

function connectionOf(socket: WebSocket): Connection {
  return {
    viewer: socket.deserializeAttachment() as Admitted,
    get isOpen() { return socket.readyState === WebSocket.OPEN; },
    // It may have been closed in this very moment: who was there will ask for what is missing.
    send: (text) => { if (socket.readyState === WebSocket.OPEN) socket.send(text); },
    close: (code) => { if (socket.readyState === WebSocket.OPEN) socket.close(code); },
  };
}

/** One shared board, with its connections. While nobody does anything, it sleeps and they stay open. */
export class Board extends DurableObject<Env> {
  readonly #board: SharedBoard;
  readonly #alarm: Alarm;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    const { storage } = state;
    this.#alarm = new Alarm(storage);
    void state.blockConcurrencyWhile(() => this.#alarm.load());
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.#board = new SharedBoard({
      db: databaseOf(storage),
      now: () => Date.now(),
      connections: () => state.getWebSockets().map(connectionOf),
      files: filesOn(env.FILES),
      copy: (board, copy) => orgOf(env).copyBoard(board, copy),
      wakeAt: this.#alarm.at,
      wipe: () => storage.deleteAll(),
      tellSpace: (board, space) => orgOf(env).boardSpace(board, space),
      space: { bytes: SERVER_LIMITS.boardSpace, characters: SERVER_LIMITS.boardState },
    });
  }

  /** Opens a connection, for who has a ticket. */
  override fetch(request: Request): Response {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return refusal(new Refused('not-found'));
    const viewer = this.#board.admit(new URL(request.url).searchParams.get('ticket') ?? '');
    if (!viewer) return refusal(new Refused('signed-out'));
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(viewer);
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    return this.#board.message(connectionOf(socket), typeof message === 'string' ? message : '');
  }

  /** Says goodbye too, otherwise the browser would wait for it. */
  override webSocketClose(socket: WebSocket): void { socket.close(); }

  override webSocketError(): void { /* The browser opens another one. */ }

  override async alarm(): Promise<void> {
    this.#alarm.wentOff();
    await this.#board.wake();
  }

  tell(board: string, news: BoardNews): void { this.#board.tell(board, news); }
  remove(): Promise<void> { return this.#board.remove(); }
  ticket(viewer: Viewer): Promise<Reply<string>> { return reply(() => this.#board.ticket(viewer)); }
  change(user: string, change: Partial<Omit<BoardCopy, 'seq'>>): Promise<Reply<BoardCopy>> { return reply(() => this.#board.change(user, change)); }
  /** As text: it is only passed on. */
  history(query: HistoryQuery): Promise<Reply<string>> { return reply(() => JSON.stringify(this.#board.history(query))); }
}

export function boardsOn({ BOARD }: Env): Boards {
  const get = (board: string): DurableObjectStub<Board> => BOARD.get(BOARD.idFromName(board));
  return {
    tell: async (board, news) => { await get(board).tell(board, news); },
    remove: async (board) => { await get(board).remove(); },
    ticket: async (board, viewer) => dataOf(await get(board).ticket(viewer)),
    change: async (board, user, change) => dataOf(await get(board).change(user, change)),
    history: async (board, query) => JSON.parse(dataOf(await get(board).history(query))) as HistoryPage,
  };
}
