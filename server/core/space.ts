import type { BoardSpace } from './board/ports';
import type { FileSpace } from './files/keeper';
import { HERE } from './files/place';
import type { FileSettings } from './files/settings';
import { SERVER_LIMITS } from './limits';
import type { Db } from './ports';

export interface Room {
  readonly used: number;
  readonly limit: number;
}

export interface SpaceOfBoard {
  readonly id: string;
  readonly name: string;
  /** In bytes, with its history and without its files. */
  readonly bytes: Room;
  /** In characters, what is on it now. */
  readonly characters: Room;
}

/** For the admins (F2-275). */
export interface SpaceInfo {
  /** Everything, in bytes. */
  readonly server: Room;
  readonly files: Room;
  readonly boards: readonly SpaceOfBoard[];
}

const sum = (db: Db, column: string, table: string): number => db.all<{ total: number | null }>(`SELECT sum(${column}) AS total FROM ${table}`)[0]!.total ?? 0;

/** In bytes, all the files, wherever they are kept. */
const filesSpace = (db: Db): number => sum(db, 'bytes', 'file_space');
const serverSpace = (db: Db): number => db.size() + sum(db, 'here', 'file_space') + sum(db, 'bytes', 'boards') + sum(db, 'bytes', 'copies');

/** For so much more, in bytes. */
export const hasRoom = (db: Db, bytes = 0): boolean => serverSpace(db) + bytes <= SERVER_LIMITS.serverSpace;

/** Whether another file of this size can be kept. */
export const fitsFile = (db: Db, { place, limit }: Pick<FileSettings, 'place' | 'limit'>, bytes: number): boolean =>
  filesSpace(db) + bytes <= limit && (place !== HERE || serverSpace(db) + bytes <= SERVER_LIMITS.serverSpace);

/** What one of the objects with the files has. False if, with all the others, it is too much. */
export const setFileSpace = (db: Db, settings: Pick<FileSettings, 'place' | 'limit'>, object: string, { files, here }: FileSpace): boolean => {
  db.all('INSERT OR REPLACE INTO file_space (object, bytes, here) VALUES (?, ?, ?)', object, files, here);
  return fitsFile(db, settings, 0);
};

/** What a board takes. False if the whole server has no more room. */
export const setBoardSpace = (db: Db, id: string, { bytes, characters }: BoardSpace): boolean => {
  db.all('UPDATE boards SET bytes = ?, characters = ? WHERE id = ?', bytes, characters, id);
  return hasRoom(db);
};

export const spaceInfo = (db: Db, files: Pick<FileSettings, 'limit'>): SpaceInfo => ({
  server: { used: serverSpace(db), limit: SERVER_LIMITS.serverSpace },
  files: { used: filesSpace(db), limit: files.limit },
  boards: db.all<BoardSpace & { id: string; name: string }>('SELECT id, name, bytes, characters FROM boards ORDER BY bytes DESC, created_at, id').map(({ id, name, bytes, characters }) => ({
    id, name, bytes: { used: bytes, limit: SERVER_LIMITS.boardSpace }, characters: { used: characters, limit: SERVER_LIMITS.boardState },
  })),
});
