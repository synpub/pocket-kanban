import { describe, expect, it } from 'vitest';
import type { Op } from '../src/model/schema';
import { emptyState } from '../src/model/state';
import type { BoardState } from '../src/model/types';
import { apply } from '../src/reducer';
import { BOARD, ctx, id, rejection, run, sample, SHA, USER, USER2 } from './helpers';

const cardOf = (state: BoardState, name = 'card') => state.cards[id(name)]!;

describe('board', () => {
  it('changes only the settings given', () => {
    const state = run(sample(), [{ t: 'board.set', description: 'What it is for' }]);
    expect(state).toMatchObject({ name: 'Work', description: 'What it is for', color: null });
  });
  it('gives back the same state after a refused op', () => {
    const state = sample();
    expect(apply(state, { t: 'nope' }, ctx())).toBe(state);
    expect(rejection(state, { t: 'nope' })).toBe('malformed');
  });
});

describe('columns', () => {
  it('are added and changed one field at a time', () => {
    const state = run(sample(), [{ t: 'col.set', id: id('todo'), name: 'Next' }, { t: 'col.set', id: id('todo'), done: true }]);
    expect(state.cols[id('todo')]).toEqual({ id: id('todo'), name: 'Next', pos: 'a0', done: true, unplanned: false, archived: false });
  });
  it('come back with their cards after being archived', () => {
    const before = sample();
    const archived = run(before, [{ t: 'col.archive', id: id('todo') }]);
    expect(archived.cols[id('todo')]!.archived).toBe(true);
    expect(archived.cards).toEqual(before.cards);
    expect(run(archived, [{ t: 'col.restore', id: id('todo') }])).toEqual(before);
  });
  it('are purged with their cards, only once archived, and for good', () => {
    expect(rejection(sample(), { t: 'col.purge', id: id('todo') })).toBe('not-archived');
    const state = run(sample(), [{ t: 'col.archive', id: id('todo') }, { t: 'col.purge', id: id('todo') }]);
    expect(Object.keys(state.cols)).toEqual([id('done')]);
    expect(state.cards).toEqual({});
    expect(rejection(state, { t: 'col.add', id: id('todo'), name: 'Again', pos: 'a0' })).toBe('duplicate');
    expect(rejection(state, { t: 'card.add', id: id('card'), col: id('done'), pos: 'a0', title: 'Again' })).toBe('duplicate');
    expect(rejection(state, { t: 'card.move', id: id('card'), col: id('done'), pos: 'a0' })).toBe('missing');
  });
  it('stop at 50', () => {
    const add = (n: number): Op => ({ t: 'col.add', id: id(`col${n}x`), name: 'C', pos: 'a0' });
    const full = run(emptyState(BOARD), Array.from({ length: 50 }, (_, n) => add(n)));
    expect(rejection(full, add(50))).toBe('limit');
  });
});

describe('cards', () => {
  it('take author and time from the context', () => {
    const state = run(sample(), [{ t: 'card.add', id: id('new'), col: id('done'), pos: 'a1', title: 'New' }], ctx({ author: USER, at: 42 }));
    expect(cardOf(state, 'new')).toEqual({
      id: id('new'), col: id('done'), pos: 'a1', title: 'New', desc: '', due: null, estimate: null, labels: [], people: [],
      checklists: [], checks: [], comments: [], deletedComments: [], files: [], needs: [], places: {}, color: null, archived: false, createdAt: 42, createdBy: USER,
    });
  });
  it('keep changes made to different fields', () => {
    const state = run(sample(), [
      { t: 'card.set', id: id('card'), title: 'Other' }, { t: 'card.set', id: id('card'), due: null },
      { t: 'card.move', id: id('card'), col: id('done'), pos: 'a5' },
    ]);
    expect(cardOf(state)).toMatchObject({ title: 'Other', desc: 'Steps', due: null, col: id('done'), pos: 'a5' });
  });
  it('are archived, restored and purged', () => {
    expect(rejection(sample(), { t: 'card.purge', id: id('card') })).toBe('not-archived');
    const archived = run(sample(), [{ t: 'card.archive', id: id('card') }]);
    expect(run(archived, [{ t: 'card.restore', id: id('card') }])).toEqual(sample());
    expect(run(archived, [{ t: 'card.purge', id: id('card') }]).cards).toEqual({});
  });
  it('take labels and people that exist, once each', () => {
    const again = run(sample(), [{ t: 'card.label', id: id('card'), label: id('bug'), on: true }]);
    expect(cardOf(again).labels).toEqual([id('bug')]);
    const off = run(sample(), [
      { t: 'card.label', id: id('card'), label: id('bug'), on: false }, { t: 'card.assign', id: id('card'), person: id('anna'), on: false },
    ]);
    expect(cardOf(off)).toMatchObject({ labels: [], people: [] });
    expect(rejection(sample(), { t: 'card.label', id: id('card'), label: id('nope'), on: true })).toBe('missing');
    expect(rejection(sample(), { t: 'card.assign', id: id('card'), person: id('nope'), on: true })).toBe('missing');
  });
  it.each<Op>([
    { t: 'card.add', id: id('x'), col: id('nope'), pos: 'a0', title: 'X' },
    { t: 'card.move', id: id('card'), col: id('nope'), pos: 'a0' },
    { t: 'card.set', id: id('nope'), title: 'X' },
    { t: 'card.archive', id: id('nope') },
    { t: 'check.add', card: id('nope'), list: id('list'), id: id('x'), text: 'X', pos: 'a0' },
    { t: 'check.add', card: id('card'), list: id('nope'), id: id('x'), text: 'X', pos: 'a0' },
    { t: 'check.set', card: id('card'), id: id('step'), list: id('nope') },
    { t: 'list.set', card: id('card'), id: id('nope'), name: 'X' },
    { t: 'list.remove', card: id('card'), id: id('nope') },
    { t: 'check.set', card: id('card'), id: id('nope'), done: true },
    { t: 'comment.remove', card: id('card'), id: id('nope') },
    { t: 'file.remove', card: id('card'), id: id('nope') },
    { t: 'label.remove', id: id('nope') },
    { t: 'person.set', id: id('nope'), name: 'X' },
    { t: 'col.set', id: id('nope'), name: 'X' },
  ])('refuse $t on something that does not exist', (op) => expect(rejection(sample(), op)).toBe('missing'));
  it.each<Op>([
    { t: 'col.add', id: id('todo'), name: 'X', pos: 'a0' },
    { t: 'card.add', id: id('card'), col: id('todo'), pos: 'a0', title: 'X' },
    { t: 'label.add', id: id('bug'), name: 'X', color: 'blue' },
    { t: 'person.add', id: id('anna'), name: 'X' },
    { t: 'list.add', card: id('card'), id: id('list'), name: 'X', pos: 'a0' },
    { t: 'check.add', card: id('card'), list: id('list'), id: id('step'), text: 'X', pos: 'a0' },
    { t: 'comment.add', card: id('card'), id: id('note'), text: 'X' },
    { t: 'file.add', card: id('card'), id: id('shot'), name: 'X', mime: 'text/plain', size: 1, sha: SHA },
  ])('refuse $t with an ID already in use', (op) => expect(rejection(sample(), op)).toBe('duplicate'));
});

describe('checklist, comments and files', () => {
  const add = (n: number | string, list = 'list'): Op => ({ t: 'check.add', card: id('card'), list: id(list), id: id(`s${n}x`), text: 'S', pos: 'a0' });
  const second: Op = { t: 'list.add', card: id('card'), id: id('list2'), name: 'Later', pos: 'a1' };
  it('changes and removes checklist items', () => {
    const done = run(sample(), [{ t: 'check.set', card: id('card'), id: id('step'), done: true }]);
    expect(cardOf(done).checks).toEqual([{ id: id('step'), list: id('list'), text: 'Write a test', done: true, pos: 'a0' }]);
    expect(cardOf(run(done, [{ t: 'check.remove', card: id('card'), id: id('step') }])).checks).toEqual([]);
  });
  it('keeps the checklists of a card apart', () => {
    const two = run(sample(), [second, add(1, 'list2'), { t: 'list.set', card: id('card'), id: id('list2'), name: 'Much later' }]);
    expect(cardOf(two).checklists.map((list) => list.name)).toEqual(['Plan', 'Much later']);
    const moved = run(two, [{ t: 'check.set', card: id('card'), id: id('step'), list: id('list2') }]);
    expect(cardOf(moved).checks.every((check) => check.list === id('list2'))).toBe(true);
    expect(cardOf(run(two, [{ t: 'list.remove', card: id('card'), id: id('list') }])).checks.map((check) => check.id)).toEqual([id('s1x')]);
  });
  it('limits the items of each checklist, and the checklists', () => {
    const full = run(sample(), [second, ...Array.from({ length: 99 }, (_, n) => add(n))]);
    expect(rejection(full, add('last'))).toBe('limit');
    const other = run(full, [add('other', 'list2')]);
    expect(rejection(other, { t: 'check.set', card: id('card'), id: id('sotherx'), list: id('list') })).toBe('limit');
    run(other, [{ t: 'check.set', card: id('card'), id: id('s1x'), list: id('list'), text: 'Same place' }]);
    const lists = run(sample(), Array.from({ length: 19 }, (_, n): Op => ({ ...second, id: id(`l${n}x`) }) as Op));
    expect(rejection(lists, second)).toBe('limit');
  });
  it('lets only the author edit a comment, and anyone remove it', () => {
    const anna = ctx({ author: USER, at: 5 });
    const state = run(sample(), [{ t: 'comment.add', card: id('card'), id: id('hers'), text: 'Hi' }], anna);
    const edit = { t: 'comment.set', card: id('card'), id: id('hers'), text: 'Hello' } as const;
    expect(rejection(state, edit, ctx({ author: USER2 }))).toBe('not-author');
    expect(rejection(state, edit)).toBe('not-author');
    expect(cardOf(run(state, [edit], ctx({ author: USER, at: 9 }))).comments[1])
      .toEqual({ id: id('hers'), text: 'Hello', mentions: [], author: USER, at: 5, editedAt: 9 });
    expect(cardOf(run(state, [{ t: 'comment.remove', card: id('card'), id: id('hers') }], ctx({ author: USER2 }))).comments).toHaveLength(1);
  });
  it('refuses mentions of unknown people', () => {
    expect(rejection(sample(), { t: 'comment.add', card: id('card'), id: id('x'), text: 'X', mentions: [id('nope')] })).toBe('missing');
  });
  it('adds and removes files', () => {
    const state = run(sample(), [{ t: 'file.add', card: id('card'), id: id('doc'), name: 'a.txt', mime: 'text/plain', size: 1, sha: SHA }]);
    expect(cardOf(state).files).toHaveLength(2);
    expect(cardOf(run(state, [{ t: 'file.remove', card: id('card'), id: id('doc') }])).files).toHaveLength(1);
  });
});

/** Only the server adds them. */
const SERVER = ctx({ shared: true });
const withUsers = (): BoardState => run(sample(), [{ t: 'person.add', id: USER, name: 'Anna R.' }, { t: 'person.add', id: USER2, name: 'Luca B.' }], SERVER);

describe('labels and people', () => {
  it('disappear from the cards when removed', () => {
    const state = run(sample(), [{ t: 'label.remove', id: id('bug') }, { t: 'person.remove', id: id('anna') }, { t: 'person.remove', id: id('luca') }]);
    expect(cardOf(state)).toMatchObject({ labels: [], people: [] });
    expect(cardOf(state).comments[0]!.mentions).toEqual([]);
  });
  it('are renamed', () => {
    const state = run(sample(), [{ t: 'label.set', id: id('bug'), color: 'blue' }, { t: 'person.set', id: id('anna'), name: 'Anna B.' }]);
    expect(state.labels[id('bug')]).toEqual({ id: id('bug'), name: 'Bug', color: 'blue' });
    expect(state.people[id('anna')]!.name).toBe('Anna B.');
  });
  it('merges a person into another, for earlier and later ops', () => {
    const state = run(withUsers(), [
      { t: 'person.merge', from: id('anna'), to: USER },
      { t: 'card.assign', id: id('card'), person: id('anna'), on: true },
      { t: 'person.merge', from: id('luca'), to: id('anna') },
    ]);
    expect(Object.keys(state.people)).toEqual([USER, USER2]);
    expect(cardOf(state).people).toEqual([USER]);
    expect(cardOf(state).comments[0]!.mentions).toEqual([USER]);
    expect(rejection(state, { t: 'person.add', id: id('luca'), name: 'Back' })).toBe('duplicate');
  });
  it('follows a chain of merges', () => {
    const state = run(withUsers(), [
      { t: 'person.merge', from: id('anna'), to: id('luca') },
      { t: 'person.merge', from: id('luca'), to: USER }, { t: 'card.assign', id: id('card'), person: id('anna'), on: false },
    ]);
    expect(cardOf(state).people).toEqual([]);
  });
  it('does not touch the member when the merged person is renamed or removed by someone who has not seen the merge', () => {
    const state = run(withUsers(), [{ t: 'person.merge', from: id('anna'), to: USER }]);
    expect(rejection(state, { t: 'person.remove', id: id('anna') })).toBe('missing');
    expect(rejection(state, { t: 'person.set', id: id('anna'), name: 'X' })).toBe('missing');
  });
  it('never merges a person into themselves, nor a member into someone else', () => {
    const state = withUsers();
    expect(rejection(state, { t: 'person.merge', from: id('anna'), to: id('anna') })).toBe('not-allowed');
    // Otherwise a member could take over the comments of another.
    expect(rejection(state, { t: 'person.merge', from: USER2, to: USER })).toBe('not-allowed');
  });
});

describe('deleted comments', () => {
  const removed = () => run(sample(), [{ t: 'comment.remove', card: id('card'), id: id('note') }]);
  const comments = (state: BoardState) => state.cards[id('card')]!.comments;
  it('come back with their author and time, in their place', () => {
    const first = comments(sample())[0]!;
    const state = run(removed(), [{ t: 'comment.add', card: id('card'), id: id('later'), text: 'Later' }], ctx({ at: 2000 }));
    const back = run(state, [{ t: 'comment.restore', card: id('card'), id: id('note') }], ctx({ author: USER2, at: 9000 }));
    expect(comments(back).map((comment) => comment.id)).toEqual([id('note'), id('later')]);
    expect(comments(back)[0]).toEqual(first);
    expect(back.cards[id('card')]!.deletedComments).toEqual([]);
  });
  it('cannot come back twice, nor give their ID to another', () => {
    expect(rejection(sample(), { t: 'comment.restore', card: id('card'), id: id('note') })).toBe('duplicate');
    expect(rejection(sample(), { t: 'comment.restore', card: id('card'), id: id('gone') })).toBe('missing');
    expect(rejection(removed(), { t: 'comment.add', card: id('card'), id: id('note'), text: 'x' })).toBe('duplicate');
  });
  it('are kept up to a limit', () => {
    const state = Array.from({ length: 501 }, (_, n) => id(`c${n}x`)).reduce((now, note) => run(now, [
      { t: 'comment.add', card: id('card'), id: note, text: 'x' }, { t: 'comment.remove', card: id('card'), id: note }]), sample());
    const { deletedComments } = state.cards[id('card')]!;
    expect(deletedComments).toHaveLength(500);
    expect(deletedComments[0]!.id).toBe(id('c1x'));
  });
});

describe('a shared board', () => {
  it('lets only the server touch those who have an account', () => {
    for (const context of [ctx(), ctx({ author: USER, shared: true })]) {
      expect(rejection(sample(), { t: 'person.add', id: USER, name: 'Me' }, context)).toBe('not-allowed');
      for (const op of [{ t: 'person.set', id: USER, name: 'Me' }, { t: 'person.remove', id: USER }, { t: 'person.erase', id: USER }]) {
        expect(rejection(withUsers(), op, context)).toBe('not-allowed');
      }
    }
    expect(rejection(withUsers(), { t: 'person.remove', id: USER }, SERVER)).toBe('not-allowed');
    expect(rejection(withUsers(), { t: 'person.erase', id: id('anna') }, SERVER)).toBe('not-allowed');
    expect(run(withUsers(), [{ t: 'person.set', id: USER, name: 'Anna B.' }], SERVER).people[USER]).toEqual({ id: USER, name: 'Anna B.' });
  });
  it('knows the nickname of who has an account, and of nobody else', () => {
    const named = run(withUsers(), [{ t: 'person.set', id: USER, name: 'Anna B.', nickname: 'anna' }], SERVER);
    expect(named.people[USER]).toEqual({ id: USER, name: 'Anna B.', nickname: 'anna' });
    expect(run(named, [{ t: 'person.set', id: USER, name: 'Anna B.' }], SERVER).people[USER]).toEqual({ id: USER, name: 'Anna B.' });
    expect(run(named, [{ t: 'person.erase', id: USER }], SERVER).people[USER]).toEqual({ id: USER, name: '—', erased: true });
    expect(run(named, [{ t: 'person.set', id: id('luca'), name: 'Luca', nickname: 'anna' }, { t: 'person.add', id: id('eva'), name: 'Eva', nickname: 'anna' }]).people)
      .toMatchObject({ [id('luca')]: { id: id('luca'), name: 'Luca' }, [id('eva')]: { id: id('eva'), name: 'Eva' } });
  });
  it('does not keep on the card who was mentioned in its description', () => {
    const state = run(withUsers(), [{ t: 'card.set', id: id('card'), desc: 'Ask @anna', mentions: [USER] }]);
    expect(state.cards[id('card')]).toMatchObject({ desc: 'Ask @anna' });
    expect(state.cards[id('card')]).not.toHaveProperty('mentions');
  });
  it('keeps what somebody did when their name is erased', () => {
    const state = run(withUsers(), [{ t: 'card.assign', id: id('card'), person: USER, on: true }]);
    const erased = run(state, [{ t: 'person.erase', id: USER }], SERVER);
    expect(erased.people[USER]).toEqual({ id: USER, name: '—', erased: true });
    expect(cardOf(erased).people).toContain(USER);
    expect(rejection(sample(), { t: 'person.erase', id: USER }, SERVER)).toBe('missing');
  });
  it('counts only the people typed in by hand', () => {
    const people = Array.from({ length: 198 }, (_, n): Op => ({ t: 'person.add', id: id(`p${n}x`), name: 'X' }));
    const full = run(withUsers(), people);
    expect(rejection(full, { t: 'person.add', id: id('last'), name: 'X' })).toBe('limit');
    run(full, [{ t: 'person.add', id: 'u:user00000003', name: 'X' }], SERVER);
  });
  it('refuses what would make a card too big for the server, but lets it become smaller', () => {
    const add = (n: number): Op => ({ t: 'comment.add', card: id('card'), id: id(`c${n}x`), text: 'x'.repeat(4000) });
    const shared = ctx({ author: USER, shared: true });
    const state = run(sample(), Array.from({ length: 487 }, (_, n) => add(n)), shared);
    const full = run(state, [{ t: 'card.set', id: id('card'), desc: 'x'.repeat(2000) }], shared);
    expect(rejection(full, add(900), shared)).toBe('limit');
    expect(rejection(full, add(900))).toBeNull();
    const over = run(full, [add(900)]);
    run(over, [{ t: 'card.set', id: id('card'), desc: '' }], shared);
  });
});
