import { lastOf, type LogRow } from '../../../src/sync/rows';
import { isWorthTelling, type HistoryPage } from '../../../src/sync/protocol';
import type { Db } from '../ports';
import { cutText } from './long-text';
import { changeOldRows, oldCandidates, oldLast, oldRowAt, oldRowOf, oldRowsAfter, oldRowsEditedFrom } from './old-log';

/** Beyond these, a batch is not listed under each card: every row written counts. */
const LISTED = 50;
const ALL = '*';
const PAGE = 100;
/** In characters, and in batches. */
const PAGE_SIZE = 2_000_000;
const PAGE_READS = 1_000;

interface Piece { readonly seq: number; readonly text: string }

function join(pieces: readonly Piece[]): readonly LogRow[] {
  const texts = new Map<number, string>();
  for (const { seq, text } of pieces) texts.set(seq, (texts.get(seq) ?? '') + text);
  return [...texts.values()].map((text) => JSON.parse(text) as LogRow);
}

const cardsIn = (row: LogRow): readonly string[] => {
  const cards = [...new Set(row.entries.flatMap((entry) => (isWorthTelling(entry) ? entry.cards : [])))];
  return cards.length > LISTED ? [ALL] : cards;
};

export const lastSeq = (db: Db): number => db.all<{ seq: number | null }>('SELECT max(seq) AS seq FROM log')[0]!.seq ?? oldLast(db);

function writeText(db: Db, row: LogRow, edited = 0): void {
  cutText(JSON.stringify(row)).forEach((text, n) => db.all('INSERT INTO log (seq, n, batch, edited, text) VALUES (?, ?, ?, ?, ?)', lastOf(row), n, row.batch, edited, text));
}

/** These, and those below that write, are to be used in a transaction. */
export function appendRow(db: Db, row: LogRow): void {
  writeText(db, row);
  for (const card of cardsIn(row)) db.all('INSERT INTO card_log (card, seq) VALUES (?, ?)', card, lastOf(row));
}

/** The numbers stay the same. */
function replaceRow(db: Db, before: LogRow, after: LogRow): void {
  const seq = lastOf(after);
  db.all('DELETE FROM log WHERE seq = ?', seq);
  writeText(db, after, lastSeq(db));
  const [old, cards] = [new Set(cardsIn(before)), new Set(cardsIn(after))];
  for (const card of old) if (!cards.has(card)) db.all('DELETE FROM card_log WHERE card = ? AND seq = ?', card, seq);
  // With fewer cards than before, they may now be listed one by one.
  for (const card of cards) if (!old.has(card)) db.all('INSERT INTO card_log (card, seq) VALUES (?, ?)', card, seq);
}

const newRowAt = (db: Db, seq: number): LogRow | null => join(db.all<Piece>('SELECT seq, text FROM log WHERE seq = ? ORDER BY n', seq))[0] ?? null;
export const rowAt = (db: Db, seq: number): LogRow | null => newRowAt(db, seq) ?? oldRowAt(db, seq);

/** The batch before the last of the same text, which no longer counts (F1-68). */
export function hideRow(db: Db, seq: number): void {
  const hide = (row: LogRow): LogRow => ({ ...row, entries: row.entries.map((entry) => ({ ...entry, quiet: true, cards: [] })) });
  const row = newRowAt(db, seq);
  if (row) replaceRow(db, row, hide(row));
  else changeOldRows(db, (old) => (lastOf(old) === seq ? hide(old) : old), lastSeq(db), seq);
}

/** What comes after `seq`, in order, if it is not too much: otherwise null. */
export function rowsAfter(db: Db, seq: number, limit: number, characters: number): readonly LogRow[] | null {
  const pieces = db.all<Piece>('SELECT seq, text FROM log WHERE seq > ? ORDER BY seq, n LIMIT ?', seq, limit + 1);
  if (pieces.length > limit || pieces.reduce((sum, { text }) => sum + text.length, 0) > characters) return null;
  const rows = join(pieces);
  return rows.length && rows[0]!.first !== seq + 1 ? null : rows;
}

function* pages(db: Db, after: number): Generator<readonly LogRow[]> {
  for (let seq = after; ;) {
    const seqs = db.all<{ seq: number }>('SELECT DISTINCT seq FROM log WHERE seq > ? ORDER BY seq LIMIT ?', seq, PAGE);
    if (!seqs.length) return;
    const last = seqs.at(-1)!.seq;
    yield join(db.all<Piece>('SELECT seq, text FROM log WHERE seq > ? AND seq <= ? ORDER BY seq, n', seq, last));
    seq = last;
  }
}

/** The number of a batch that is in the log. */
const seqOf = (db: Db, batch: string): number | null => db.all<{ seq: number }>('SELECT seq FROM log WHERE batch = ? AND n = 0', batch)[0]?.seq ?? null;
/** Not whether it is in what comes from a backup: when a client comes back after that, `findBatches` has already told. */
export const hasBatch = (db: Db, batch: string): boolean => seqOf(db, batch) !== null;

/** Those of these batches that are in the log. */
export const findBatches = (db: Db, batches: readonly string[]): readonly LogRow[] => batches.flatMap((batch) => {
  const seq = seqOf(db, batch);
  return (seq === null ? oldRowOf(db, batch) : newRowAt(db, seq)) ?? [];
});

/** Changes the entries of the whole log. It happens seldom: when something is deleted forever, or a name is erased. */
export function rewriteLog(db: Db, change: (row: LogRow) => LogRow): void {
  changeOldRows(db, change, lastSeq(db));
  for (const rows of pages(db, 0)) {
    for (const row of rows) {
      const after = change(row);
      if (after !== row) replaceRow(db, row, after);
    }
  }
}

/** The numbers of the batches before `before`, from the last, that may have something to tell. */
function candidates(db: Db, before: number, card: string | undefined): readonly number[] {
  const rows = card === undefined
    ? db.all<{ seq: number }>('SELECT DISTINCT seq FROM log WHERE seq < ? ORDER BY seq DESC LIMIT ?', before, PAGE)
    : db.all<{ seq: number }>('SELECT DISTINCT seq FROM card_log WHERE card IN (?, ?) AND seq < ? ORDER BY seq DESC LIMIT ?', card, ALL, before, PAGE);
  return rows.length ? rows.map(({ seq }) => seq) : oldCandidates(db, before, card);
}

/** It stops earlier if there is too much to read, or to send: `next` says from where to go on. */
export function readPage(db: Db, before: number, count: number, card?: string): HistoryPage {
  const found: LogRow[] = [];
  let [size, read] = [0, 0];
  for (let seqs = candidates(db, before, card); seqs.length; seqs = candidates(db, seqs.at(-1)!, card)) {
    for (const seq of seqs) {
      if (size > PAGE_SIZE || read === PAGE_READS) return { rows: found, next: seq + 1 };
      const row = rowAt(db, seq)!;
      read += 1;
      if (!row.entries.some((entry) => isWorthTelling(entry) && (card === undefined || entry.cards.includes(card)))) continue;
      if (found.length === count) return { rows: found, next: seq + 1 };
      found.push(row);
      size += JSON.stringify(row).length;
    }
  }
  return { rows: found, next: null };
}

/** What comes after `seq`, as much as fits in a page: nothing, at the end. */
export function logPage(db: Db, seq: number): readonly LogRow[] {
  const old = oldRowsAfter(db, seq);
  if (old.length) return old;
  const rows: LogRow[] = [];
  let size = 0;
  for (const row of pages(db, seq).next().value ?? []) {
    size += JSON.stringify(row).length;
    if (rows.length && size > PAGE_SIZE / 2) break;
    rows.push(row);
  }
  return rows;
}

/** What was written after `seq`, or written again from then on. */
export function rowsSince(db: Db, seq: number): readonly LogRow[] {
  const seqs = db.all<{ seq: number }>('SELECT seq FROM log WHERE seq > ? UNION SELECT seq FROM log WHERE edited > 0 AND edited >= ? ORDER BY seq', seq, seq);
  return [...oldRowsEditedFrom(db, seq), ...seqs.map((each) => newRowAt(db, each.seq)!)];
}
