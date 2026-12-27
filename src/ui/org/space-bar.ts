import { formatSize } from '../../board/files';
import { t } from '../../i18n';
import type { Room } from '../../org/answers';
import { el } from '../dom';

/** From here on the admins are told (F2-275). */
const ENDING = 0.8;
export const isEnding = ({ used, limit }: Room): boolean => used >= limit * ENDING;

/** How much is used, and of how much. */
export function spaceBar(name: string, room: Room, text = t.org.admin.used(formatSize(room.used), formatSize(room.limit))): HTMLElement {
  const percent = Math.min(100, Math.floor((room.used / room.limit) * 100));
  const bar = el('progress', { attrs: { max: 100, value: percent, 'aria-label': name } });
  return el('div', { class: isEnding(room) ? 'space ending' : 'space' },
    el('p', { class: 'space-name' }, el('strong', { text: name }), el('span', { text: t.org.admin.percent(percent) })), bar, el('p', { class: 'hint', text }));
}
