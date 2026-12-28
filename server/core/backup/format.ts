import * as v from 'valibot';
import { FIELDS } from '../../../src/model/schema';
import { moment, parseState } from '../../../src/model/state-schema';
import type { BoardState, Card } from '../../../src/model/types';
import { parseLogRow } from '../../../src/sync/protocol';
import { lastOf, type LogRow } from '../../../src/sync/rows';
import { NOTICE_KINDS } from '../../../src/org/notices';
import { IDS } from '../input';
import { SERVER_LIMITS } from '../limits';

/**
 * What a backup is made of: see docs/BACKUP.md. It says nothing about where the server runs (F2-207).
 * To raise when something is saved in a different way: older backups must still be read.
 */
export const BACKUP_FORMAT = 1;

const text = (max: number) => v.pipe(v.string(), v.maxLength(max));
const key = v.pipe(v.string(), v.regex(/^[\w-]{40,200}$/));
const seq = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2 ** 48));

const user = v.pipe(
  v.strictObject({
    id: IDS.user, firstName: text(SERVER_LIMITS.personName), lastName: text(SERVER_LIMITS.personName),
    /** Null for who is no longer here, as the password. */
    nickname: v.nullable(v.pipe(v.string(), v.regex(/^[a-z0-9._-]{3,30}$/))),
    /** Argon2id, in the usual format, which says how it was made. */
    password: v.nullable(v.pipe(v.string(), v.maxLength(500))),
    role: v.picklist(['admin', 'user']), createdAt: moment, removedAt: v.nullable(moment), erased: v.boolean(),
  }),
  v.check(({ nickname, password, removedAt }) => (removedAt === null) === (nickname !== null && password !== null), 'neither here nor gone'),
);
const board = v.strictObject({
  id: FIELDS.board, name: FIELDS.name, description: text(SERVER_LIMITS.description), color: v.nullable(FIELDS.color), createdAt: moment, createdBy: IDS.user,
});

const isUnique = (all: readonly unknown[]): boolean => new Set(all).size === all.length;

export const OrgSchema = v.pipe(
  v.strictObject({
    id: FIELDS.board, publicKey: key, privateKey: key, name: v.pipe(text(SERVER_LIMITS.orgName), v.minLength(1)), description: text(SERVER_LIMITS.description),
    users: v.array(user), boards: v.pipe(v.array(board), v.maxLength(SERVER_LIMITS.boards)),
    access: v.array(v.strictObject({ user: IDS.user, board: FIELDS.board, rights: v.picklist(['edit', 'read']) })),
    /** What each person wants to be told about, only where it is not the usual. */
    wishes: v.optional(v.array(v.strictObject({ user: IDS.user, board: FIELDS.board, kinds: v.pipe(v.array(v.picklist(NOTICE_KINDS)), v.maxLength(NOTICE_KINDS.length)) })), []),
  }),
  v.check(({ users, boards, access, wishes }) => {
    const [people, places] = [new Set(users.map(({ id }) => id)), new Set(boards.map(({ id }) => id))];
    return isUnique(users.map(({ id }) => id)) && isUnique(users.flatMap(({ nickname }) => nickname ?? [])) && isUnique(boards.map(({ id }) => id))
      && isUnique(access.map((one) => `${one.user} ${one.board}`))
      && isUnique(wishes.map((one) => `${one.user} ${one.board}`))
      && boards.every(({ createdBy }) => people.has(createdBy)) && [...access, ...wishes].every((one) => people.has(one.user) && places.has(one.board))
      && users.some(({ role, removedAt }) => role === 'admin' && removedAt === null);
  }, 'does not hold together'),
);
export type OrgBackup = v.InferOutput<typeof OrgSchema>;

const HeadSchema = v.strictObject({
  board: FIELDS.board,
  /** The number of the last change. */
  seq,
  /** What each person can undo and redo: the numbers of the changes. */
  steps: v.record(IDS.user, v.strictObject({ undo: v.array(seq), redo: v.array(seq) })),
  /** The contents that the board needs: until when, for those no longer on a card. */
  files: v.array(v.strictObject({ sha: FIELDS.sha, size: seq, until: v.nullable(moment) })),
  /** Those on a card that could not be read any more when the backup was made: the cards go on naming them. */
  lost: v.optional(v.array(FIELDS.sha)),
});
export type BoardHead = v.InferOutput<typeof HeadSchema>;

/** A board, apart from its log: `rows` are those that were written, or written again, while the log was being read. */
export interface BoardBackup {
  readonly head: BoardHead;
  readonly state: BoardState;
  readonly rows: readonly LogRow[];
}

function parse(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/**
 * The lines of a board: the first is the head. Then the state, in pieces: `rest` is all that is not a card, and `cards`
 * are some of the cards. Then the rows of the log. Null if something is not as it should be.
 */
export class BoardReader {
  #head: BoardHead | null = null;
  #rest: Partial<BoardState> = {};
  readonly #cards: Record<string, Card>[] = [];
  readonly #rows: LogRow[] = [];
  #isGood = true;

  add(line: string): void {
    if (!this.#isGood) return;
    const input = parse(line) as { readonly rest?: object; readonly cards?: object; readonly row?: unknown } | null;
    if (!this.#head) {
      const head = v.safeParse(HeadSchema, input);
      this.#isGood = head.success;
      if (head.success) this.#head = head.output;
    } else if (input?.rest) this.#rest = input.rest;
    else if (input?.cards) this.#cards.push(input.cards as Record<string, Card>);
    else {
      const row = parseLogRow(input?.row);
      this.#isGood = row !== null;
      if (row) this.#rows.push(row);
    }
  }

  end(): BoardBackup | null {
    const state = this.#isGood && this.#head ? parseState({ ...this.#rest, cards: Object.assign({}, ...this.#cards) }) : null;
    return state && this.#head && state.id === this.#head.board ? { head: this.#head, state, rows: this.#rows } : null;
  }
}

/** Batches of the log that follow one another, one for each line. */
export function readRows(content: string): readonly LogRow[] | null {
  const rows = content.split('\n').filter(Boolean).map((line) => parseLogRow(parse(line)));
  return rows.length && rows.every((row, n): row is LogRow => row !== null && (n === 0 || row.first === lastOf(rows[n - 1]!) + 1)) ? rows : null;
}
export const writeRows = (rows: readonly LogRow[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join('');
