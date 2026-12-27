import { formatMoment } from '../../board/dates';
import { t } from '../../i18n';
import { el } from '../dom';
import { textButton } from '../parts';

/** A link that is shown only once: whoever has it can enter (F2-231). */
export function linkBox(name: string, { link, expiresAt }: { readonly link: string; readonly expiresAt: number }, show: (text: string) => void): HTMLElement {
  const address = el('input', { attrs: { type: 'text', readonly: true, value: link, 'aria-label': t.org.admin.linkFor(name) }, on: { focus: () => address.select() } });
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(link);
      show(t.org.admin.copied);
    } catch {
      // The browser does not allow it: it is ready to be copied by hand.
      address.focus();
    }
  };
  return el('div', { class: 'link-box', attrs: { role: 'group', 'aria-label': t.org.admin.linkFor(name) } },
    el('h3', { text: t.org.admin.linkFor(name) }), el('p', { text: t.org.admin.linkText(formatMoment(expiresAt)) }),
    el('div', { class: 'row' }, address, textButton(t.org.admin.copy, () => void copy(), 'primary')));
}
