import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notice } from '../src/org/answers';
import { clearPush, forgetPush, PUSH_TAG, pushState, renewPush, turnPushOff, turnPushOn } from '../src/org/web-push';
import { startPush, type Page, type Scope } from '../src/push/worker';

const notice = (more: Partial<Notice> = {}): Notice => ({ board: 'boardboardboard0', boardName: 'Home', card: 'cardcard0001', title: 'Pay', kind: 'assigned', more: 0, author: 'Anna', at: 10, seq: 1, read: false, ...more });
const answer = (data: unknown, status = 200) => Response.json({ ok: true, data }, { status });

describe('the service worker of the web app', () => {
  const [showNotification, close, unsubscribe, openWindow] = [vi.fn(async () => {}), vi.fn(), vi.fn(async () => true), vi.fn(async () => null)];
  let pages: Page[];
  const page = (url: string, focused = false) => ({ url: `https://a.example${url}`, focused, focus: vi.fn(async () => {}), postMessage: vi.fn() });
  const start = (request: () => Promise<Response>, search = '?lang=it') => {
    const listeners: Record<string, (event: unknown) => void> = {};
    startPush({
      location: { search },
      registration: { showNotification, getNotifications: async () => [{ data: null, close }], pushManager: { getSubscription: async () => ({ unsubscribe }) } },
      clients: { matchAll: async () => pages, openWindow },
      addEventListener: (type: string, listener: (event: never) => void) => { listeners[type] = listener as never; },
    } as Scope, request as typeof fetch);
    const send = async (type: string, more = {}): Promise<void> => {
      let work: Promise<unknown> | undefined;
      listeners[type]!({ waitUntil: (promise: Promise<unknown>) => { work = promise; }, ...more });
      await work;
    };
    return { push: () => send('push'), click: (data: unknown) => send('notificationclick', { notification: { data, close } }) };
  };
  beforeEach(() => { vi.clearAllMocks(); pages = []; });

  it('says what is new, in the language of the person', async () => {
    await start(async () => answer({ unread: 1, latest: [notice()] })).push();
    expect(showNotification).toHaveBeenCalledExactlyOnceWith('Home', { body: 'Anna ti ha assegnato “Pay”', tag: PUSH_TAG, icon: '/icon.png', renotify: true, data: { hash: '#boardboardboard0/cardcard0001' } });
  });
  it('leads to the list when it is about more than one card, also of those that it does not know', async () => {
    await start(async () => answer({ unread: 12, latest: [notice()] }), '?lang=toString').push();
    expect(showNotification).toHaveBeenCalledExactlyOnceWith('12 new notifications', expect.objectContaining({ data: { hash: '#/notices' } }));
  });
  it('says only that there is something, if it cannot know what', async () => {
    await start(() => Promise.reject(new TypeError())).push();
    await start(async () => new Response('<html>', { status: 200 })).push();
    await start(async () => answer(null, 500)).push();
    expect(showNotification.mock.calls.map((call: unknown[]) => [call[0], (call[1] as { body: string }).body])).toEqual(Array(3).fill(['Pocket Kanban', 'C’è qualcosa di nuovo.']));
  });
  it('says nothing to who is looking at the page, or has already read it', async () => {
    pages = [page('/', true)];
    const request = vi.fn(async () => answer({ unread: 0, latest: [] }));
    await start(request).push();
    expect(request).not.toHaveBeenCalled();
    pages = [page('/')];
    await start(request).push();
    expect(close).toHaveBeenCalledTimes(1);
    expect(showNotification).not.toHaveBeenCalled();
  });
  it('stops when the session is over', async () => {
    await start(async () => answer(null, 401)).push();
    expect([unsubscribe.mock.calls.length, showNotification.mock.calls.length]).toEqual([1, 0]);
  });
  it('a click goes to the page that is open, wherever it was opened, or to a new one', async () => {
    const open = page('/invite#x');
    pages = [page('/icon.png'), open];
    await start(async () => answer(null)).click({ hash: '#boardboardboard0/cardcard0001' });
    expect(open.focus).toHaveBeenCalled();
    expect(open.postMessage).toHaveBeenCalledExactlyOnceWith({ hash: '#boardboardboard0/cardcard0001' });
    pages = [];
    await start(async () => answer(null)).click({ hash: '#boardboardboard0/cardcard0001' });
    await start(async () => answer(null)).click({ hash: 'https://evil.example' });
    expect(openWindow.mock.calls).toEqual([['/#boardboardboard0/cardcard0001'], ['/']]);
  });
});

describe('turning the notifications of the web app on and off', () => {
  const KEY = btoa(String.fromCharCode(4, ...Array(64).fill(251) as number[])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  const api = { pushKey: vi.fn(async () => KEY), setPush: vi.fn(async () => {}), dropPush: vi.fn(async () => {}) };
  const unregister = vi.fn(async () => true);
  const register = vi.fn();
  const close = vi.fn();
  let subscription: { endpoint: string; options: { applicationServerKey: ArrayBuffer }; unsubscribe: () => Promise<boolean> } | null;
  let subscribe: ReturnType<typeof vi.fn<(options: { applicationServerKey: Uint8Array }) => Promise<unknown>>>;
  let permission: string;
  let asked: string;

  beforeEach(() => {
    vi.clearAllMocks();
    api.setPush.mockResolvedValue();
    [subscription, permission, asked] = [null, 'default', 'granted'];
    let n = 0;
    subscribe = vi.fn(async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => (subscription ??= {
      endpoint: `https://fcm.googleapis.com/${++n}`, options: { applicationServerKey: applicationServerKey.slice().buffer as ArrayBuffer }, unsubscribe: async () => { subscription = null; return true; },
    }));
    const registration = { pushManager: { getSubscription: async () => subscription, subscribe }, unregister, getNotifications: async () => [{ close }] };
    vi.stubGlobal('navigator', { serviceWorker: { register, ready: Promise.resolve(registration), getRegistration: async () => registration } });
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', { get permission() { return permission; }, requestPermission: async () => (permission = asked) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks the browser, and gives the address to the server', async () => {
    expect(await pushState()).toBe('off');
    expect(await turnPushOn(api, 'fr')).toBe('on');
    expect(register).toHaveBeenCalledWith('/push.js?lang=fr');
    expect(subscribe.mock.calls[0]![0].applicationServerKey).toEqual(Uint8Array.of(4, ...Array(64).fill(251) as number[]));
    expect(api.setPush).toHaveBeenCalledExactlyOnceWith('https://fcm.googleapis.com/1');
    expect(await pushState()).toBe('on');
    expect(await turnPushOff(api)).toBe('off');
    // Also what was shown goes away.
    expect([api.dropPush, unregister, close].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
  });
  it('takes no for an answer', async () => {
    asked = 'denied';
    expect(await turnPushOn(api, 'en')).toBe('denied');
    expect(await pushState()).toBe('denied');
    [permission, asked] = ['default', 'default'];
    expect(await turnPushOn(api, 'en')).toBe('off');
    expect(subscribe).not.toHaveBeenCalled();
  });
  it('knows when the browser cannot', async () => {
    subscribe.mockRejectedValue(new DOMException('no', 'AbortError'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await turnPushOn(api, 'en')).toBe('impossible');
    vi.stubGlobal('navigator', {});
    expect([await pushState(), await turnPushOn(api, 'en')]).toEqual(['impossible', 'impossible']);
    await forgetPush();
    await clearPush();
  });
  it('does not stay on if the server does not know the address', async () => {
    api.setPush.mockRejectedValueOnce(new Error('offline'));
    await expect(turnPushOn(api, 'en')).rejects.toThrow('offline');
    expect(await pushState()).toBe('off');
  });
  it('at the beginning tells the address again, and changes it with the key', async () => {
    await renewPush(api, 'en');
    expect(api.setPush).not.toHaveBeenCalled();
    await turnPushOn(api, 'en');
    await renewPush(api, 'en');
    expect(api.setPush).toHaveBeenLastCalledWith('https://fcm.googleapis.com/1');
    subscription!.options.applicationServerKey = new ArrayBuffer(65);
    await renewPush(api, 'en');
    expect(api.setPush).toHaveBeenLastCalledWith('https://fcm.googleapis.com/2');
  });
  it('takes away what has been read', async () => {
    await clearPush();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
