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

export interface StatusHelp {
  readonly text: string;
  readonly action?: ToastAction;
}

function explanation(status: Status, outdated?: string): string {
  const text = outdated ?? (status.kind === 'daily-limit' ? t.org.statusLimit(formatMoment(status.until)) : t.org.statusText[status.kind]);
  return 'pending' in status && status.pending ? `${text} ${t.org.waiting(status.pending)}` : text;
}

/** How the board is doing, always in sight (F2-258). A click explains it. */
export class StatusButton {
  readonly element: HTMLButtonElement;
  #status: Status = { kind: 'connecting' };

  /** `outdated`: what to do if one of the two sides must be updated. */
  constructor(show: (text: string, action?: ToastAction) => void, outdated: () => Promise<StatusHelp>) {
    const explain = async (): Promise<void> => {
      const status = this.#status;
      if (status.kind !== 'outdated') return show(explanation(status));
      const { text, action } = await outdated();
      show(explanation(status, text), action);
    };
    this.element = el('button', { class: 'button quiet tool status', attrs: { type: 'button', hidden: true }, on: { click: () => void explain() } });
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
