import * as v from 'valibot';
import { Server } from '../src/org/answers';
import { OrgSchema, type OrgBackup } from '../server/core/backup/format';
import type { SEQ_HEADER } from '../server/http/operator';
import type { Bytes } from '../server/core/streams';
import { Problem } from './problem';
import { VersionNumber } from './release';

const SEQ: typeof SEQ_HEADER = 'x-pocket-kanban-seq';
const TIMES = 4;
const WAIT = 500;
const MINUTE = 60_000;

const Room = v.object({ used: v.number(), limit: v.number() });
const Status = v.object({ version: VersionNumber, org: v.nullable(v.string()), users: v.number(), boards: v.number(), space: v.object({ server: Room, files: Room }) });
const Storage = v.object({ current: v.string(), places: v.array(v.object({ place: v.string(), files: v.number(), bytes: v.number() })) });
const Moved = v.object({ next: v.nullable(v.string()), moved: v.number(), broken: v.array(v.string()) });
const Restored = v.object({ last: v.number(), done: v.boolean() });
const Token = v.object({ token: v.pipe(v.string(), v.regex(/^[\w-]{16,200}$/)), expiresAt: v.number() });
export type ServerStatus = v.InferOutput<typeof Status>;
export type StorageStatus = v.InferOutput<typeof Storage>;

/** `code`: as the server says it, or `offline`, `daily-limit`, `failed`. */
export class ServerProblem extends Problem {
  constructor(readonly code: string, message: string, advice?: string) { super(message, advice); }
}

/** Not `failed`: to ask again would not help. */
const notUnderstood = (): ServerProblem => new ServerProblem('not-understood', 'The server has given an answer that this version does not understand.', 'Update the CLI, or the server.');

/** The limits of the free plan start again at midnight UTC. */
export const nextDay = (now = Date.now()): Date => new Date((Math.floor(now / (24 * 60 * MINUTE)) + 1) * 24 * 60 * MINUTE);

async function problemOf(response: Response): Promise<ServerProblem> {
  const parsed = v.safeParse(v.object({ error: v.object({ code: v.pipe(v.string(), v.regex(/^[a-z-]{1,40}$/)) }) }), await response.json().catch(() => null));
  if (parsed.success && parsed.output.error.code !== 'failed') {
    const { code } = parsed.output.error;
    if (code === 'signed-out') return new ServerProblem(code, 'The server does not recognize the key of this computer.', 'On Cloudflare, run "pocket-kanban connect" to make a new one: the old one will stop working. In Docker, run "pocket-kanban connect <address>" with the OPERATOR_KEY of its settings.');
    return new ServerProblem(code, `The server has refused: ${code}.`);
  }
  if (response.status === 429) return new ServerProblem('daily-limit', 'The server has reached a daily limit of the free plan.', `It starts again after ${nextDay().toLocaleString('en')}.`);
  return new ServerProblem('failed', `The server has answered with an error (${response.status}).`);
}

type Body = string | Uint8Array<ArrayBuffer>;
interface Options { readonly body?: Body; readonly times?: number }

/** The requests of who manages the server, with their key (F2-217). */
export class ServerClient {
  constructor(readonly address: string, private readonly key: string, private readonly wait = WAIT) {}

  async #once(method: string, path: string, body: Body | undefined): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(`${this.address}/api/${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(5 * MINUTE),
        headers: { ...(path.startsWith('operator/') ? { authorization: `Bearer ${this.key}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/octet-stream' }) },
        ...(body === undefined ? {} : { body }),
      });
    } catch {
      throw new ServerProblem('offline', 'The server does not answer.', `Check your connection, and that ${this.address} opens in a browser.`);
    }
    if (!response.ok) throw await problemOf(response);
    return response;
  }

  /** These requests can be repeated: what fails for a moment is tried again. */
  async #ask(what: string, { body, times = TIMES }: Options = {}): Promise<Response> {
    const [method, path] = what.split(' ') as [string, string];
    for (let n = 1; ; n += 1) {
      try {
        return await this.#once(method, path, body);
      } catch (error) {
        if (n >= times || !(error instanceof ServerProblem) || !['offline', 'failed', 'unavailable'].includes(error.code)) throw error;
        await new Promise((resolve) => { setTimeout(resolve, this.wait * 2 ** n); });
      }
    }
  }

  async #data<S extends v.GenericSchema>(schema: S, what: string, options?: Options): Promise<v.InferOutput<S>> {
    const parsed = v.safeParse(v.object({ data: schema }), await (await this.#ask(what, options)).json().catch(() => null));
    if (!parsed.success) throw notUnderstood();
    return (parsed.output as { data: v.InferOutput<S> }).data;
  }

  /** Null if something answers, but it is not a server of ours. */
  async info(times = 1): Promise<v.InferOutput<typeof Server> | null> {
    try {
      return await this.#data(Server, 'GET server', { times });
    } catch (error) {
      if (error instanceof ServerProblem && error.code !== 'offline' && error.code !== 'daily-limit') return null;
      throw error;
    }
  }
  status(): Promise<ServerStatus> { return this.#data(Status, 'GET operator/status'); }
  newToken(): Promise<v.InferOutput<typeof Token>> { return this.#data(Token, 'POST operator/setup-token'); }

  storage(): Promise<StorageStatus> { return this.#data(Storage, 'GET operator/storage'); }
  async tryStorage(): Promise<void> { await this.#ask('POST operator/storage/try', { times: 2 }); }
  moveFiles(digit: string, after: string): Promise<v.InferOutput<typeof Moved>> { return this.#data(Moved, `POST operator/storage/move?digit=${digit}&after=${after}`); }

  async backUpOrg(): Promise<OrgBackup> {
    const parsed = v.safeParse(OrgSchema, await (await this.#ask('GET operator/backup/org')).json().catch(() => null));
    if (!parsed.success) throw notUnderstood();
    return parsed.output;
  }
  async backUpLog(board: string, after: number): Promise<{ readonly seq: number; readonly rows: string }> {
    const response = await this.#ask(`GET operator/backup/boards/${board}/log?after=${after}`);
    return { seq: Number(response.headers.get(SEQ)), rows: await response.text() };
  }
  async backUpBoard(board: string, since: number): Promise<string> { return (await this.#ask(`GET operator/backup/boards/${board}?since=${since}`)).text(); }
  /** Null if it is no longer there. */
  async backUpFile(board: string, sha: string): Promise<Bytes | null> {
    try {
      return (await this.#ask(`GET operator/backup/boards/${board}/files/${sha}`)).body as Bytes;
    } catch (error) {
      if (error instanceof ServerProblem && error.code === 'not-found') return null;
      throw error;
    }
  }

  restoredFiles(): Promise<readonly string[]> { return this.#data(v.array(v.string()), 'GET operator/restore/files'); }
  restored(board: string, backup: string): Promise<v.InferOutput<typeof Restored>> { return this.#data(Restored, `GET operator/restore/boards/${board}?backup=${backup}`); }
  async restoreFile(board: string, backup: string, sha: string, body: Uint8Array<ArrayBuffer>): Promise<void> { await this.#ask(`PUT operator/restore/boards/${board}/files/${sha}?backup=${backup}`, { body }); }
  /** Not repeated by itself: if the answer is lost, only `restored` can tell. */
  restoreLog(board: string, backup: string, rows: string): Promise<v.InferOutput<typeof Restored>> {
    return this.#data(Restored, `POST operator/restore/boards/${board}/log?backup=${backup}`, { body: rows, times: 1 });
  }
  async restoreBoard(board: string, backup: string, body: string): Promise<void> { await this.#ask(`PUT operator/restore/boards/${board}?backup=${backup}`, { body }); }
  async restoreOrg(backup: string, body: string): Promise<void> { await this.#ask(`PUT operator/restore/org?backup=${backup}`, { body, times: 1 }); }
}
