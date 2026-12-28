import { DurableObject } from 'cloudflare:workers';
import { version } from '../../package.json';
import { backUpOrg, mustBeEmpty, restoreOrg } from '../core/backup/org';
import type { BoardCopy, BoardSpace } from '../core/board/ports';
import { copyBoard } from '../core/boards';
import type { FileSpace } from '../core/files/keeper';
import { Pace } from '../core/pace';
import type { Services } from '../core/ports';
import { setBoardSpace, setFileSpace } from '../core/space';
import type { Bytes } from '../core/streams';
import { tellBoards } from '../core/telling';
import { createApp } from '../http/app';
import { backupBoardsOn, boardsOn } from './board';
import { filesIn, type Env } from './env';
import { hasherOn } from './hash';
import { isOverLimit, reply, type Reply } from './rpc';
import { Alarm, databaseOf } from './storage';

/** The Org of this server: people, sessions, invitations, boards and rights. There is only one. */
export class Org extends DurableObject<Env> {
  readonly #services: Services;
  readonly #alarm: Alarm;
  #handle!: (request: Request) => Promise<Response>;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    this.#alarm = new Alarm(state.storage);
    this.#services = {
      db: databaseOf(state.storage),
      hasher: hasherOn(env.HASH),
      boards: boardsOn(env),
      wakeAt: this.#alarm.at,
      now: () => Date.now(),
      pace: new Pace(() => Date.now()),
      files: filesIn(env),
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

  override fetch(request: Request): Promise<Response> { return this.#handle(request); }

  override async alarm(): Promise<void> {
    this.#alarm.wentOff();
    await tellBoards(this.#services);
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
  boardSpace(board: string, space: BoardSpace): boolean { return setBoardSpace(this.#services.db, board, space); }
  fileSpace(object: string, space: FileSpace): boolean { return setFileSpace(this.#services.db, this.#services.files, object, space); }
}
