import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../src/model/ids';
import { SERVER_LIMITS } from '../core/limits';
import { DEFAULT_FILES } from '../core/files/settings';
import { setFileSpace, type SpaceInfo } from '../core/space';
import { newOrg, openBoard, ORIGIN, send, type TestOrg } from './helpers';
import type { Socket } from './world';

const HOUR = 3_600_000;
let org: TestOrg;
let writer: Socket;
const col = newId();
const cardOp = (title: string, desc = ''): object[] => {
  const id = newId();
  return [{ t: 'card.add', id, col, title, pos: `a${newId()}1` }, ...(desc ? [{ t: 'card.set', id, desc }] : [])];
};
const space = (): Promise<SpaceInfo> => org.admin.ok('GET', '/api/space');
const alpha = async () => (await space()).boards.find(({ id }) => id === org.alpha)!;
/** As if there were a lot of files. */
const fill = (bytes: number): boolean => setFileSpace(org.server.db, DEFAULT_FILES, 'others', { files: bytes, here: bytes });

beforeEach(async () => {
  org = await newOrg();
  writer = await openBoard(org, org.writer, org.alpha);
  await send(writer, { t: 'col.add', id: col, name: 'To do', pos: 'a0' });
});

describe('the space used', () => {
  it('is known for each board, for the files and for everything', async () => {
    fill(1_000_000);
    const { server, files, boards } = await space();
    expect(files).toEqual({ used: 1_000_000, limit: SERVER_LIMITS.filesSpace });
    expect(boards.map(({ name }) => name).sort()).toEqual(['Alpha', 'Beta']);
    const { bytes, characters } = await alpha();
    expect(bytes).toEqual({ used: org.server.world.home(org.alpha).db.size(), limit: SERVER_LIMITS.boardSpace });
    expect(characters.used).toBeGreaterThan(100);
    expect(server).toEqual({ used: 1_000_000 + bytes.used + org.server.db.size(), limit: SERVER_LIMITS.serverSpace });
  });

  it('is told again only when it has changed enough', async () => {
    const before = await alpha();
    await send(writer, ...cardOp('Small'));
    expect(await alpha()).toEqual(before);
    await send(writer, ...cardOp('Large', 'x'.repeat(10_000)));
    expect((await alpha()).characters.used).toBeGreaterThan(10_000);
  });

  it('is told later if the Org does not answer', async () => {
    org.server.world.down.org = true;
    const { answer } = await send(writer, ...cardOp('Large', 'x'.repeat(10_000)));
    expect(answer).toMatchObject([{ t: 'news' }]);
    expect((await alpha()).characters.used).toBeLessThan(10_000);
    org.server.world.down.org = false;
    expect(org.server.world.home(org.alpha).wakeAt).toBe(org.server.now + 60_000);
    await org.server.world.wake(org.alpha);
    expect((await alpha()).characters.used).toBeGreaterThan(10_000);
  });

  it('of a deleted board is no longer counted', async () => {
    const before = (await space()).server.used;
    const taken = (await alpha()).bytes.used;
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
    expect((await space()).server.used).toBe(before - taken);
  });
});

describe('when the whole server is full', () => {
  const crowd = async (): Promise<void> => {
    fill(SERVER_LIMITS.serverSpace);
    await send(writer, ...cardOp('The last one', 'x'.repeat(10_000)));
  };

  it('the changes to a board wait, and only what makes space goes on', async () => {
    const [add] = cardOp('Before') as [{ id: string }];
    await send(writer, add);
    await crowd();
    expect((await send(writer, ...cardOp('One more'))).answer).toMatchObject([{ t: 'nothing', why: 'full' }]);
    expect((await send(writer, { t: 'card.archive', id: add.id })).answer).toMatchObject([{ t: 'news' }]);
  });

  it('a board asks again after an hour, also if nobody touches it', async () => {
    await crowd();
    fill(0);
    expect((await send(writer, ...cardOp('Too early'))).answer).toMatchObject([{ why: 'full' }]);
    const home = org.server.world.home(org.alpha);
    expect(home.wakeAt).toBe(org.server.now + HOUR);
    org.server.now += HOUR;
    await org.server.world.wake(org.alpha);
    expect((await send(writer, ...cardOp('Now'))).answer).toMatchObject([{ t: 'news' }]);
  });

  it('no file is accepted', async () => {
    // Less than what the files can take, but the rest is taken by something else.
    org.server.db.all('UPDATE boards SET bytes = ? WHERE id = ?', SERVER_LIMITS.serverSpace, org.beta);
    const response = await org.server.serve(new Request(`${ORIGIN}/api/boards/${org.alpha}/files/${'a'.repeat(64)}`, {
      method: 'PUT', body: 'x', headers: { origin: ORIGIN, cookie: org.writer.cookie!, 'content-length': '1' },
    }));
    expect(await response.json()).toMatchObject({ error: { code: 'files-full' } });
  });
});
