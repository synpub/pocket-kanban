import { DurableObject } from 'cloudflare:workers';
import type { FilesOfBoards } from '../core/board/ports';
import type { Claim } from '../core/backup/board';
import { FileKeeper, type KeptIn, type Moved } from '../core/files/keeper';
import type { FileStore, StoredFile } from '../core/files/ports';
import type { OperatorServices } from '../http/operator';
import { filesIn, orgOf, type Env } from './env';
import { placesIn } from './places';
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
      tellSpace: (space) => orgOf(env).fileSpace(state.id.toString(), space),
      places: placesIn(env),
    });
  }

  override async alarm(): Promise<void> {
    this.#alarm.wentOff();
    await this.#keeper.wake();
  }

  put(sha: string, user: string, length: number, content: ReadableStream<Uint8Array>): Promise<Reply<void>> { return reply(() => this.#keeper.put(sha, user, length, content)); }
  get(sha: string, board: string): Promise<StoredFile | null> { return this.#keeper.get(sha, board); }
  restore(sha: string, board: string, length: number, content: ReadableStream<Uint8Array>): Promise<Reply<void>> { return reply(() => this.#keeper.restore(sha, board, length, content)); }
  claim(shas: readonly string[], board: string): readonly (readonly [string, number])[] { return this.#keeper.claim(shas, board); }
  list(): readonly string[] { return this.#keeper.list(); }
  keptIn(): readonly KeptIn[] { return this.#keeper.keptIn(); }
  move(after: string, count: number): Promise<Reply<Moved>> { return reply(() => this.#keeper.move(after, count)); }
  tryPlace(): Promise<Reply<void>> { return reply(() => this.#keeper.tryPlace()); }
  use(sha: string, board: string, user: string): { readonly size: number } | null { return this.#keeper.use(sha, board, user); }
  release(shas: readonly string[], board: string): void { this.#keeper.release(shas, board); }
}

/** Sixteen objects, so that together they can hold more than one could. */
const keeperOf = (objects: DurableObjectNamespace<Files>, sha: string): DurableObjectStub<Files> => objects.get(objects.idFromName(sha[0]!));

export const storeOn = (objects: DurableObjectNamespace<Files>): FileStore => ({
  put: async (sha, user, length, content) => dataOf(await keeperOf(objects, sha).put(sha, user, length, content) as Reply<void>),
  get: async (sha, board) => await keeperOf(objects, sha).get(sha, board) as StoredFile | null,
});

/** A call for each object, however many the files are: how many calls can be made is limited. */
const grouped = (shas: readonly string[]): readonly (readonly string[])[] => [...Map.groupBy(shas, (sha) => sha[0]!).values()];

export const filesOn = (objects: DurableObjectNamespace<Files>): FilesOfBoards => ({
  use: async (sha, board, user) => await keeperOf(objects, sha).use(sha, board, user),
  release: async (shas, board) => { await Promise.all(grouped(shas).map((some) => keeperOf(objects, some[0]!).release(some, board))); },
});

export const claimOn = (objects: DurableObjectNamespace<Files>): Claim => async (shas, board) => {
  const found = await Promise.all(grouped(shas).map(async (some) => await keeperOf(objects, some[0]!).claim(some, board) as unknown as readonly (readonly [string, number])[]));
  return new Map(found.flat());
};

const DIGITS = [...'0123456789abcdef'];

export const operatorFilesOn = (env: Env, objects = env.FILES): OperatorServices['files'] => ({
  get: storeOn(objects).get,
  list: async () => (await Promise.all(DIGITS.map(async (digit) => await keeperOf(objects, digit).list()))).flat(),
  keptIn: async () => {
    const all = (await Promise.all(DIGITS.map(async (digit) => await keeperOf(objects, digit).keptIn() as readonly KeptIn[]))).flat();
    const places = [...Map.groupBy(all, ({ place }) => place)].map(([place, some]) => ({ place, files: some.reduce((sum, { files }) => sum + files, 0), bytes: some.reduce((sum, { bytes }) => sum + bytes, 0) }));
    return { current: filesIn(env).place, places };
  },
  move: async (digit, after, count) => dataOf(await keeperOf(objects, digit).move(after, count) as Reply<Moved>),
  tryPlace: async () => dataOf(await keeperOf(objects, '0').tryPlace() as Reply<void>),
  restore: async (sha, board, length, content) => dataOf(await keeperOf(objects, sha).restore(sha, board, length, content) as Reply<void>),
});
