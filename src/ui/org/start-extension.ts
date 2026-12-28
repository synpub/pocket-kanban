import { browser } from 'wxt/browser';
import { wakeWorker } from '../../background/messages';
import { messageFor } from '../../errors';
import { t } from '../../i18n';
import { askAccess, hasAccess, returnAccess } from '../../org/access';
import { orgApi } from '../../org/api';
import { connect, readCode } from '../../org/connect';
import { ConnectError } from '../../org/error';
import type { ConnectedServer } from '../../org/server-record';
import { settings } from '../../settings/settings';
import { leftOn, listServers, readServer, saveServer } from '../../storage/servers';
import { App } from '../app';
import { applyAppearance } from '../appearance';
import { confirmAction } from '../dialogs';
import { el } from '../dom';
import { textButton } from '../parts';
import { localAddress, sharedAddress } from '../places';
import { CopyPage } from './copy-page';
import { entryPage, paragraph } from './entry-page';
import { extensionHome } from './extension-home';
import { form, textField } from './form';
import { sharedHost } from './shared-host';

/** The first thing that it does is to ask Chrome: later, the click would no longer count. */
async function connectWith(text: string): Promise<ConnectedServer> {
  const code = readCode(text);
  if (!code) throw new ConnectError('wrong-code');
  if (!await askAccess(code.origin)) throw new ConnectError('no-access');
  const servers = await listServers();
  let server: ConnectedServer;
  try {
    server = await connect(code, servers);
  } catch (error) {
    await returnAccess(code.origin, servers);
    throw error;
  }
  await saveServer(server);
  await wakeWorker();
  const before = servers.find(({ id }) => id === server.id);
  // It has moved (F2-204).
  if (before && before.origin !== server.origin) await returnAccess(before.origin, await listServers());
  return server;
}

const connectForm = (): HTMLElement => form({
  fields: [textField('code', t.org.servers.code, { hint: t.org.servers.allow, maxLength: 500 })],
  submit: t.org.servers.button,
  run: async ({ code }) => location.replace(sharedAddress((await connectWith(code)).id)),
});

const backButton = (): HTMLElement => el('div', { class: 'row' }, textButton(t.org.servers.back, () => location.assign(localAddress())));

const connectPage = (): HTMLElement => entryPage(t.org.servers.title, paragraph(t.org.servers.text), connectForm(), backButton());

/** From a page where the server cannot be used. */
function disconnectButton(server: ConnectedServer, problem: HTMLElement): HTMLElement {
  const home = extensionHome(server);
  return textButton(t.org.servers.disconnect, () => void (async () => {
    try {
      if (!await confirmAction(home.farewell.question, home.farewell.text(await leftOn(server)), home.farewell.confirm)) return;
      if (server.session) await home.signOut(orgApi({ origin: server.origin, session: server.session, user: server.user.id }));
      await home.forget();
      home.goodbye();
    } catch (error) {
      problem.textContent = messageFor(error);
    }
  })());
}

const problemLine = (): HTMLElement => {
  const line = paragraph('', 'problem');
  line.role = 'alert';
  return line;
};

/** The session has ended: what was done here waits for the same person (F2-263). */
function overPage(server: ConnectedServer): HTMLElement {
  const problem = problemLine();
  return entryPage(t.org.servers.over(server.org), paragraph(t.org.servers.overText), paragraph(t.org.servers.text), connectForm(), problem,
    el('div', { class: 'row' }, disconnectButton(server, problem)), backButton());
}

/** The person can take the access away from the pages of Chrome. */
function blockedPage(server: ConnectedServer): HTMLElement {
  const problem = problemLine();
  const allow = textButton(t.org.servers.allowButton, () => void askAccess(server.origin).then((allowed) => {
    if (allowed) location.reload();
    else problem.textContent = messageFor(new ConnectError('no-access'));
  }, (error: unknown) => { problem.textContent = messageFor(error); }), 'primary');
  return entryPage(t.org.servers.blocked(server.org), paragraph(t.org.servers.blockedText), problem,
    el('div', { class: 'row' }, allow, disconnectButton(server, problem)), backButton());
}

/** The shared boards, in the extension: one server at a time. What is already here is shown without waiting for it (F2-259). */
export async function startExtension(root: Element): Promise<void> {
  applyAppearance(settings());
  const show = (page: HTMLElement): void => {
    root.replaceChildren(page);
    page.querySelector<HTMLElement>('input')?.focus();
  };
  try {
    const asked = new URLSearchParams(location.search);
    const [id, copied] = [asked.get('server'), asked.get('copy')];
    if (id === null) return show(connectPage());
    const server = await readServer(id);
    if (!server) return location.replace(localAddress());
    if (server.session === null) return show(overPage(server));
    const { origin, session, user: me, boards } = server;
    if (!await hasAccess(origin)) return show(blockedPage(server));
    browser.permissions.onRemoved.addListener(() => void hasAccess(origin).then((allowed) => { if (!allowed) location.reload(); }));
    if (copied !== null) return await new CopyPage({ root, api: orgApi({ origin, session, user: me.id }), server, board: copied }).start();
    const { version } = browser.runtime.getManifest();
    await new App(root, sharedHost({ home: extensionHome(server), api: orgApi({ origin, session, user: me.id }), me, boards, version })).start();
  } catch (error) {
    show(entryPage(t.errors.unknown, paragraph(messageFor(error)), backButton()));
  }
}
