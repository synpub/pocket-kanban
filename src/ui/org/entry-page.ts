import { t } from '../../i18n';
import { el } from '../dom';
import { HOME } from '../help-view';
import { icon } from '../icons';

/** What is around every page without a board: signing in, an invitation, and so on. */
export function entryPage(title: string, ...content: readonly (Node | string)[]): HTMLElement {
  document.title = `${title} · Pocket Kanban`;
  return el('div', { class: 'entry' },
    el('main', { class: 'entry-box' }, el('p', { class: 'brand' }, icon('logo'), 'Pocket Kanban'), el('h1', { text: title }), ...content),
    // The license asks for it (F2-206).
    el('footer', { class: 'hint' }, el('a', { text: t.org.entry.source, attrs: { href: HOME, target: '_blank', rel: 'noreferrer' } })));
}

export const paragraph = (text: string, kind = ''): HTMLElement => el('p', { class: kind, text });
