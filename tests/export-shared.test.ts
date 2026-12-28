import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newOrg, openBoard, send, type Browser, type TestOrg } from '../server/tests/helpers';
import { exportShared } from '../src/copying/export-shared';
import { outgoing } from '../src/copying/outgoing';
import { toLocal } from '../src/copying/to-local';
import type { Op } from '../src/model/schema';
import type { BoardState } from '../src/model/types';
import { prepareFile, readBlob } from '../src/storage/blobs';
import { commit, loadBoard } from '../src/storage/boards';
import { db } from '../src/storage/db';
import { readWholeBoard } from '../src/storage/whole-board';
import { assemble } from '../src/sync/pieces';
import { importBoard } from '../src/transfer/import';
import { id } from './helpers';
import { Network } from './sync-world';

const [CARD, COL, LUCA, NOTE] = [id('card'), id('todo'), id('luca'), id('note')];
let org: TestOrg;
let remote: Network;

/** Files are no longer here, as on a computer that never had them. */
const forget = async (): Promise<void> => {
  const database = await db();
  await Promise.all((['boards', 'states', 'ops', 'blobs'] as const).map((store) => database.clear(store)));
};
beforeEach(async () => {
  await forget();
  org = await newOrg();
  org.server.now = Date.now();
  remote = new Network(org, org.admin);
});

const confirmed = async (board = org.alpha): Promise<{ state: BoardState; seq: number }> => {
  const messages = (await openBoard(org, org.admin, board)).take();
  const whole = messages.find((message) => message.t === 'whole');
  if (whole?.t !== 'whole') throw new Error('no');
  return { state: assemble(board, messages.flatMap((message) => (message.t === 'part' ? [message] : []))), seq: whole.seq };
};
const act = async (browser: Browser, ...ops: readonly Op[]): Promise<void> => { await send(await openBoard(org, browser, org.alpha), ...ops); };

/** Done by two people, with a file on a card, one that was removed, and a deleted comment. */
async function sampleBoard(): Promise<{ readonly kept: string; readonly removed: string }> {
  const [kept, removed] = [await prepareFile(new Blob(['picture'])), await prepareFile(new Blob(['old']))];
  const file = (name: string, { sha, size }: typeof kept): Op => ({ t: 'file.add', card: CARD, id: id(name), name, mime: 'image/png', size, sha });
  await act(org.admin, { t: 'col.add', id: COL, name: 'To do', pos: 'a0' }, { t: 'card.add', id: CARD, col: COL, pos: 'a0', title: 'First' });
  await act(org.admin, { t: 'person.add', id: LUCA, name: 'Luca' }, { t: 'card.assign', id: CARD, person: LUCA, on: true }, { t: 'card.assign', id: CARD, person: org.writerId, on: true });
  await act(org.writer, { t: 'comment.add', card: CARD, id: NOTE, text: 'By the writer', mentions: [org.adminId] });
  await act(org.writer, { t: 'comment.add', card: CARD, id: id('gone'), text: 'Never mind' });
  await act(org.writer, { t: 'comment.remove', card: CARD, id: id('gone') });
  await remote.upload(kept.sha, kept.blob);
  await remote.upload(removed.sha, removed.blob);
  await act(org.admin, file('kept', kept), file('removed', removed));
  await act(org.admin, { t: 'file.remove', card: CARD, id: id('removed') });
  return { kept: kept.sha, removed: removed.sha };
}
const imported = async (): Promise<string> => {
  const { file } = await exportShared(await confirmed(), remote);
  await forget();
  return (await importBoard(file)).id;
};

describe('exporting a shared board', () => {
  it('makes a local board, whose people are only names', async () => {
    const { kept } = await sampleBoard();
    const { state: shared } = await confirmed();
    const board = await imported();
    const { saved: { state, undo, redo } } = await readWholeBoard(board);
    expect(JSON.stringify(await readWholeBoard(board))).not.toContain('u:');
    // Who only has the board is nobody here.
    expect(Object.values(state.people).map(({ name }) => name).sort()).toEqual([shared.people[org.adminId]!.name, 'Luca', shared.people[org.writerId]!.name].sort());
    const card = state.cards[CARD]!;
    const nameOf = (person: string | null): string => state.people[person!]!.name;
    expect(card.people.map(nameOf)).toEqual(['Luca', shared.people[org.writerId]!.name]);
    expect(nameOf(card.createdBy)).toBe(shared.people[org.adminId]!.name);
    expect([nameOf(card.comments[0]!.author), card.comments[0]!.mentions.map(nameOf)]).toEqual([shared.people[org.writerId]!.name, [shared.people[org.adminId]!.name]]);
    expect(card.comments[0]!.at).toBe(shared.cards[CARD]!.comments[0]!.at);
    expect(card.deletedComments).toHaveLength(1);
    expect(await (await readBlob(kept))!.text()).toBe('picture');
    expect([undo, redo]).toEqual([null, null]);
  });

  it('keeps the history, with who did what', async () => {
    await sampleBoard();
    const board = await imported();
    const { log, saved } = await readWholeBoard(board);
    expect(log.map(({ op }) => op?.t)).toEqual([
      'board.set', 'col.add', 'card.add', 'person.add', 'card.assign', 'card.assign', 'comment.add', 'comment.add', 'comment.remove', 'file.add', 'file.add', 'file.remove',
    ]);
    // Nothing of it was done by "you".
    expect(log.every(({ author }) => author !== null && saved.state.people[author])).toBe(true);
  });

  it('lets nobody edit the comments of others, only delete them', async () => {
    await sampleBoard();
    const board = await imported();
    await expect(commit(board, [{ t: 'comment.set', card: CARD, id: NOTE, text: 'Something else' }])).rejects.toMatchObject({ code: 'invalid-op' });
    await commit(board, [{ t: 'comment.add', card: CARD, id: id('mine'), text: 'Mine' }]);
    await commit(board, [{ t: 'comment.set', card: CARD, id: id('mine'), text: 'Still mine' }]);
    await commit(board, [{ t: 'comment.remove', card: CARD, id: NOTE }]);
    expect((await loadBoard(board)).state.cards[CARD]!.comments.map(({ text }) => text)).toEqual(['Still mine']);
  });

  it('has only what was there at that moment, however long the history is', async () => {
    await sampleBoard();
    const socket = await openBoard(org, org.admin, org.alpha);
    for (let n = 0; n < 120; n += 1) await send(socket, { t: 'comment.add', card: CARD, id: id(`n${n}x`), text: `Number ${n}` });
    const before = await confirmed();
    await send(socket, { t: 'comment.add', card: CARD, id: id('late'), text: 'Too late' });
    const { file } = await exportShared(before, remote);
    await forget();
    const { log, saved: { state } } = await readWholeBoard((await importBoard(file)).id);
    expect(state.cards[CARD]!.comments.at(-1)!.text).toBe('Number 119');
    // With that of the writer, and the one that was deleted.
    expect(log.filter(({ op }) => op?.t === 'comment.add')).toHaveLength(122);
  });

  it('goes on without a file that the server has lost, and says it when it is imported', async () => {
    const { kept } = await sampleBoard();
    await forget();
    remote.download = () => Promise.resolve(null);
    const { file } = await exportShared(await confirmed(), remote);
    expect(await importBoard(file)).toMatchObject({ missing: 1 });
    expect(await readBlob(kept)).toBeNull();
  });

  it('does not make half a file without a connection', async () => {
    await sampleBoard();
    const now = await confirmed();
    remote.goOffline();
    await expect(exportShared(now, remote)).rejects.toMatchObject({ trouble: 'offline' });
  });

  it('says that whoever was erased is a former member', async () => {
    await sampleBoard();
    await org.admin.ok('DELETE', `/api/users/${org.writerId}`, { erase: true });
    await org.server.wake();
    const { state } = await confirmed();
    expect(state.people[org.writerId]).toMatchObject({ erased: true });
    const local = toLocal(state, []);
    expect(Object.values(local.state.people).map(({ name, erased }) => [name, erased])).toContainEqual(['Former member', undefined]);
  });

  it('can go back to a server', async () => {
    await sampleBoard();
    const whole = await readWholeBoard(await imported());
    const { rows } = outgoing(whole, 'b'.repeat(16), org.adminId);
    expect(rows.every(({ author }) => author !== null)).toBe(true);
    expect(rows.map(({ first }) => first)).toEqual([...new Set(rows.map(({ first }) => first))].toSorted((a, b) => a - b));
  });
});
