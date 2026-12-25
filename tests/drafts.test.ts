import { describe, expect, it, vi } from 'vitest';
import { adoptDrafts, drafted, Drafts, draftTabs, FIELD, pendingOps, takeLost } from '../src/board/drafts';
import { adoptRescued, forget, rescue, rescuedTabs } from '../src/board/rescued';
import { ClosedTabs, holdTab } from '../src/board/tabs';
import { parseOp } from '../src/model/schema';
import { BOARD, fakeStorage, id, run, sample } from './helpers';

const setup = () => {
  const store = fakeStorage();
  return { store, drafts: new Drafts(BOARD, id('card'), store, 'mine') };
};

describe('drafts', () => {
  it('keeps a text for each field, until it is taken away', () => {
    const { store, drafts } = setup();
    drafts.set('title', { text: 'a', base: '' });
    drafts.set('comment', { text: 'b', base: '' });
    expect(drafts.get('title')).toEqual({ text: 'a', base: '' });
    expect(new Drafts(BOARD, id('other'), store, 'mine').get('title')).toBeNull();
    expect(drafts.all().map(([field]) => field)).toEqual(['title', 'comment']);
    drafts.set('title', null);
    expect(drafts.get('title')).toBeNull();
    drafts.set('comment', null);
    expect(store.length).toBe(0);
  });
  it('are separate for each tab', () => {
    const { store, drafts } = setup();
    const other = new Drafts(BOARD, id('card'), store, 'other');
    drafts.set('comment', { text: 'a', base: '' });
    expect(other.get('comment')).toBeNull();
    other.set('comment', { text: 'b', base: '' });
    expect(takeLost(other, undefined)).toEqual(['b']);
    expect(drafts.get('comment')?.text).toBe('a');
    expect(drafted(store, 'mine').map(({ board, card }) => [board, card])).toEqual([[BOARD, id('card')]]);
    expect(drafted(store, 'other')).toEqual([]);
    expect(draftTabs(store, 'other')).toEqual(['mine']);
    expect(draftTabs(store, 'mine')).toEqual([]);
  });
  it('go to another tab when theirs is closed', () => {
    const { store, drafts } = setup();
    const other = new Drafts(BOARD, id('card'), store, 'other');
    drafts.set('comment', { text: 'mine', base: '' });
    other.set('comment', { text: 'theirs', base: '' });
    other.set('title', { text: 'Title', base: 'x' });
    new Drafts(BOARD, id('busy'), store, 'other').set('title', { text: 'later', base: '' });
    expect(adoptDrafts('other', id('busy'), store, 'mine')).toEqual(['theirs']);
    expect(drafts.all().map(([field, { text }]) => [field, text])).toEqual([['comment', 'mine'], ['title', 'Title']]);
    expect(draftTabs(store, 'mine')).toEqual(['other']);
    expect(adoptDrafts('other', null, store, 'mine')).toEqual([]);
    expect(draftTabs(store, 'mine')).toEqual([]);
  });
  it('survives a full or broken storage', () => {
    const { store, drafts } = setup();
    store.setItem = vi.fn(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(() => drafts.set('title', { text: 'a', base: '' })).not.toThrow();
    expect(rescue('Why', ['a'], store, 'mine').words).toEqual(['a']);
    for (const broken of ['{', '[]', '3', '{"title":{"text":1}}', 'null']) {
      const other = fakeStorage();
      other.setItem(`draft:${BOARD}:${id('card')}:mine`, broken);
      other.setItem(`lost:old:${id('x')}`, broken);
      expect(new Drafts(BOARD, id('card'), other, 'mine').get('title')).toBeNull();
      expect(adoptRescued('old', other, 'mine')).toEqual([]);
    }
  });
});

describe('rescued texts', () => {
  it('stay until they are closed, also in the next tab', () => {
    const { store } = setup();
    rescue('Why', ['a', 'b'], store, 'old');
    expect(rescuedTabs(store, 'mine')).toEqual(['old']);
    const [rescued] = adoptRescued('old', store, 'mine');
    expect(rescued).toMatchObject({ why: 'Why', words: ['a', 'b'] });
    expect(rescuedTabs(store, 'mine')).toEqual([]);
    expect(store.length).toBe(1);
    forget(rescued!.id, store, 'mine');
    expect(store.length).toBe(0);
  });
});

describe('closed tabs', () => {
  it('are told from those still open, and noticed when they close', async () => {
    await holdTab('open');
    let close = (): void => undefined;
    void navigator.locks.request('pocket-kanban:tab:closing', () => new Promise<void>((resolve) => { close = resolve; }));
    const onClosed = vi.fn();
    let left = ['open', 'closing', 'closed'];
    onClosed.mockImplementation((tab: string) => { left = left.filter((other) => other !== tab); });
    const tabs = new ClosedTabs(() => left, onClosed, 20);
    await tabs.look();
    expect(onClosed.mock.calls).toEqual([['closed']]);
    close();
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(onClosed).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(onClosed).toHaveBeenLastCalledWith('closing'));
    expect(onClosed).toHaveBeenCalledTimes(2);
  });
  it('wait for the others when all are loaded again', async () => {
    const onClosed = vi.fn();
    let left = ['slower'];
    const tabs = new ClosedTabs(() => left, onClosed, 20);
    tabs.pause();
    await tabs.look();
    expect(onClosed).not.toHaveBeenCalled();
    left = ['gone'];
    await vi.waitFor(() => expect(onClosed.mock.calls).toEqual([['gone']]));
  });
});

describe('pendingOps', () => {
  const pending = (field: string, text: string, base: string) => {
    const { store, drafts } = setup();
    drafts.set(field, { text, base });
    return pendingOps(sample(), store, 'mine').map(({ op }) => op);
  };
  it('saves what the page had no time to save', () => {
    expect(pending('title', ' New  title', 'Fix login')).toEqual([{ t: 'card.set', id: id('card'), title: 'New title' }]);
    expect(pending('desc', 'Steps\n1', 'Steps')).toEqual([{ t: 'card.set', id: id('card'), desc: 'Steps\n1' }]);
    expect(pending(FIELD.checklist(id('list')), 'New', 'Plan')).toEqual([{ t: 'list.set', card: id('card'), id: id('list'), name: 'New' }]);
    expect(pending(FIELD.check(id('step')), 'New', 'Write a test')).toEqual([{ t: 'check.set', card: id('card'), id: id('step'), text: 'New' }]);
    expect(parseOp(pending('title', 'New', 'Fix login')[0])).not.toBeNull();
  });
  it('keeps what is typed while it is being saved', () => {
    const { store, drafts } = setup();
    drafts.set('desc', { text: 'Steps\n1', base: 'Steps' });
    const [first] = pendingOps(sample(), store, 'mine');
    drafts.set('desc', { text: 'Steps\n12', base: 'Steps' });
    first!.done();
    expect(drafts.get('desc')).toEqual({ text: 'Steps\n12', base: 'Steps\n1' });
    drafts.set('desc', { text: 'Steps\n1', base: 'Steps' });
    first!.done();
    expect(drafts.get('desc')).toBeNull();
  });
  it('leaves alone what changed since, blank titles and everything the user has not confirmed', () => {
    expect(pending('title', 'New', 'Older title')).toEqual([]);
    expect(pending('title', '  ', 'Fix login')).toEqual([]);
    expect(pending('title', 'Fix login', 'Fix login')).toEqual([]);
    expect(pending('comment', 'New', '')).toEqual([]);
    expect(pending(FIELD.editedComment(id('note')), 'New', 'See this, Luca')).toEqual([]);
    expect(pending(FIELD.newCheck(id('list')), 'New', '')).toEqual([]);
    expect(pending(FIELD.check(id('gone')), 'New', 'x')).toEqual([]);
    expect(pending('strange', 'New', '')).toEqual([]);
  });
});

describe('takeLost', () => {
  const write = (texts: Record<string, [text: string, base: string]>) => {
    const { drafts } = setup();
    for (const [field, [text, base]] of Object.entries(texts)) drafts.set(field, { text, base });
    return drafts;
  };
  it('takes only what has no place any more', () => {
    const drafts = write({ [FIELD.check(id('step'))]: ['step', 'x'], [FIELD.newCheck(id('list'))]: ['new', ''], [FIELD.editedComment(id('note'))]: ['note', 'x'], title: ['title', 'x'] });
    expect(takeLost(drafts, sample().cards[id('card')])).toEqual([]);
    const card = run(sample(), [{ t: 'list.remove', card: id('card'), id: id('list') }, { t: 'comment.remove', card: id('card'), id: id('note') }]).cards[id('card')];
    expect(takeLost(drafts, card)).toEqual(['step', 'new', 'note']);
    expect(drafts.all().map(([field]) => field)).toEqual(['title']);
    expect(takeLost(drafts, undefined)).toEqual(['title']);
  });
  it('can also take what would undo a later change', () => {
    const drafts = write({ title: ['mine', 'Older'], desc: ['Steps', 'Older'], comment: ['words', ''] });
    expect(takeLost(drafts, sample().cards[id('card')], true)).toEqual(['mine']);
    expect(drafts.all().map(([field]) => field)).toEqual(['comment']);
  });
});
