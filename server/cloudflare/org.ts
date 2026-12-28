import { DurableObject } from 'cloudflare:workers';
import { version } from '../../package.json';
import { backUpOrg, mustBeEmpty, restoreOrg } from '../core/backup/org';
import type { BoardCopy, BoardSpace, NewsForOrg } from '../core/board/ports';
import { copyBoard } from '../core/boards';
import type { FileSpace } from '../core/files/keeper';
import { hear } from '../core/hearing';
import { Lines, type Line, type Listener } from '../core/lines';
import { Pace } from '../core/pace';
import type { Services } from '../core/ports';
import { sendPushes } from '../core/push';
import { Refused } from '../core/refused';
import { setBoardSpace, setFileSpace } from '../core/space';
import type { Bytes } from '../core/streams';
import { tellBoards } from '../core/telling';
import { refusal } from '../http/answer';
import { createApp } from '../http/app';
import { backupBoardsOn, boardsOn } from './board';
import { filesIn, type Env } from './env';
import { hasherOn } from './hash';
import { isOverLimit, reply, type Reply } from './rpc';
import { Alarm, databaseOf } from './storage';

export const LINE = '/api/me/connect';
const PUSH_WAIT = 10_000;

function lineOf(socket: WebSocket): Line {
  const isOpen = (): boolean => socket.readyState === WebSocket.OPEN;
  return {
    listener: socket.deserializeAttachment() as Listener,
    send: (text) => { if (isOpen()) socket.send(text); },
    close: (code) => { if (isOpen()) socket.close(code); },
  };
}

/** To an address that has already been checked: it must not lead anywhere else. */
async function push(endpoint: string, headers: Readonly<Record<string, string>>): Promise<number> {
  const response = await fetch(endpoint, { method: 'POST', headers, redirect: 'manual', signal: AbortSignal.timeout(PUSH_WAIT) });
  await response.body?.cancel();
  return response.status;
}

/** The Org of this server: people, sessions, invitations, boards and rights. There is only one. */
export class Org extends DurableObject<Env> {
  readonly #services: Services;
  readonly #alarm: Alarm;
  #handle!: (request: Request) => Promise<Response>;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    this.#alarm = new Alarm(state.storage);
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.#services = {
      db: databaseOf(state.storage),
      hasher: hasherOn(env.HASH),
      boards: boardsOn(env),
      wakeAt: this.#alarm.at,
      now: () => Date.now(),
      pace: new Pace(() => Date.now()),
      files: filesIn(env),
      lines: new Lines(() => state.getWebSockets().map(lineOf), () => Date.now()),
      push,
      operatorKey: env.OPERATOR_KEY || null,
      version,
    };
    // Until it is ready, the requests wait.
    void state.blockConcurrencyWhile(async () => {
      await this.#alarm.load();
      // Cloudflare writes the address, whatever the client sends.
      this.#handle = await createApp({ ...this.#services, addressOf: (request) => request.headers.get('cf-connecting-ip') ?? '', isOverLimit });
    });
  }

  override fetch(request: Request): Response | Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    return pathname === LINE ? this.#openLine(request, searchParams.get('ticket') ?? '') : this.#handle(request);
  }

  /** For who has a ticket. It stays open while the Org sleeps. */
  #openLine(request: Request, ticket: string): Response {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return refusal(new Refused('not-found'));
    const listener = this.#services.lines.admit(ticket);
    if (!listener) return refusal(new Refused('signed-out'));
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(listener);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Nothing is ever said on it from the other side, except `ping`, which does not arrive here. */
  override webSocketMessage(socket: WebSocket): void { socket.close(1008); }
  override webSocketClose(socket: WebSocket): void { socket.close(); }
  override webSocketError(): void { /* The browser opens another one. */ }

  override async alarm(): Promise<void> {
    this.#alarm.wentOff();
    await tellBoards(this.#services);
    await sendPushes(this.#services);
  }

  /** For the operator. */
  backUp(): Promise<Reply<string>> { return reply(() => JSON.stringify(backUpOrg(this.#services.db))); }
  mustBeEmpty(): Promise<Reply<void>> { return reply(() => mustBeEmpty(this.#services.db)); }
  async restore(backup: string, content: Bytes): Promise<Reply<void>> {
    const { db, wakeAt, now } = this.#services;
    const boards = backupBoardsOn(this.env);
    const done = await reply(() => restoreOrg(db, content, async (board) => (await boards.progress(board, backup)).done));
    if (done.ok) wakeAt(now());
    return done;
  }

  /** From the boards, and from where the files are. */
  copyBoard(board: string, copy: BoardCopy): void { copyBoard(this.#services.db, board, copy); }
  hear(board: string, news: readonly NewsForOrg[]): void { hear(this.#services, board, news); }
  boardSpace(board: string, space: BoardSpace): boolean { return setBoardSpace(this.#services.db, board, space); }
  fileSpace(object: string, space: FileSpace): boolean { return setFileSpace(this.#services.db, this.#services.files, object, space); }
}
