import type { Me } from '../../org/answers';
import { orgApi } from '../../org/api';
import { enters, forgetEverything, isTabOfOthers, lastPerson, leftBy, othersHere, watchPerson } from '../../org/person';
import { settings } from '../../settings/settings';
import { App } from '../app';
import { applyAppearance } from '../appearance';
import { countLeft } from '../language-change';
import { Entry } from './entry';
import { sharedHost } from './shared-host';
import { HERE, webHome } from './web-home';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

/** Only one person at a time has something in this browser (F2-238). */
async function makeRoom(entry: Entry, me: Me): Promise<void> {
  const others = await othersHere(HERE, me.id);
  const left = await Promise.all(others.map((other) => leftBy(HERE, other)));
  const total = left.reduce((sum, n) => sum + n, isTabOfOthers(me.id) ? countLeft() : 0);
  if (total) await entry.askAboutOthers(total);
  for (const other of others) await forgetEverything(HERE, other);
}

/** Whoever has a link, or a session, comes in; then their boards take the place of these pages. */
export async function start(root: Element): Promise<void> {
  // Without https the browser would not keep the session.
  if (location.protocol === 'http:' && !LOCAL.includes(location.hostname)) return location.replace(location.href.replace(/^http:/, 'https:'));
  applyAppearance(settings());
  document.title = 'Pocket Kanban';
  const last = lastPerson();
  // Another tab may have written something while they were signing out.
  if (last?.signedOut) await forgetEverything(HERE, last.user);
  const page = location.pathname.slice(1);
  const api = orgApi();
  const entry = new Entry(root, api);
  // Another link, opened where there was already one: for the browser it is still the same page.
  const linkChanged = (): void => location.reload();
  if (page) addEventListener('hashchange', linkChanged);
  const me = await entry.run(page, location.hash.slice(1), async () => last !== null && !last.signedOut && await leftBy(HERE, last.user) + countLeft() > 0);
  // The secret of a link has been used: it must not stay in the address, nor be taken for a board.
  removeEventListener('hashchange', linkChanged);
  if (page) history.replaceState(null, '', '/');
  await entry.attempt(async () => {
    await makeRoom(entry, me);
    enters(me.id);
    watchPerson(me.id, () => location.reload());
    const mine = orgApi({ user: me.id });
    const [boards, { version }] = await Promise.all([mine.boards(), mine.server()]);
    await new App(root, sharedHost({ home: webHome(me.id), api: mine, me, boards, version })).start();
  });
}
