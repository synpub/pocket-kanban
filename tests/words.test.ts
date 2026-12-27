import { afterEach, describe, expect, it, vi } from 'vitest';
import { KanbanError, messageFor } from '../src/errors';
import { t } from '../src/i18n';
import { OrgError } from '../src/org/error';
import { columnOps } from '../src/settings/new-columns';
import { Unreachable, type Trouble } from '../src/sync/remote';
import { authorName, personName } from '../src/ui/names';
import { sample, USER, USER2 } from './helpers';

afterEach(() => { vi.restoreAllMocks(); });

describe('what the person is told', () => {
  it('when the server says no', () => {
    expect(messageFor(new OrgError('wrong-sign-in'))).toBe(t.org.problems['wrong-sign-in']);
    expect(messageFor(new OrgError('too-many-attempts', undefined, 1))).toBe('Too many attempts. Try again in 1 second.');
    expect(messageFor(new OrgError('invalid', 'nickname'))).toBe(t.org.wrongNickname);
    expect(messageFor(new OrgError('invalid', 'firstName'))).toBe(t.org.problems.invalid);
    // From a newer server.
    expect(messageFor(new OrgError('something-new' as OrgError['code']))).toBe(t.org.problems.failed);
  });

  it('when the server does not answer', () => {
    const texts = (['signed-out', 'ended', 'outdated', 'offline', 'server', 'daily-limit'] satisfies Trouble[]).map((trouble) => messageFor(new Unreachable(trouble)));
    expect(new Set(texts).size).toBe(texts.length);
    expect(texts).toContain(t.org.problems.offline);
  });

  it('when something goes wrong here', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(messageFor(new KanbanError('read-only'))).toBe(t.errors['read-only']);
    expect(log).not.toHaveBeenCalled();
    expect(messageFor(new TypeError('x is not a function'))).toBe(t.errors.unknown);
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('the name of a person', () => {
  it('is what the others see, unless it has been erased', () => {
    expect(personName({ name: 'Luca Bianchi' })).toBe('Luca Bianchi');
    expect(personName({ name: '—', erased: true })).toBe('Former member');
  });

  it('tells who did something', () => {
    const state = { ...sample(), people: { [USER2]: { id: USER2, name: 'Luca Bianchi' } } };
    expect(authorName(state, USER, USER)).toBe(t.history.you);
    expect(authorName(state, null, null)).toBe(t.history.you);
    expect(authorName(state, null, USER)).toBe('Automatic');
    expect(authorName(state, USER2, USER)).toBe('Luca Bianchi');
    expect(authorName(state, 'x'.repeat(16), USER)).toBe(t.history.somebody);
  });
});

it('a new board gets its columns in order', () => {
  const ops = columnOps([{ name: 'A', done: false }, { name: 'B', done: true }]);
  expect(ops).toMatchObject([{ t: 'col.add', name: 'A' }, { t: 'col.add', name: 'B', done: true }]);
  const [first, second] = ops as readonly { id: string; pos: string }[];
  expect(first!.pos < second!.pos).toBe(true);
  expect(first!.id).not.toBe(second!.id);
  expect(columnOps([])).toEqual([]);
});
