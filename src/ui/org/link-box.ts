import { formatMoment } from '../../board/dates';
import { t } from '../../i18n';
import { el } from '../dom';
import { textButton } from '../parts';

interface SecretBox {
  readonly title: string;
  readonly text: string;
  /** What lets somebody in. */
  readonly secret: string;
  readonly copy: string;
  readonly copied: string;
}

/** Something that is shown only once, to be copied. */
export function secretBox({ title, text, secret, ...labels }: SecretBox, show: (text: string) => void): HTMLElement {
  const address = el('input', { attrs: { type: 'text', readonly: true, value: secret, 'aria-label': title }, on: { focus: () => address.select() } });
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(secret);
      show(labels.copied);
    } catch {
      // The browser does not allow it: it is ready to be copied by hand.
      address.focus();
    }
  };
  return el('div', { class: 'link-box', attrs: { role: 'group', 'aria-label': title } },
    el('h3', { text: title }), el('p', { text }), el('div', { class: 'row' }, address, textButton(labels.copy, () => void copy(), 'primary')));
}

/** A link: whoever has it can enter (F2-231). */
export const linkBox = (name: string, { link, expiresAt }: { readonly link: string; readonly expiresAt: number }, show: (text: string) => void): HTMLElement =>
  secretBox({ title: t.org.admin.linkFor(name), text: t.org.admin.linkText(formatMoment(expiresAt)), secret: link, copy: t.org.admin.copy, copied: t.org.admin.copied }, show);
