import * as v from 'valibot';
import type { Language } from '../i18n/language';
import { NOTICE_WORDS } from '../i18n/notices';
import { Unread } from '../org/answers';
import { alertFor } from '../org/notice-text';
import { PUSH_TAG } from '../org/web-push';
import { NOTICES_HASH, webAddress } from '../ui/places';

/** What this needs of a window, and of the service worker that it runs in. */
export interface Page {
  readonly url: string;
  readonly focused: boolean;
  focus(): Promise<unknown>;
  postMessage(message: unknown): void;
}
interface Shown { readonly data: unknown; close(): void }
interface Waiting { waitUntil(work: Promise<unknown>): void }
export interface Scope {
  readonly location: { readonly search: string };
  readonly registration: {
    showNotification(title: string, options: { readonly body: string; readonly tag: string; readonly icon: string; readonly renotify: boolean; readonly data: unknown }): Promise<void>;
    getNotifications(filter: { readonly tag: string }): Promise<readonly Shown[]>;
    readonly pushManager: { getSubscription(): Promise<{ unsubscribe(): Promise<unknown> } | null> };
  };
  readonly clients: {
    matchAll(options: { readonly type: 'window'; readonly includeUncontrolled: true }): Promise<readonly Page[]>;
    openWindow(url: string): Promise<unknown>;
  };
  addEventListener(type: 'push', listener: (event: Waiting) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: Waiting & { readonly notification: Shown }) => void): void;
}

/** Asks a page of the web app to go there. */
export const GoTo = v.object({ hash: v.pipe(v.string(), v.regex(/^#[\w/-]{1,100}$/)) });

const ICON = '/icon.png';
const Answer = v.object({ data: Unread });

/** Null if the person is no longer signed in here. */
async function ask(request: typeof fetch): Promise<Unread | null | 'unknown'> {
  try {
    const response = await request('/api/me/notices/unread', { cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
    if (response.status === 401) return null;
    return response.ok ? v.parse(Answer, await response.json()).data : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** All that the web app does while it is closed: it says what is new, and leads to it. It keeps nothing, and answers for no page. */
export function startPush(scope: Scope, request: typeof fetch = (...args) => fetch(...args)): void {
  const language = new URLSearchParams(scope.location.search).get('lang') ?? '';
  const words = Object.hasOwn(NOTICE_WORDS, language) ? NOTICE_WORDS[language as Language] : NOTICE_WORDS.en;
  const pages = (): Promise<readonly Page[]> => scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const show = (title: string, body: string, hash: string): Promise<void> =>
    scope.registration.showNotification(title, { body, tag: PUSH_TAG, icon: ICON, renotify: true, data: { hash } });

  async function tell(): Promise<void> {
    // The page already shows it.
    if ((await pages()).some(({ focused }) => focused)) return;
    const news = await ask(request);
    if (news === null) return void await (await scope.registration.pushManager.getSubscription())?.unsubscribe();
    if (news === 'unknown') return show('Pocket Kanban', words.something, NOTICES_HASH);
    if (!news.latest.length) {
      // Read on another computer, meanwhile.
      for (const shown of await scope.registration.getNotifications({ tag: PUSH_TAG })) shown.close();
      return;
    }
    const { title, body, card } = alertFor(words, news.latest, news.unread);
    await show(title, body, card ? webAddress(card.board, card.card).slice(1) : NOTICES_HASH);
  }

  async function open(data: unknown): Promise<void> {
    const target = v.safeParse(GoTo, data);
    const hash = target.success ? target.output.hash : '';
    // The last one used comes first. Its address is the one that it was opened with, such as that of an invitation.
    const page = (await pages()).find(({ url }) => !new URL(url).pathname.includes('.'));
    if (!page) return void await scope.clients.openWindow(`/${hash}`);
    await page.focus();
    if (hash) page.postMessage({ hash });
  }

  scope.addEventListener('push', (event) => event.waitUntil(tell()));
  scope.addEventListener('notificationclick', (event) => {
    event.notification.close();
    event.waitUntil(open(event.notification.data));
  });
}
