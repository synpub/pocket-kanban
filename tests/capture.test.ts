import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { capture } from '../src/capture/add';
import { openLastBoard } from '../src/capture/open-board';
import { linkText, NO_PAGE, pageOf, webAddress } from '../src/capture/page';
import { lastPlace, rememberPlace } from '../src/capture/place';
import { LIMITS } from '../src/model/limits';
import { cardsIn, columnsOf } from '../src/model/select';
import { createBoard, loadBoard } from '../src/storage/boards';
import { db } from '../src/storage/db';

beforeEach(async () => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  const database = await db();
  await Promise.all((['boards', 'states', 'ops', 'blobs', 'servers'] as const).map((store) => database.clear(store)));
});

describe('the page in front', () => {
  it('gives its title and its address', () => {
    expect(pageOf({ title: ' A\n page ', url: 'https://example.com/a?b=c#d' })).toEqual({ title: 'A page', link: 'https://example.com/a?b=c#d' });
    expect(pageOf({ url: 'http://example.com' })).toEqual({ title: '', link: 'http://example.com/' });
    expect(pageOf({ title: 'x'.repeat(500), url: 'https://example.com' }).title).toHaveLength(LIMITS.title);
  });
  it('gives nothing if it is not of the web', () => {
    for (const url of ['chrome://settings', 'file:///etc/hosts', 'javascript:alert(1)', 'chrome-extension://abc/board.html', '', undefined]) expect(pageOf({ title: 'Secret', url })).toBe(NO_PAGE);
    expect(pageOf(undefined)).toBe(NO_PAGE);
    expect(pageOf({ title: 'Too long', url: `https://example.com/${'x'.repeat(10_000)}` })).toBe(NO_PAGE);
  });
});

describe('an address', () => {
  it('is completed', () => {
    expect(webAddress(' example.com/a b ')).toBe('https://example.com/a%20b');
    expect(webAddress('localhost:5199/x')).toBe('https://localhost:5199/x');
    expect(webAddress('HTTP://Example.com')).toBe('http://example.com/');
  });
  it('is refused if it is not of the web', () => {
    for (const text of ['javascript:alert(1)', 'data:text/html,x', 'mailto:a@b.c', 'two words', 'https://', '']) expect(webAddress(text), text).toBeNull();
  });
  it('becomes a link that nothing in it can break', () => {
    expect(linkText(webAddress('https://example.com/<b>_*"\' x')!)).toMatch(/^<https:[^<> ]+>$/);
    expect(linkText('')).toBe('');
  });
});

describe('a card from the popup', () => {
  it('goes to the end of its column, which is remembered', async () => {
    const { state } = await createBoard('Work');
    const place = { board: state.id, col: columnsOf(state)[1]!.id };
    const target = { place: null, board: state.id };
    expect(await lastPlace()).toBeNull();
    await capture(target, place.col, { title: 'One', link: 'https://example.com/' });
    await capture(target, place.col, { title: 'Two', link: '' });
    expect(cardsIn((await loadBoard(state.id)).state, place.col).map(({ title, desc }) => [title, desc])).toEqual([['One', '<https://example.com/>'], ['Two', '']]);
    expect(await lastPlace()).toEqual(place);
  });
  it('is refused where nobody would see it', async () => {
    const { state } = await createBoard('Work');
    await expect(capture({ place: null, board: state.id }, 'gone', { title: 'One', link: '' })).rejects.toMatchObject({ code: 'invalid-op' });
    expect(await lastPlace()).toBeNull();
  });
  it('is saved also when its place cannot be remembered', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValue(new Error('full'));
    vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValue(new Error('broken'));
    await rememberPlace({ board: 'a', col: 'b' });
    expect(await lastPlace()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('opening the last board', () => {
  const BASE = 'chrome-extension://test/board.html';
  const withTabs = (...addresses: readonly string[]) => {
    const create = vi.fn(); const update = vi.fn(); const focus = vi.fn();
    vi.spyOn(fakeBrowser.runtime, 'getURL').mockImplementation((path) => `chrome-extension://test${path}`);
    Object.assign(fakeBrowser.runtime, { getContexts: async () => addresses.map((documentUrl, n) => ({ documentUrl, tabId: n + 1, windowId: n + 10 })) });
    Object.assign(fakeBrowser.tabs, { create, update });
    Object.assign(fakeBrowser.windows, { update: focus });
    return { create, update, focus };
  };

  it('brings its tab to the front', async () => {
    await createBoard('Old', 1);
    const { state } = await createBoard('New', 2);
    const { create, update, focus } = withTabs(`${BASE}#other`, `${BASE}#${state.id}`);
    await openLastBoard();
    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(2, { active: true });
    expect(focus).toHaveBeenCalledWith(11, { focused: true });
  });
  it('opens a tab when there is none', async () => {
    const { create } = withTabs(`${BASE}#other`);
    await openLastBoard();
    expect(create).toHaveBeenCalledWith({ url: BASE });
    const { state } = await createBoard('Work');
    await openLastBoard();
    expect(create).toHaveBeenLastCalledWith({ url: `${BASE}#${state.id}` });
  });
});
