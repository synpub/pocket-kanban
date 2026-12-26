import type { Migrations } from '../schema';

/** The database of one board. Rows are counted, both read and written, so there are few and big ones. */
export const BOARD_SCHEMA: Migrations = [[
  'CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID',
  // The state: the cards, shared out among blocks, and the rest of the board in block -1.
  'CREATE TABLE blocks (block INTEGER NOT NULL, n INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (block, n)) STRICT, WITHOUT ROWID',
  // A batch in each row, under the number of its last op. Only those too long for a row take more.
  'CREATE TABLE log (seq INTEGER NOT NULL, n INTEGER NOT NULL, batch TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (seq, n)) STRICT, WITHOUT ROWID',
  // By their ID, to know whether they have already arrived (F2-254).
  'CREATE INDEX log_batch ON log (batch) WHERE n = 0',
  // Which batches are about each card. Those about too many are under '*'.
  'CREATE TABLE card_log (card TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (card, seq)) STRICT, WITHOUT ROWID',
  // The numbers of the batches that each person can undo and redo.
  'CREATE TABLE steps (user TEXT PRIMARY KEY, undo TEXT NOT NULL, redo TEXT NOT NULL) STRICT, WITHOUT ROWID',
  // The contents that the board needs: until when, for those no longer on a card.
  'CREATE TABLE files (sha TEXT PRIMARY KEY, size INTEGER NOT NULL, until INTEGER) STRICT, WITHOUT ROWID',
]];
