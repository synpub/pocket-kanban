import type { Db } from '../ports';

/** What a board knows about itself. */
export const META = {
  board: 'board', generation: 'generation', version: 'version', people: 'people', uncopied: 'uncopied', space: 'space',
  /** The backup it comes from, or is being restored from. */
  restored: 'restored',
} as const;
type Key = (typeof META)[keyof typeof META];

export function readMeta(db: Db, key: Key): string | null {
  // Anybody can ask for a board that does not exist: nothing is written for that.
  if (!db.all("SELECT 1 FROM sqlite_master WHERE name = 'meta'").length) return null;
  return db.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)[0]?.value ?? null;
}

export const writeMeta = (db: Db, key: Key, value: string): void => { db.all('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', key, value); };
