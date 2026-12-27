import { formatMoment } from '../../board/dates';
import { t } from '../../i18n';
import type { Status } from '../../sync/status';
import { el } from '../dom';
import { icon, type IconName } from '../icons';
import type { ToastAction } from '../messages';

const ICONS: Readonly<Record<Status['kind'], IconName>> = {
  'connecting': 'cloud', 'synced': 'cloudDone', 'read-only': 'eye', 'sending': 'cloudUp', 'full': 'cloudAlert', 'offline': 'cloudAlert', 'server': 'cloudAlert', 'outdated': 'cloudAlert',
  'daily-limit': 'cloudAlert',
};
/** When everything goes well its icon is enough: words that come and go would only distract. */
const QUIET: readonly Status['kind'][] = ['connecting', 'synced', 'sending'];

function explanation(status: Status): string {
  const text = status.kind === 'daily-limit' ? t.org.statusLimit(formatMoment(status.until)) : t.org.statusText[status.kind];
  return 'pending' in status && status.pending ? `${text} ${t.org.waiting(status.pending)}` : text;
}

/** How the board is doing, always in sight (F2-258). A click explains it. */
export class StatusButton {
  readonly element: HTMLButtonElement;
  #status: Status = { kind: 'connecting' };

  constructor(show: (text: string, action?: ToastAction) => void, reload: () => void) {
    this.element = el('button', { class: 'button quiet tool status', attrs: { type: 'button', hidden: true }, on: { click: () => show(explanation(this.#status), this.#status.kind === 'outdated' ? { label: t.org.said.reload, run: reload } : undefined) } });
  }

  /** Null if there is no board. */
  update(status: Status | null): void {
    this.element.hidden = !status;
    if (!status) return;
    this.#status = status;
    const { kind } = status;
    const text = t.org.status[kind];
    this.element.dataset.status = kind;
    this.element.title = text;
    this.element.setAttribute('aria-label', text);
    this.element.replaceChildren(icon(ICONS[kind]), ...(QUIET.includes(kind) ? [] : [el('span', { class: 'status-text', text })]));
  }
}
