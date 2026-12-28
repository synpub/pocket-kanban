import * as v from 'valibot';
import { messageFor } from '../../errors';
import { LANGUAGE, t } from '../../i18n';
import { forgetEverything, lastBoard, leftBy, rememberBoard } from '../../org/person';
import { clearPush, forgetPush, pushState, renewPush, turnPushOff, turnPushOn } from '../../org/web-push';
import { GoTo } from '../../push/worker';
import type { Alerts, Home } from './home';

/** The web app knows only the server that it comes from. */
export const HERE = '';

/** Also the notifications: whoever comes next must not see those of somebody else. */
export async function forgetPersonHere(user: string): Promise<void> {
  await forgetEverything(HERE, user);
  await forgetPush();
}

const alerts: Alerts = {
  text: t.org.notices.systemWeb,
  state: pushState,
  turnOn: (api) => turnPushOn(api, LANGUAGE),
  turnOff: turnPushOff,
};

export const webHome = (user: string): Home => ({
  server: HERE, origin: location.origin, recommends: true, stale: false,
  settings: { asBrowser: t.org.languageOfBrowser },
  farewell: { label: t.org.menu.signOut, question: t.org.signOut.question, text: t.org.signOut.text, confirm: t.org.menu.signOut, always: false },
  last: lastBoard,
  opened: rememberBoard,
  learned: () => Promise.resolve(),
  alerts,
  heard: async ({ unread }) => { if (!unread) await clearPush(); },
  started: async (api) => {
    // Somebody has clicked on a notification.
    navigator.serviceWorker?.addEventListener('message', ({ data }) => {
      const target = v.safeParse(GoTo, data);
      if (target.success) location.hash = target.output.hash;
    });
    navigator.serviceWorker?.startMessages();
    try {
      await renewPush(api, LANGUAGE);
    } catch (error) {
      console.warn('[Pocket Kanban]', messageFor(error));
    }
  },
  left: () => leftBy(HERE, user),
  signOut: async (api) => { await api.signOut(); },
  forget: () => forgetPersonHere(user),
  goodbye: () => location.assign('/'),
  comeBack: async () => location.reload(),
  menu: (own) => Promise.resolve(own),
  elsewhere: () => Promise.resolve(new Set()),
  outdated: () => Promise.resolve({ text: t.org.statusText.outdated, action: { label: t.org.said.reload, run: () => location.reload() } }),
});
