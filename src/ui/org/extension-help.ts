import { formatMoment } from '../../board/dates';
import { messageFor } from '../../errors';
import { t } from '../../i18n';
import type { OrgApi } from '../../org/api';
import { el } from '../dom';
import { HOME, link, STORE } from '../help-view';
import { hint, part, textButton } from '../parts';
import { secretBox } from './link-box';

/** What the extension is for, and how to install it and connect it (F2-240, F2-241). */
export function extensionHelp(api: Pick<OrgApi, 'connectionCode'>): HTMLElement {
  const words = t.org.extension;
  const place = el('div');
  const said = el('p', { class: 'hint', attrs: { role: 'status' } });
  const problem = el('p', { class: 'problem', attrs: { role: 'alert' } });
  const make = textButton(words.make, () => void (async () => {
    make.disabled = true;
    problem.textContent = '';
    said.textContent = '';
    try {
      const { code, expiresAt } = await api.connectionCode();
      place.replaceChildren(secretBox({ title: words.code, text: words.codeText(formatMoment(expiresAt)), secret: code, copy: words.copy, copied: words.copied }, (text) => { said.textContent = text; }));
    } catch (error) {
      problem.textContent = messageFor(error);
    } finally {
      make.disabled = false;
    }
  })());
  return el('div', { class: 'settings extension-help', attrs: { tabindex: -1 } },
    el('p', { text: words.why }), el('ul', { class: 'names' }, ...words.adds.map((text) => el('li', { text }))),
    part(words.install, hint(words.installText), el('div', { class: 'row' }, link(words.get, STORE, 'button primary')), el('p', { class: 'hint' }, link(words.source, HOME))),
    part(words.connect, hint(words.connectText(t.org.servers.connect)), el('div', { class: 'row' }, make), problem, place, said));
}
