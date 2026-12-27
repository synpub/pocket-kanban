import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../src/model/ids';
import { enters, forgetEverything, lastPerson, leftBy, othersHere } from '../src/org/person';
import { db } from '../src/storage/db';
import { endShared, queue } from '../src/storage/shared';
import { BOARD, fakeStorage, USER, USER2 } from './helpers';

let [local, session] = [fakeStorage(), fakeStorage()];
const change = (user: string) => queue({ server: '', user, board: BOARD }, { batch: { id: newId(), kind: 'do', ops: [] }, at: 1 });

beforeEach(async () => {
  [local, session] = [fakeStorage(), fakeStorage()];
  const database = await db();
  await Promise.all((['shared', 'outbox', 'lost'] as const).map((store) => database.clear(store)));
});

describe('who uses this browser', () => {
  it('is remembered, unless what is saved makes no sense', () => {
    expect(lastPerson(local)).toBeNull();
    enters(USER, local, session);
    expect(lastPerson(local)).toEqual({ user: USER, signedOut: false });
    for (const wrong of ['{"user":3}', '{', 'null']) {
      local.setItem('pocket-kanban:person', wrong);
      expect(lastPerson(local)).toBeNull();
    }
  });

  it('leaves what was never sent, what was refused and what was being typed', async () => {
    enters(USER, local, session);
    expect(await leftBy('', USER, local)).toBe(0);
    await change(USER);
    await endShared({ server: '', user: USER, board: BOARD }, 'Work');
    await change(USER);
    local.setItem('draft:a:b:c', 'x');
    local.setItem('settings', 'x');
    expect(await leftBy('', USER, local)).toBe(3);
    // What was typed belongs to the last person who was here.
    expect(await leftBy('', USER2, local)).toBe(0);
  });

  it('is forgotten with everything of theirs, and only of theirs', async () => {
    enters(USER, local, session);
    await change(USER);
    await change(USER2);
    local.setItem('draft:a:b:c', 'x');
    local.setItem('lost:a:b', 'x');
    local.setItem('settings', 'x');
    session.setItem('before-language', 'x');
    expect(await othersHere('', USER2, local)).toEqual([USER]);
    await forgetEverything('', USER, local, session);
    expect(await leftBy('', USER, local)).toBe(0);
    expect(session.length).toBe(0);
    expect(local.getItem('settings')).toBe('x');
    expect(lastPerson(local)).toEqual({ user: USER, signedOut: true });
    expect(await othersHere('', null, local)).toEqual([USER2]);
  });

  it('finds nothing of the others in a tab that was left open', () => {
    enters(USER, local, session);
    session.setItem('before-language', 'half a sentence');
    // The same person comes back.
    enters(USER, local, session);
    expect(session.getItem('before-language')).toBe('half a sentence');
    enters(USER2, local, session);
    expect(session.getItem('before-language')).toBeNull();
  });

  it('has something here until signing out, and also with only a text half written', async () => {
    enters(USER, local, session);
    expect(await othersHere('', USER, local)).toEqual([]);
    expect(await othersHere('', USER2, local)).toEqual([USER]);
    local.setItem('draft:a:b:c', 'x');
    expect(await othersHere('', USER2, local)).toEqual([USER]);
    await forgetEverything('', USER2, local, session);
    expect(local.getItem('draft:a:b:c')).toBe('x');
    await forgetEverything('', USER, local, session);
    expect(await othersHere('', USER2, local)).toEqual([]);
  });
});
