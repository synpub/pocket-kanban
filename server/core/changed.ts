import type { Db } from './ports';

/** Something has changed about who can use a board, or all of them: they will be told (F2-224). To be used in the same transaction. */
export const changedFor = (db: Db, board: string): void => { db.all('UPDATE boards SET version = version + 1 WHERE id = ?', board); };
export const changedForAll = (db: Db): void => { db.all('UPDATE boards SET version = version + 1'); };
/** The boards where this person is. Admins are on all of them. */
export function changedForPerson(db: Db, { id, role }: { readonly id: string; readonly role: 'admin' | 'user' }): void {
  if (role === 'admin') changedForAll(db);
  else db.all('UPDATE boards SET version = version + 1 WHERE id IN (SELECT board FROM access WHERE user = ?)', id);
}
