import { DurableObject } from 'cloudflare:workers';
import type { FilesOfBoards } from '../core/board/ports';
import { FileKeeper } from '../core/files/keeper';
import type { FileStore, StoredFile } from '../core/files/ports';
import { orgOf, type Env } from './env';
import { dataOf, reply, type Reply } from './rpc';
import { Alarm, databaseOf } from './storage';

/** Some of the files of the Org: those whose SHA-256 begins with the same digit, which is the name of this object. */
export class Files extends DurableObject<Env> {
  readonly #keeper: FileKeeper;
  readonly #alarm: Alarm;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    this.#alarm = new Alarm(state.storage);
    void state.blockConcurrencyWhile(() => this.#alarm.load());
    this.#keeper = new FileKeeper({
      db: databaseOf(state.storage),
      now: () => Date.now(),
      wakeAt: this.#alarm.at,
      tellSpace: (bytes) => orgOf(env).fileSpace(state.id.toString(), bytes),
    });
  }

  override async alarm(): Promise<void> {
    this.#alarm.wentOff();
    await this.#keeper.wake();
  }

  put(sha: string, user: string, length: number, content: ReadableStream<Uint8Array>): Promise<Reply<void>> { return reply(() => this.#keeper.put(sha, user, length, content)); }
  get(sha: string, board: string): Promise<StoredFile | null> { return this.#keeper.get(sha, board); }
  use(sha: string, board: string, user: string): { readonly size: number } | null { return this.#keeper.use(sha, board, user); }
  release(shas: readonly string[], board: string): void { this.#keeper.release(shas, board); }
}

/** Sixteen objects, so that together they can hold more than one could. */
const keeperOf = (objects: DurableObjectNamespace<Files>, sha: string): DurableObjectStub<Files> => objects.get(objects.idFromName(sha[0]!));

export const storeOn = (objects: DurableObjectNamespace<Files>): FileStore => ({
  put: async (sha, user, length, content) => dataOf(await keeperOf(objects, sha).put(sha, user, length, content) as Reply<void>),
  get: async (sha, board) => await keeperOf(objects, sha).get(sha, board) as StoredFile | null,
});

export const filesOn = (objects: DurableObjectNamespace<Files>): FilesOfBoards => ({
  use: async (sha, board, user) => await keeperOf(objects, sha).use(sha, board, user),
  // A call for each object, however many they are: how many calls can be made is limited.
  release: async (shas, board) => {
    await Promise.all([...Map.groupBy(shas, (sha) => sha[0]!).values()].map((some) => keeperOf(objects, some[0]!).release(some, board)));
  },
});
