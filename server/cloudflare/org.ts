import { DurableObject } from 'cloudflare:workers';
import { version } from '../../package.json';
import type { Db, SqlValue } from '../core/ports';
import { createApp } from '../http/app';
import type { Env } from './env';
import { hasherOn } from './hash';

const databaseOf = (storage: DurableObjectStorage): Db => ({
  all: <T>(query: string, ...params: readonly SqlValue[]) => storage.sql.exec(query, ...params).toArray() as T[],
  transaction: (work) => storage.transactionSync(work),
});

/** The Org of this server: people, sessions, invitations, boards and rights. There is only one. */
export class Org extends DurableObject<Env> {
  private handle!: (request: Request) => Promise<Response>;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    // Until it is ready, the requests wait.
    void state.blockConcurrencyWhile(async () => {
      this.handle = await createApp({
        db: databaseOf(state.storage),
        hasher: hasherOn(env.HASH),
        now: () => Date.now(),
        operatorKey: env.OPERATOR_KEY || null,
        version,
        // Cloudflare writes it, whatever the client sends.
        addressOf: (request) => request.headers.get('cf-connecting-ip') ?? '',
      });
    });
  }

  override fetch(request: Request): Promise<Response> { return this.handle(request); }
}
