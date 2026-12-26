import { SERVER_LIMITS } from './limits';
import type { Db } from './ports';

/** In bytes, all the files that are kept. */
export const filesSpace = (db: Db): number => db.all<{ bytes: number | null }>('SELECT sum(bytes) AS bytes FROM file_space')[0]!.bytes ?? 0;

/** What one of the objects with the files has. False if, with all the others, it is too much. */
export const setFileSpace = (db: Db, object: string, bytes: number): boolean => {
  db.all('INSERT OR REPLACE INTO file_space (object, bytes) VALUES (?, ?)', object, bytes);
  return filesSpace(db) <= SERVER_LIMITS.filesSpace;
};
