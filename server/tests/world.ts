import { SharedBoard } from '../core/board/board';
import type { Admitted, BoardCopy, Boards, BoardSpace, Connection, FilesOfBoards, NewsForOrg } from '../core/board/ports';
import { FileKeeper, type FileSpace } from '../core/files/keeper';
import { ONLY_HERE, type Places } from '../core/files/place';
import type { FileStore } from '../core/files/ports';
import { SERVER_LIMITS } from '../core/limits';
import type { Db } from '../core/ports';
import { readFromServer, type FromClient, type FromServer } from '../../src/sync/protocol';
import { backUpBoard, backUpLog, restoreBoard, restoreLog, restoreProgress } from '../core/backup/board';
import type { Copies } from '../http/copies';
import type { OperatorServices } from '../http/operator';
import { memoryDb } from './memory-db';

/** A browser that has a board open. */
export class Socket implements Connection {
  readonly received: FromServer[] = [];
  code: number | null = null;
  onMessage: ((text: string) => void) | null = null;
  onClose: ((code: number) => void) | null = null;

  constructor(readonly viewer: Admitted, private readonly board: () => SharedBoard) {}

  get isOpen(): boolean { return this.code === null; }
  send(text: string): void {
    if (!this.isOpen) return;
    const message = readFromServer(text);
    if (!message) throw new Error(`Not in the protocol: ${text.slice(0, 300)}`);
    this.received.push(message);
    this.onMessage?.(text);
  }
  close(code: number): void {
    if (!this.isOpen) return;
    this.code = code;
    this.onClose?.(code);
  }

  /** Waits for the answer. */
  tell(message: FromClient | string): Promise<void> { return this.board().message(this, typeof message === 'string' ? message : JSON.stringify(message)); }
  /** What has arrived since the last time. */
  take(): FromServer[] { return this.received.splice(0); }
}

interface Home { readonly db: Db; board: SharedBoard; readonly sockets: Socket[]; wakeAt: number | null }

/** What is outside of the Org: boards and files, in memory. */
export class World {
  readonly homes = new Map<string, Home>();
  readonly keeper: FileKeeper;
  readonly filesDb = memoryDb();
  /** The boards, or the files, do not answer. */
  down = { boards: false, files: false, org: false };
  /** For the tests about what happens when there is no more. */
  space: BoardSpace = { bytes: SERVER_LIMITS.boardSpace, characters: SERVER_LIMITS.boardState };
  /** What happens while a board waits for the files. */
  pause: (() => Promise<void>) | null = null;
  filesWakeAt: number | null = null;

  constructor(private readonly now: () => number, private readonly org: { copy(board: string, copy: BoardCopy): void; space(object: string, space: FileSpace): boolean; boardSpace(board: string, space: BoardSpace): boolean; hear(board: string, news: readonly NewsForOrg[]): void }, private readonly places: Places = ONLY_HERE) {
    this.keeper = new FileKeeper({
      db: this.filesDb, now, wakeAt: (time) => { this.filesWakeAt = Math.min(this.filesWakeAt ?? time, time); },
      tellSpace: async (space) => { this.answer('org'); return org.space('files', space); },
      places,
    });
  }

  private answer(who: keyof World['down']): void { if (this.down[who]) throw new Error('It does not answer'); }

  readonly files: FilesOfBoards = {
    use: async (sha, board, user) => { this.answer('files'); const found = this.keeper.use(sha, board, user); await this.pause?.(); return found; },
    release: async (shas, board) => { this.answer('files'); this.keeper.release(shas, board); await this.pause?.(); },
  };

  get store(): FileStore { return this.keeper; }

  /** What the operator can do with them. */
  readonly operator: Pick<OperatorServices, 'boards' | 'files'> = {
    boards: {
      log: async (board, after) => backUpLog(this.home(board).db, after),
      rest: async (board, since) => backUpBoard(this.home(board).db, since),
      progress: async (board, backup) => restoreProgress(this.home(board).db, backup),
      restoreLog: async (board, backup, content) => restoreLog(this.home(board).db, backup, content),
      restore: async (board, backup, content) => restoreBoard(this.home(board).db, backup, board, content, async (shas, id) => { this.answer('files'); return new Map(this.keeper.claim(shas, id)); }),
    },
    files: {
      get: (sha, board) => this.keeper.get(sha, board),
      list: async () => this.keeper.list(),
      restore: (sha, board, length, content) => this.keeper.restore(sha, board, length, content),
      keptIn: async () => ({ current: this.places.current, places: this.keeper.keptIn() }),
      move: async (digit, after, count) => (digit === '0' ? this.keeper.move(after, count) : { next: null, moved: 0, broken: [] }),
      tryPlace: () => this.keeper.tryPlace(),
    },
  };

  private start(home: Omit<Home, 'board'>): SharedBoard {
    return new SharedBoard({
      db: home.db, now: this.now, connections: () => home.sockets.filter(({ isOpen }) => isOpen), files: this.files, space: this.space,
      tellSpace: async (board, space) => { this.answer('org'); return this.org.boardSpace(board, space); },
      copy: async (board, copy) => { this.answer('org'); this.org.copy(board, copy); },
      tellOrg: async (board, news) => { this.answer('org'); this.org.hear(board, structuredClone(news)); },
      wakeAt: (time) => { home.wakeAt = Math.min(home.wakeAt ?? time, time); },
      wipe: async () => { for (const { name } of home.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) home.db.all(`DROP TABLE "${name}"`); },
    });
  }

  home(id: string): Home {
    const known = this.homes.get(id);
    if (known) return known;
    const home = { db: memoryDb(), sockets: [], wakeAt: null } as Omit<Home, 'board'> as Home;
    home.board = this.start(home);
    this.homes.set(id, home);
    return home;
  }

  /** As when the server is updated, or has been idle for a while: only the database, and the connections, are left. */
  restart(id: string): void {
    const home = this.home(id);
    home.board = this.start(home);
  }

  /** As the platform does when the time comes. */
  async wake(id: string): Promise<void> {
    const home = this.home(id);
    home.wakeAt = null;
    await home.board.wake();
  }

  readonly boards: Boards = {
    tell: async (board, news) => { this.answer('boards'); this.home(board).board.tell(board, structuredClone(news)); },
    remove: async (board) => { this.answer('boards'); await this.home(board).board.remove(board); },
    ticket: async (board, viewer) => { this.answer('boards'); return this.home(board).board.ticket(viewer); },
    change: async (board, user, change) => { this.answer('boards'); return this.home(board).board.change(user, change); },
    history: async (board, query) => { this.answer('boards'); return this.home(board).board.history(query); },
    progress: async (board, owner) => { this.answer('boards'); return this.home(board).board.incoming.progress(owner); },
    needs: async (board, owner, shas) => { this.answer('boards'); return this.home(board).board.incoming.needs(board, owner, shas); },
    copied: async (board, owner) => { this.answer('boards'); return this.home(board).board.copied(owner); },
  };

  readonly copies: Copies = {
    addLog: async (board, owner, content) => { this.answer('boards'); return this.home(board).board.incoming.addLog(owner, content); },
    finish: async (board, owner, content) => { this.answer('boards'); await this.home(board).board.incoming.finish(board, owner, content); },
  };

  /** Opens a connection with a ticket, or null if it is no good. */
  connect(id: string, ticket: string): Socket | null {
    const home = this.home(id);
    const viewer = home.board.admit(ticket);
    if (!viewer) return null;
    const socket = new Socket(viewer, () => home.board);
    home.sockets.push(socket);
    return socket;
  }
}
