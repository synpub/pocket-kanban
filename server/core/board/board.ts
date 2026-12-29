import { erase, eraseNames, logOps, type LoggedOp } from '../../../src/history/entry';
import { newId } from '../../../src/model/ids';
import type { Op } from '../../../src/model/schema';
import type { BoardState } from '../../../src/model/types';
import { changesHead, makesSpace, purgedSince, receive, type Batch, type Rights } from '../../../src/sync/ledger';
import { CLOSED, MESSAGE, readFromClient, weightOf, type FromServer, type Hello, type HistoryPage, type Nothing, type Send } from '../../../src/sync/protocol';
import { assemble } from '../../../src/sync/pieces';
import { actionOf, newsOf, rowOf, type LogRow, type NewsRow } from '../../../src/sync/rows';
import { forget, forgetNames, type Stacks } from '../../../src/sync/stacks';
import { Incoming } from '../incoming/incoming';
import { LASTS, SERVER_LIMITS } from '../limits';
import { COSTS, Pace } from '../pace';
import { Refused } from '../refused';
import { migrate } from '../schema';
import { newSecret } from '../secrets';
import { Attachments } from './attachments';
import { contentsIn } from './contents';
import { appendRow, findBatches, hasBatch, hideRow, lastSeq, readPage, rewriteLog, rowsAfter } from './log-store';
import { META, readMeta, writeMeta } from './meta';
import { emptyOutbox, noticesOf, putInOutbox } from './notices';
import { peopleOps } from './people';
import type { Admitted, BoardCopy, BoardNews, BoardPerson, BoardServices, BoardSpace, Connection, HistoryQuery, Notice, Viewer } from './ports';
import { BOARD_SCHEMA } from './schema';
import { readStacks, saveStacks } from './stacks-store';
import { readPieces, saveState, sizesOf, totalOf, type Sizes } from './state-store';
import { welcome, wholeBoard } from './welcome';

/** If the Org did not answer. */
const RETRY = 60_000;
/** Of this server: the client opens another connection, at once or after a while. */
const AGAIN = { renew: 1012, slower: 1013, failed: 1011 } as const;

/** The Org is told how much room the board takes when it has changed by this much: about a thousandth of what it can take. */
const WORTH_TELLING: BoardSpace = { bytes: 1024 ** 2, characters: 10_000 };

/** What the Org was told the last time. */
interface ToldSpace extends BoardSpace {
  /** Whether the server has room. */
  readonly room: boolean;
  readonly at: number;
}

interface Memory {
  readonly state: BoardState;
  readonly seq: number;
  readonly generation: string;
  readonly version: number;
  readonly people: ReadonlyMap<string, BoardPerson>;
  readonly sizes: Sizes;
  /** Of who has made changes since the board woke up. */
  readonly stacks: ReadonlyMap<string, Stacks>;
}

/** What is to be written, and then told. */
interface Change {
  readonly state: BoardState;
  readonly rows: readonly LogRow[];
  readonly hidden?: readonly number[];
  readonly stacks?: readonly [user: string, stacks: Stacks];
  readonly erased?: ReadonlySet<string>;
  readonly news?: BoardNews;
  readonly notices?: readonly Notice[];
}

const changesCopy = ({ entries }: LogRow): boolean => entries.some(({ op }) => op && changesHead(op));

/** A shared board: its state, its log, and who has it open. Everything that happens to it goes through here, one thing at a time. */
export class SharedBoard {
  readonly #services: BoardServices;
  readonly #attachments: Attachments;
  /** Until it is all here, if it is a copy of a local board. */
  readonly incoming: Incoming;
  readonly #pace: Pace;
  readonly #tickets = new Map<string, Viewer & { readonly until: number }>();
  /** Sessions that ended a moment ago: a ticket asked for before that may still be on its way. */
  readonly #ended = new Map<string, number>();
  /** The messages of each session are handled in order, also when one has to wait for a file. */
  readonly #queues = new Map<string, Promise<void>>();
  #memory: Memory | null = null;
  /** The Org is being told: one at a time, or something deleted could come back. */
  #telling: Promise<void> | null = null;
  /** It has been deleted: whatever was still on its way must not bring it back. */
  #gone = false;

  constructor(services: BoardServices) {
    this.#services = services;
    this.#attachments = new Attachments(services);
    this.incoming = new Incoming(services, this.#attachments, () => this.#gone);
    this.#pace = new Pace(services.now);
  }

  #meta(key: Parameters<typeof readMeta>[1]): string | null { return readMeta(this.#services.db, key); }
  #setMeta(key: Parameters<typeof writeMeta>[1], value: string): void { writeMeta(this.#services.db, key, value); }

  #load(): Memory | null {
    if (this.#gone) return null;
    if (this.#memory) return this.#memory;
    const board = this.#meta(META.board);
    if (board === null) return null;
    const { db } = this.#services;
    // It may have been made by an older version.
    migrate(db, BOARD_SCHEMA);
    const people = JSON.parse(this.#meta(META.people)!) as readonly BoardPerson[];
    const pieces = readPieces(db);
    this.#memory = {
      state: assemble(board, pieces), sizes: sizesOf(pieces), seq: lastSeq(db), generation: this.#meta(META.generation)!, version: Number(this.#meta(META.version)),
      people: new Map(people.map((person) => [person.id, person])), stacks: new Map(),
    };
    return this.#memory;
  }

  #mustLoad(): Memory {
    const memory = this.#load();
    if (!memory) throw new Refused('not-found');
    return memory;
  }

  #rightsOf(user: string): Rights | null { return this.#load()?.people.get(user)?.rights ?? null; }
  #stacksOf(user: string): Stacks {
    const memory = this.#mustLoad();
    return memory.stacks.get(user) ?? readStacks(this.#services.db, memory.state.id, user);
  }

  /** Writes everything, or nothing, and only then remembers it. */
  #save(change: Change): void {
    const { db, wakeAt } = this.#services;
    const memory = this.#mustLoad();
    let written: Sizes = new Map();
    const { state, rows, hidden = [], erased = new Set<string>(), news, notices = [] } = change;
    const purged = purgedSince(memory.state, state);
    try {
      db.transaction(() => {
        rows.forEach((row) => appendRow(db, row));
        hidden.forEach((seq) => hideRow(db, seq));
        const log = purged.size || erased.size ? this.#clean(purged, erased) : undefined;
        written = saveState(db, memory.state, state);
        if (change.stacks) saveStacks(db, ...change.stacks);
        if (purged.size || rows.some((row) => contentsIn(row).length)) this.#attachments.follow(state, purged.size ? log : undefined);
        if (notices.length || purged.size) putInOutbox(db, { notices, gone: [...purged] });
        if (rows.some(changesCopy)) this.#setMeta(META.uncopied, '1');
        if (news) {
          this.#setMeta(META.version, String(news.version));
          this.#setMeta(META.people, JSON.stringify(news.people));
        }
      });
    } catch (error) {
      // What is in memory may be ahead of what was written.
      this.#memory = null;
      this.#attachments.forget();
      throw error;
    }
    const stacks = new Map(change.stacks ? [...memory.stacks, change.stacks] : memory.stacks);
    this.#memory = {
      ...memory, state, sizes: new Map([...memory.sizes, ...written]), seq: rows.at(-1) ? lastSeq(db) : memory.seq,
      stacks: new Map([...stacks].map(([user, each]) => [user, forgetNames(forget(each, purged), erased)])),
      ...(news ? { version: news.version, people: new Map(news.people.map((person) => [person.id, person])) } : {}),
    };
    // If everything stops before the Org has heard.
    if (notices.length || purged.size) wakeAt(this.#services.now() + RETRY);
    const next = rows.some((row) => contentsIn(row).length) || purged.size ? this.#attachments.next() : null;
    if (next !== null) wakeAt(next);
  }

  /** Nothing is left in the log of what was deleted forever, nor of the names that were erased. Gives back the contents still named there. */
  #clean(purged: ReadonlySet<string>, erased: ReadonlySet<string>): ReadonlySet<string> {
    const { db } = this.#services;
    const { state: { id } } = this.#mustLoad();
    const contents = new Set<string>();
    rewriteLog(db, (row) => {
      const before = actionOf(id, row);
      const after = before.map((entry): LoggedOp => eraseNames(erase(entry, purged), erased));
      const left = after.every((entry, n) => entry === before[n]) ? row : { ...row, entries: rowOf(after).entries };
      contentsIn(left).forEach((sha) => contents.add(sha));
      return left;
    });
    return contents;
  }

  /** Those that can still be used. After a day, the others need a session that is still open. */
  #open(): readonly Connection[] {
    const now = this.#services.now();
    return this.#services.connections().filter((connection) => {
      if (connection.viewer.until > now) return true;
      connection.close(AGAIN.renew);
      return false;
    });
  }

  #tellAll(rows: readonly NewsRow[]): void {
    const messages: string[] = [];
    let group: NewsRow[] = [];
    let size = 0;
    for (const row of rows) {
      const length = JSON.stringify(row).length;
      if (group.length && size + length > MESSAGE) {
        messages.push(JSON.stringify({ t: 'news', rows: group } satisfies FromServer));
        [group, size] = [[], 0];
      }
      group.push(row);
      size += length;
    }
    if (group.length) messages.push(JSON.stringify({ t: 'news', rows: group } satisfies FromServer));
    if (messages.length) for (const connection of this.#open()) messages.forEach((message) => connection.send(message));
  }

  /** What the server does by itself. */
  #logOwn(state: BoardState, seq: number, ops: readonly Op[], author: string | null): { readonly state: BoardState; readonly rows: readonly LogRow[] } {
    const info = { board: state.id, seq, batch: newId(), kind: 'do', prev: null } as const;
    const logged = logOps(state, ops, info, { author, at: this.#services.now(), shared: true });
    return { state: logged.state, rows: logged.entries.length ? [rowOf(logged.entries)] : [] };
  }

  #prepare(board: string): void {
    const { db } = this.#services;
    migrate(db, BOARD_SCHEMA);
    db.transaction(() => {
      this.#setMeta(META.generation, newSecret());
      this.#setMeta(META.version, '0');
      this.#setMeta(META.people, '[]');
      this.#setMeta(META.board, board);
    });
  }

  /** From the Org: who can see the board, and how they are called (F2-224, C-13). */
  tell(board: string, news: BoardNews): void {
    if (this.#gone) return;
    if (!this.#load()) this.#prepare(board);
    const { version, people: before } = this.#mustLoad();
    if (news.version <= version) return;
    // Just restored: there may be something to tell the Org, and files that nobody needs any longer.
    if (version === 0 && this.#meta(META.restored) !== null) this.#services.wakeAt(this.#services.now() + RETRY);
    this.#shutOut(before, news);
    try {
      this.#follow(news, before);
    } catch (error) {
      // It will be told again. Until then, nobody goes on with rights that they may no longer have.
      this.#services.connections().forEach((connection) => connection.close(AGAIN.failed));
      this.#tickets.clear();
      throw error;
    }
  }

  /** The first thing of all, whatever happens then: who can no longer be here is out. */
  #shutOut(before: Memory['people'], { people, ended }: BoardNews): void {
    const now = this.#services.now();
    const rights = new Map(people.map((person) => [person.id, person.rights]));
    for (const [session, until] of this.#ended) if (until <= now) this.#ended.delete(session);
    ended.forEach((session) => this.#ended.set(session, now + LASTS.ticket));
    for (const [ticket, { user, session }] of this.#tickets) if (this.#ended.has(session) || rights.get(user) !== before.get(user)?.rights) this.#tickets.delete(ticket);
    for (const connection of this.#services.connections()) {
      if (this.#ended.has(connection.viewer.session)) connection.close(CLOSED.signedOut);
      else if (!rights.has(connection.viewer.user)) connection.close(CLOSED.noAccess);
    }
  }

  #follow(news: BoardNews, before: Memory['people']): void {
    const { state, seq } = this.#mustLoad();
    const people = this.#logOwn(state, seq, peopleOps(state, news), null);
    // The first thing of all: how it is called.
    const { by, ...copy } = news.start;
    const named = seq === 0 ? this.#logOwn(people.state, people.rows[0]?.entries.length ?? 0, [{ t: 'board.set', ...copy }], by) : null;
    const own = named ? { state: named.state, rows: [...people.rows, ...named.rows] } : people;
    const erased = new Set(news.erased.filter((id) => state.people[id] && !state.people[id].erased));
    this.#save({ ...own, erased, news });
    for (const connection of this.#open()) {
      const rights = this.#rightsOf(connection.viewer.user)!;
      if (rights !== before.get(connection.viewer.user)?.rights) connection.send(JSON.stringify({ t: 'rights', rights } satisfies FromServer));
    }
    this.#tellAll(own.rows.map((row) => newsOf(row)!));
  }

  ticket(viewer: Viewer): string {
    if (!this.#rightsOf(viewer.user)) throw new Refused('not-found');
    if (this.#ended.has(viewer.session)) throw new Refused('signed-out');
    const now = this.#services.now();
    for (const [ticket, { until }] of this.#tickets) if (until <= now) this.#tickets.delete(ticket);
    const mine = [...this.#tickets].filter(([, { user }]) => user === viewer.user);
    mine.slice(0, Math.max(0, mine.length + 1 - SERVER_LIMITS.connections)).forEach(([ticket]) => this.#tickets.delete(ticket));
    const ticket = newSecret();
    this.#tickets.set(ticket, { ...viewer, until: now + LASTS.ticket });
    return ticket;
  }

  /** Who can open a connection with this ticket: once, and for a short time (F2-264). */
  admit(ticket: string): Admitted | null {
    const now = this.#services.now();
    const found = this.#tickets.get(ticket);
    this.#tickets.delete(ticket);
    if (!found || found.until <= now || !this.#rightsOf(found.user)) return null;
    const { user, session } = found;
    if (this.#open().filter(({ viewer }) => viewer.user === user).length >= SERVER_LIMITS.connections) return null;
    return { user, session, until: now + LASTS.connection };
  }

  message(connection: Connection, text: string): Promise<void> {
    const { session } = connection.viewer;
    const done = (this.#queues.get(session) ?? Promise.resolve()).then(() => this.#handle(connection, text));
    this.#queues.set(session, done);
    return done.finally(() => { if (this.#queues.get(session) === done) this.#queues.delete(session); });
  }

  async #handle(connection: Connection, text: string): Promise<void> {
    // Closed by the server, for example because the session has ended: what was still on its way does not count.
    if (!connection.isOpen) return;
    const { user, until } = connection.viewer;
    if (until <= this.#services.now()) return connection.close(AGAIN.renew);
    try {
      const message = text.length <= MESSAGE ? readFromClient(text) : null;
      if (!message) return connection.close(CLOSED.outdated);
      const cost = message.t === 'hello' ? COSTS.hello : message.batches.reduce((sum, batch) => sum + COSTS.batch + weightOf(batch) / 5, 0);
      if (!this.#pace.allows(user, cost)) return connection.close(AGAIN.slower);
      if (message.t === 'hello') this.#welcome(connection, message);
      else await this.#receive(connection, message);
    } catch (error) {
      // Nothing was saved. The client opens another connection, and tries again.
      console.error('[Pocket Kanban]', 'board', error instanceof Error ? error.name : typeof error);
      connection.close(AGAIN.failed);
    }
  }

  #welcome(connection: Connection, { generation, after, pending }: Hello): void {
    const { db } = this.#services;
    const memory = this.#load();
    const rights = this.#rightsOf(connection.viewer.user);
    if (!memory || !rights) return connection.close(memory ? CLOSED.noAccess : CLOSED.deleted);
    const same = generation === memory.generation;
    const rows = same && after <= memory.seq ? rowsAfter(db, after, ...welcome.limits)?.map(newsOf) : null;
    if (rows && !rows.includes(null)) return connection.send(JSON.stringify({ t: 'welcome', generation: memory.generation, rights, rows: rows as readonly NewsRow[] } satisfies FromServer));
    const arrived = findBatches(db, pending);
    const stacks = this.#stacksOf(connection.viewer.user);
    for (const each of wholeBoard({ ...memory, rights, stacks, arrived, pieces: readPieces(db) })) connection.send(each);
  }

  async #receive(connection: Connection, { batches }: Send): Promise<void> {
    const { user } = connection.viewer;
    const now = this.#rightsOf(user);
    const letGo = now && now !== 'read' ? await this.#attachments.claim(batches, this.#mustLoad().state.id, user) : () => {};
    try {
      if (!connection.isOpen) return;
      // From here on nothing waits: the rights are those of now, and nobody else can come in between.
      const rights = this.#rightsOf(user);
      if (!rights) return connection.close(this.#load() ? CLOSED.noAccess : CLOSED.deleted);
      const { rows, answers } = this.#apply(batches, user, rights);
      this.#tellAll(rows);
      answers.forEach((answer) => connection.send(JSON.stringify(answer)));
    } finally {
      letGo();
    }
    await this.#afterwards();
  }

  /** What the Org has to know. */
  async #afterwards(): Promise<void> {
    await this.#giveCopy();
    await this.#tellSpace();
    await this.#tellOrg();
  }

  #apply(batches: readonly Batch[], author: string, rights: Rights): { readonly rows: readonly NewsRow[]; readonly answers: readonly Nothing[] } {
    const { db, now, space: limit } = this.#services;
    const at = now();
    const { state, seq } = this.#mustLoad();
    const stacks = this.#stacksOf(author);
    const { bytes, characters } = this.#space;
    const full = rights !== 'read' && (bytes >= limit.bytes || characters >= limit.characters || this.#told?.room === false);
    /** Something before has to wait, and what follows may need it. */
    let waiting = false;
    let ledger = { state, seq, stacks };
    const [rows, news, hidden, answers]: [LogRow[], NewsRow[], number[], Nothing[]] = [[], [], [], []];
    const done: string[] = [];
    const notices: Notice[] = [];
    for (const batch of batches) {
      if (done.includes(batch.id) || hasBatch(db, batch.id)) {
        answers.push({ t: 'nothing', batch: batch.id });
        continue;
      }
      if (full && !makesSpace(batch)) {
        waiting = true;
        answers.push({ t: 'nothing', batch: batch.id, why: 'full' });
        continue;
      }
      const { entries, joined, refused, why, ledger: next } = receive(ledger, batch, { author, at, rights, hasContent: (sha, size) => this.#attachments.has(sha, at, size) });
      if (waiting && refused.length) {
        answers.push({ t: 'nothing', batch: batch.id, why: 'full' });
        continue;
      }
      ledger = next;
      // What did nothing is not remembered: if it arrives again, the answer must say why again.
      if (!entries.length) {
        answers.push({ t: 'nothing', batch: batch.id, ...(why ? { why } : {}), ...(refused.length ? { refused } : {}) });
        continue;
      }
      done.push(batch.id);
      const target = batch.kind === 'do' ? undefined : batch.target;
      rows.push(rowOf(joined ? [joined.entry] : entries, target, refused));
      const row = rowOf(entries, target, refused);
      news.push(newsOf(row)!);
      if (batch.kind === 'do') notices.push(...this.#noticesOf(ledger.state, { ...row, author }));
      if (joined) hidden.push(joined.hidden.seq);
    }
    if (rows.length || ledger.stacks !== stacks) this.#save({ state: ledger.state, rows, hidden, stacks: [author, ledger.stacks], notices });
    else this.#memory = { ...this.#mustLoad(), stacks: new Map([...this.#mustLoad().stacks, [author, stacks]]) };
    return { rows: news, answers };
  }

  /** Only as many as one person may cause: each of them is a row for each person. */
  #noticesOf(state: BoardState, by: LogRow & { readonly author: string }): readonly Notice[] {
    const notices = noticesOf({ state, people: this.#mustLoad().people.values(), by });
    const cost = notices.reduce((sum, { people }) => sum + people.length, 0);
    return cost && this.#pace.allows(by.author, cost) ? notices : [];
  }

  /** Who has to be told about what happened here (F2-280). */
  #tellOrg(): Promise<void> {
    const { db, tellOrg, wakeAt, now } = this.#services;
    if (!this.#load()) return Promise.resolve();
    const { id } = this.#mustLoad().state;
    // What has been added while it was being told is taken by the one after.
    return (this.#telling = (this.#telling ?? Promise.resolve()).then(async () => {
      if (this.#gone) return;
      try {
        await emptyOutbox(db, (news) => tellOrg(id, news), () => this.#gone);
      } catch {
        if (!this.#gone) wakeAt(now() + RETRY);
      }
    }));
  }

  get #copy(): BoardCopy {
    const { state: { name, description, color }, seq } = this.#mustLoad();
    return { name, description, color, seq };
  }

  /** The name of the board that counts is here: the Org has a copy (F2-222). */
  async #giveCopy(): Promise<void> {
    if (!this.#load() || this.#meta(META.uncopied) === null) return;
    const copy = this.#copy;
    try {
      await this.#services.copy(this.#mustLoad().state.id, copy);
      if (this.#load() && this.#copy.name === copy.name && this.#copy.description === copy.description && this.#copy.color === copy.color) {
        this.#services.db.all('DELETE FROM meta WHERE key = ?', META.uncopied);
      }
    } catch {
      this.#services.wakeAt(this.#services.now() + RETRY);
    }
  }

  get #space(): BoardSpace { return { bytes: this.#services.db.size(), characters: totalOf(this.#mustLoad().sizes) }; }
  get #told(): ToldSpace | null { return JSON.parse(this.#meta(META.space) ?? 'null') as ToldSpace | null; }

  /** For the admins, who see it, and to know whether the whole server is full (F2-275). */
  async #tellSpace(): Promise<void> {
    if (!this.#load()) return;
    const { now, wakeAt, tellSpace } = this.#services;
    const [told, space] = [this.#told, this.#space];
    const asked = told && !told.room ? told.at + LASTS.noRoom : null;
    const changed = !told || Math.abs(space.bytes - told.bytes) >= WORTH_TELLING.bytes || Math.abs(space.characters - told.characters) >= WORTH_TELLING.characters;
    if (!changed && (asked === null || asked > now())) return;
    try {
      const room = await tellSpace(this.#mustLoad().state.id, space);
      if (!this.#load()) return;
      this.#setMeta(META.space, JSON.stringify({ ...space, room, at: now() } satisfies ToldSpace));
      if (!room) wakeAt(now() + LASTS.noRoom);
    } catch {
      wakeAt(now() + RETRY);
    }
  }

  /** An admin who changes the board from outside of it. */
  change(user: string, change: Partial<Omit<BoardCopy, 'seq'>>): BoardCopy {
    const rights = this.#rightsOf(user);
    if (rights !== 'admin') throw new Refused(rights ? 'not-allowed' : 'not-found');
    const { rows, answers } = this.#apply([{ id: newId(), kind: 'do', ops: [{ t: 'board.set', ...change }] }], user, rights);
    this.#tellAll(rows);
    if (answers[0]?.why || answers[0]?.refused) throw new Refused('limit');
    // If the answer does not reach the Org, it will have its copy later.
    if (rows.length) this.#services.wakeAt(this.#services.now() + RETRY);
    return this.#copy;
  }

  /** How it is called, once it has been copied here by this admin (F2-245). */
  copied(owner: string): BoardCopy {
    this.incoming.mustBeDone(owner);
    return this.#copy;
  }

  history({ before, count, card }: HistoryQuery): HistoryPage {
    this.#mustLoad();
    return readPage(this.#services.db, before, count, card);
  }

  /** What had to wait: the files no longer needed, and what the Org has to know. */
  async wake(): Promise<void> {
    const id = this.#load()?.state.id;
    if (!id) return;
    // If it fails, it is tried again a little later.
    await this.#attachments.release(id).catch(() => undefined);
    await this.#afterwards();
    if (!this.#load()) return;
    const next = this.#attachments.next();
    if (next !== null) this.#services.wakeAt(next);
  }

  /**
   * The board has been deleted. If something fails it can be repeated: the files have to be released first. Nothing of
   * what is on the board is read, so that it works whatever is wrong with it. It may not have arrived completely.
   */
  async remove(id: string): Promise<void> {
    this.#gone = true;
    this.#memory = null;
    this.#tickets.clear();
    for (const connection of this.#services.connections()) connection.close(CLOSED.deleted);
    if (this.#meta(META.board) === null && this.#meta(META.restored) === null) return;
    // Also for who wakes up before it is over.
    this.#setMeta(META.people, '[]');
    await this.#attachments.release(id, true);
    await this.#services.wipe();
    this.#attachments.forget();
  }
}
