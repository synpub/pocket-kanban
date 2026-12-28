import { lastOf, type LogRow } from '../../../src/sync/rows';
import { isWorthTelling } from '../../../src/sync/protocol';
import type { Db } from '../ports';
import { cutText } from './long-text';

/**
 * The history that comes from a backup. Rows written are limited each day, and here there may be hundreds of thousands
 * of batches: they are kept many in each row (F2-203). They come before everything in the log, and hardly ever change.
 */
interface Head { readonly last: number; readonly edited: number }
interface Block extends Head { readonly rows: readonly LogRow[] }

/** The last one read: who looks at the history, or undoes, needs the same one many times. */
const read = new WeakMap<Db, Block>();

const words = (all: readonly string[]): string => ` ${[...new Set(all)].join(' ')} `;
const cardsIn = (row: LogRow): readonly string[] => row.entries.flatMap((entry) => (isWorthTelling(entry) ? entry.cards : []));

export const oldLast = (db: Db): number => db.all<{ last: number | null }>('SELECT max(last) AS last FROM old_log')[0]!.last ?? 0;

function readBlock(db: Db, head: Head | undefined): Block | null {
  if (!head) return null;
  const known = read.get(db);
  // What was read before a change, or during one that was then undone, does not count.
  if (known?.last === head.last && known.edited === head.edited) return known;
  const text = db.all<{ text: string }>('SELECT text FROM old_log WHERE last = ? ORDER BY n', head.last).map((piece) => piece.text).join('');
  const block = { ...head, rows: JSON.parse(text) as readonly LogRow[] };
  read.set(db, block);
  return block;
}

const HEAD = 'SELECT last, edited FROM old_log WHERE n = 0';

/** Batches that follow one another. The same ones again take the place of those before. To be used in a transaction. */
export function putOldRows(db: Db, rows: readonly LogRow[], edited = 0): void {
  const last = lastOf(rows.at(-1)!);
  db.all('DELETE FROM old_log WHERE last = ?', last);
  cutText(JSON.stringify(rows)).forEach((text, n) => db.all(
    'INSERT INTO old_log (last, n, first, edited, cards, batches, text) VALUES (?, ?, ?, ?, ?, ?, ?)',
    last, n, rows[0]!.first, edited, n ? '' : words(rows.flatMap(cardsIn)), n ? '' : words(rows.map(({ batch }) => batch)), text,
  ));
}

/** The block that begins after `seq`, or that has it in the middle. */
export const oldRowsAfter = (db: Db, seq: number): readonly LogRow[] =>
  readBlock(db, db.all<Head>(`${HEAD} AND last > ? ORDER BY last LIMIT 1`, seq)[0])?.rows.filter((row) => lastOf(row) > seq) ?? [];

export const oldRowAt = (db: Db, seq: number): LogRow | null =>
  readBlock(db, db.all<Head>(`${HEAD} AND last >= ? ORDER BY last LIMIT 1`, seq)[0])?.rows.find((row) => lastOf(row) === seq) ?? null;

export const oldRowOf = (db: Db, batch: string): LogRow | null =>
  readBlock(db, db.all<Head>(`${HEAD} AND instr(batches, ?) > 0 LIMIT 1`, ` ${batch} `)[0])?.rows.find((row) => row.batch === batch) ?? null;

/** Those changed from `seq` on, with the others of their block: it is not known which ones. */
export const oldRowsEditedFrom = (db: Db, seq: number): readonly LogRow[] =>
  db.all<Head>(`${HEAD} AND edited > 0 AND edited >= ? ORDER BY last`, seq).flatMap((head) => readBlock(db, head)!.rows);

/** The numbers of the batches before `before`, from the last, of the first block that has some. */
export function oldCandidates(db: Db, before: number, card: string | undefined): readonly number[] {
  const about = card === undefined ? '' : 'AND instr(cards, ?) > 0';
  for (let from = before; ;) {
    const head = db.all<Head & { first: number }>(`SELECT last, edited, first FROM old_log WHERE n = 0 AND first < ? ${about} ORDER BY last DESC LIMIT 1`, from, ...(card === undefined ? [] : [` ${card} `]))[0];
    if (!head) return [];
    const seqs = readBlock(db, head)!.rows.filter((row) => lastOf(row) < before && (card === undefined || cardsIn(row).includes(card))).map(lastOf);
    if (seqs.length) return seqs.toReversed();
    from = head.first;
  }
}

/** `edited` is the number of the change that makes it necessary. To be used in a transaction. */
export function changeOldRows(db: Db, change: (row: LogRow) => LogRow, edited: number, only?: number): void {
  const heads = only === undefined ? db.all<Head>(`${HEAD} ORDER BY last`) : db.all<Head>(`${HEAD} AND last >= ? ORDER BY last LIMIT 1`, only);
  for (const head of heads) {
    const { rows } = readBlock(db, head)!;
    const after = rows.map(change);
    if (after.some((row, n) => row !== rows[n])) putOldRows(db, after, edited);
  }
}
