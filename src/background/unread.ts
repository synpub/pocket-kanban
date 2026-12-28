import { browser } from 'wxt/browser';
import { LANGUAGE } from '../i18n';
import { NOTICE_WORDS } from '../i18n/notices';
import type { Unread } from '../org/answers';
import { alertFor } from '../org/notice-text';
import type { ConnectedServer } from '../org/server-record';
import { changeServer, listServers, readServer } from '../storage/servers';
import { NOTICES_HASH, sharedAddress } from '../ui/places';

/** The color of the pocket, and white on it. */
const [BACKGROUND, INK] = ['#b3261e', '#ffffff'];
const MANY = 99;

/** On the icon of the extension: those of all the servers together (F2-283). */
export async function showBadge(): Promise<void> {
  const total = (await listServers()).reduce((sum, { session, unread = 0 }) => sum + (session === null ? 0 : unread), 0);
  await browser.action.setBadgeBackgroundColor({ color: BACKGROUND! });
  await browser.action.setBadgeTextColor?.({ color: INK! });
  await browser.action.setBadgeText({ text: total > MANY ? `${MANY}+` : total ? String(total) : '' });
}

const PREFIX = 'notices:';
const NOTIFICATIONS = { permissions: ['notifications' as const] };

/** To be called directly in a click: otherwise Chrome does not ask (F2-294). */
export const askNotifications = (): Promise<boolean> => browser.permissions.request(NOTIFICATIONS);
/** The user can take it away at any time. */
export const mayNotify = (): Promise<boolean> => browser.permissions.contains(NOTIFICATIONS);

/** Always one for each server: another one takes its place. */
export async function clearAlert(server: string): Promise<void> {
  if (await mayNotify()) await browser.notifications.clear(PREFIX + server);
}

/** The tabs where a server is open. */
async function tabsOf(id: string): Promise<readonly { readonly tabId: number; readonly windowId: number }[]> {
  const page = browser.runtime.getURL(sharedAddress(id) as '/shared.html');
  return (await browser.runtime.getContexts({ contextTypes: ['TAB'] })).filter(({ documentUrl }) => documentUrl?.split('#')[0] === page);
}

/** Whether the person has that server in front of them, in any tab. */
async function isLookedAt(id: string): Promise<boolean> {
  const looks = await Promise.all((await tabsOf(id)).map(async ({ tabId, windowId }) => {
    try {
      const [tab, window] = await Promise.all([browser.tabs.get(tabId), browser.windows.get(windowId)]);
      return tab.active && window.focused;
    } catch {
      // It has just been closed.
      return false;
    }
  }));
  return looks.includes(true);
}

async function show({ id, org, language = LANGUAGE }: ConnectedServer, news: Unread['latest'], total: number): Promise<void> {
  const { title, body, card } = alertFor(NOTICE_WORDS[language], news, total);
  await changeServer(id, { shown: card });
  await browser.notifications.create(PREFIX + id, { type: 'basic', iconUrl: browser.runtime.getURL('/icon/128.png'), title, message: body, contextMessage: org });
}

/** What a server has just said. `seen`: the person is looking at a page that already shows it. */
export async function heard(id: string, { unread, latest }: Unread, seen: boolean): Promise<void> {
  let news: Unread['latest'] = [];
  // A page and the service worker may hear it at the same time: only one of them shows it.
  const server = await changeServer(id, ({ noticed = 0 }) => {
    news = latest.filter(({ at }) => at > noticed);
    return { unread, noticed: Math.max(noticed, ...latest.map(({ at }) => at)) };
  });
  await showBadge();
  if (!server?.alerts) return;
  if (!unread) await clearAlert(id);
  // Only the last ones are known here: if they are all new, so may be the others.
  else if (news.length && !seen && await mayNotify() && !await isLookedAt(id)) await show(server, news, news.length === latest.length ? unread : news.length);
}

/** Somebody has clicked on a system notification: to its card, or to the list. */
export async function openAlert(notification: string): Promise<void> {
  if (!notification.startsWith(PREFIX)) return;
  const id = notification.slice(PREFIX.length);
  await clearAlert(id);
  const server = await readServer(id);
  if (!server) return;
  const { shown } = server;
  const url = browser.runtime.getURL((shown ? sharedAddress(id, shown.board, shown.card) : sharedAddress(id) + NOTICES_HASH) as '/shared.html');
  // Only what is after the # changes: the page stays as it is.
  const [open] = await tabsOf(id);
  if (!open) return void await browser.tabs.create({ url });
  await browser.tabs.update(open.tabId, { active: true, url });
  await browser.windows.update(open.windowId, { focused: true });
}
