import { DatabaseSync } from 'node:sqlite';
import type { Db, SqlValue } from '../core/ports';

export function memoryDb(): Db {
  const db = new DatabaseSync(':memory:');
  const all = <T>(sql: string, ...params: readonly SqlValue[]): readonly T[] => db.prepare(sql).all(...params) as T[];
  const transaction = <T>(work: () => T): T => {
    db.exec('BEGIN');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const size = (): number => all<{ size: number }>('SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()')[0]!.size;
  return { all, transaction, size };
}
