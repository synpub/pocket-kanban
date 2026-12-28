import { t } from '../../i18n';
import { forgetEverything, lastBoard, leftBy, rememberBoard } from '../../org/person';
import type { Home } from './home';

/** The web app knows only the server that it comes from. */
export const HERE = '';

export const webHome = (user: string): Home => ({
  server: HERE, origin: location.origin, recommends: true, stale: false,
  settings: { asBrowser: t.org.languageOfBrowser },
  farewell: { label: t.org.menu.signOut, question: t.org.signOut.question, text: t.org.signOut.text, confirm: t.org.menu.signOut, always: false },
  last: lastBoard,
  opened: rememberBoard,
  learned: () => Promise.resolve(),
  started: () => Promise.resolve(),
  left: () => leftBy(HERE, user),
  signOut: async (api) => { await api.signOut(); },
  forget: () => forgetEverything(HERE, user),
  goodbye: () => location.assign('/'),
  comeBack: async () => location.reload(),
  menu: (own) => Promise.resolve(own),
  elsewhere: () => Promise.resolve(new Set()),
  outdated: () => Promise.resolve({ text: t.org.statusText.outdated, action: { label: t.org.said.reload, run: () => location.reload() } }),
});
