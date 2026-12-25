import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeStorage } from './helpers';

const KEY = 'pocket-kanban:settings';
let store: Storage;
let page: EventTarget;
const load = () => import('../src/settings/settings');

beforeEach(() => {
  vi.resetModules();
  store = fakeStorage();
  page = new EventTarget();
  vi.stubGlobal('localStorage', store);
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
});
const fromOtherTab = (key: string | null, newValue: string | null): void => { page.dispatchEvent(Object.assign(new Event('storage'), { key, newValue })); };

describe('settings', () => {
  it('start with the initial values, and keep what is changed', async () => {
    const { changeSettings, INITIAL, settings } = await load();
    expect(settings()).toEqual(INITIAL);
    changeSettings({ theme: 'dark' });
    changeSettings({ hidden: ['number'], confirm: false });
    expect(settings()).toEqual({ ...INITIAL, theme: 'dark', hidden: ['number'], confirm: false });
    vi.resetModules();
    expect((await load()).settings()).toEqual({ ...INITIAL, theme: 'dark', hidden: ['number'], confirm: false });
  });
  it('save only what differs from the start', async () => {
    const { changeSettings } = await load();
    changeSettings({ theme: 'dark', color: 'pink' });
    changeSettings({ theme: 'system' });
    expect(JSON.parse(store.getItem(KEY)!)).toEqual({ color: 'pink' });
  });
  it('lose only what cannot be read', async () => {
    store.setItem(KEY, JSON.stringify({ theme: 'neon', color: 'red', columns: [{ name: ' ', done: false }], hidden: ['number', 'gone'], animate: 'yes', width: 'wide', extra: 1 }));
    const { INITIAL, settings } = await load();
    expect(settings()).toEqual({ ...INITIAL, color: 'red', width: 'wide' });
  });
  it.each(['{', 'null', '3', '[]'])('start again if everything is damaged: %s', async (text) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    store.setItem(KEY, text);
    const { INITIAL, settings } = await load();
    expect(settings()).toEqual(INITIAL);
  });
  it('go back to the start', async () => {
    const { changeSettings, INITIAL, resetSettings, settings } = await load();
    changeSettings({ density: 'compact' });
    store.setItem('other', 'kept');
    resetSettings();
    expect(settings()).toEqual(INITIAL);
    expect([store.getItem(KEY), store.getItem('other')]).toEqual([null, 'kept']);
  });
  it('are told to whoever is watching, also when another tab changes them', async () => {
    const { changeSettings, INITIAL, settings, watchSettings } = await load();
    const seen = vi.fn();
    const stop = watchSettings(seen);
    changeSettings({ color: 'red' });
    expect(seen).toHaveBeenLastCalledWith({ ...INITIAL, color: 'red' });
    fromOtherTab('other', '{}');
    expect(seen).toHaveBeenCalledTimes(1);
    fromOtherTab(KEY, '{"color":"teal"}');
    expect(settings().color).toBe('teal');
    fromOtherTab(null, null);
    expect(seen).toHaveBeenLastCalledWith(INITIAL);
    stop();
    fromOtherTab(KEY, '{"color":"brown"}');
    expect(seen).toHaveBeenCalledTimes(3);
  });
  it('do not lose what another tab has just changed', async () => {
    const { changeSettings, settings } = await load();
    settings();
    store.setItem(KEY, '{"color":"teal"}');
    changeSettings({ theme: 'dark' });
    expect(settings()).toMatchObject({ color: 'teal', theme: 'dark' });
  });
  it('stay as they were if they cannot be saved', async () => {
    const { changeSettings, INITIAL, settings, watchSettings } = await load();
    const seen = vi.fn();
    watchSettings(seen);
    store.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    expect(() => changeSettings({ color: 'red' })).toThrow('full');
    expect(settings()).toEqual(INITIAL);
    expect(seen).not.toHaveBeenCalled();
  });
});
