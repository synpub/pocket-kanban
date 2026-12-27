import { DurableObject } from 'cloudflare:workers';
import { version } from '../../package.json';
import type { BoardCopy, BoardSpace } from '../core/board/ports';
import { copyBoard } from '../core/boards';
import { Pace } from '../core/pace';
import type { Services } from '../core/ports';
import { setBoardSpace, setFileSpace } from '../core/space';
import { tellBoards } from '../core/telling';
import { createApp } from '../http/app';
import { boardsOn } from './board';
import type { Env } from './env';
import { hasherOn } from './hash';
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
      operatorKey: env.OPERATOR_KEY || null,
      version,
    };
    // Until it is ready, the requests wait.
    void state.blockConcurrencyWhile(async () => {
      await this.#alarm.load();
      // Cloudflare writes the address, whatever the client sends.
      this.#handle = await createApp({ ...this.#services, addressOf: (request) => request.headers.get('cf-connecting-ip') ?? '' });
    });
  }

  override fetch(request: Request): Promise<Response> { return this.#handle(request); }

  override async alarm(): Promise<void> {
    this.#alarm.wentOff();
    await tellBoards(this.#services);
  }

  /** From the boards, and from where the files are. */
  copyBoard(board: string, copy: BoardCopy): void { copyBoard(this.#services.db, board, copy); }
  boardSpace(board: string, space: BoardSpace): boolean { return setBoardSpace(this.#services.db, board, space); }
  fileSpace(object: string, bytes: number): boolean { return setFileSpace(this.#services.db, object, bytes); }
}
