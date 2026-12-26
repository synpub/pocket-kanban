import type { Db, SqlValue } from '../core/ports';

export const databaseOf = (storage: DurableObjectStorage): Db => ({
  all: <T>(query: string, ...params: readonly SqlValue[]) => storage.sql.exec(query, ...params).toArray() as T[],
  transaction: (work) => storage.transactionSync(work),
  size: () => storage.sql.databaseSize,
});

/** An object has only one alarm: this one goes off at the first of the times it was asked for. */
export class Alarm {
  readonly #storage: DurableObjectStorage;
  #next: number | null = null;

  constructor(storage: DurableObjectStorage) { this.#storage = storage; }

  /** To be waited for when the object wakes up. */
  async load(): Promise<void> { this.#next = await this.#storage.getAlarm(); }

  readonly at = (time: number): void => {
    if (this.#next !== null && this.#next <= time) return;
    this.#next = time;
    // It is written together with the rest: if it fails, the object starts again from what was saved.
    void this.#storage.setAlarm(time);
  };

  /** From now on, another one can be asked for. */
  wentOff(): void { this.#next = null; }
}
