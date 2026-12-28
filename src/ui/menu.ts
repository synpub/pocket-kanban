import { el } from './dom';
import { icon, type IconName } from './icons';

export type MenuItem =
  | 'separator'
  /** Some items under a title. */
  | { readonly group: string; readonly items: readonly MenuItem[] }
  | {
    readonly label: string;
    readonly run: () => void;
    readonly icon?: IconName;
    readonly disabled?: boolean;
    /** Shows whether the item is on. */
    readonly checked?: boolean;
    /** The item is one of a group where only one is on. */
    readonly radio?: boolean;
    readonly danger?: boolean;
  };

const marks = (name: IconName | undefined): readonly SVGSVGElement[] => (name ? [icon(name)] : []);

function itemView(item: MenuItem, close: () => void): HTMLElement {
  if (item === 'separator') return el('hr', { attrs: { role: 'separator' } });
  if ('group' in item) {
    return el('div', { class: 'menu-group', attrs: { role: 'group', 'aria-label': item.group } }, el('p', { text: item.group, attrs: { 'aria-hidden': 'true' } }), ...item.items.map((one) => itemView(one, close)));
  }
  const { label, run, icon: name, disabled = false, checked, radio = false, danger = false } = item;
  const role = checked === undefined ? 'menuitem' : radio ? 'menuitemradio' : 'menuitemcheckbox';
  return el('button', {
    class: danger ? 'danger' : '',
    attrs: { type: 'button', role, disabled, tabindex: -1, ...(checked === undefined ? {} : { 'aria-checked': String(checked) }) },
    on: { click: () => { close(); run(); } },
  }, el('span', { class: 'menu-mark' }, ...marks(checked ? 'check' : name)), el('span', { class: 'menu-name', text: label }));
}

/** The last one opened by each button. */
const menus = new WeakMap<HTMLElement, HTMLElement>();

/** Opens a menu under a button. Closing it gives the focus back to the button. */
export function openMenu(anchor: HTMLElement, label: string, items: readonly MenuItem[]): void {
  const menu = el('div', { class: 'menu', attrs: { role: 'menu', popover: 'auto', 'aria-label': label } });
  const close = (): void => menu.hidePopover();
  menu.append(...items.map((item) => itemView(item, close)));
  const choices = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];

  menu.addEventListener('keydown', (event) => {
    const at = choices.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (event.key === 'Tab') close();
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    choices.at(to % choices.length)?.focus();
  });
  menu.addEventListener('toggle', (event) => {
    if ((event as ToggleEvent).newState === 'open') return;
    // This comes late: the button may have opened another one.
    if (menus.get(anchor) === menu) anchor.setAttribute('aria-expanded', 'false');
    menu.remove();
  });

  // Next to its button for assistive technology; the header of a column would make it draggable.
  (anchor.closest('section, .top, dialog') ?? document.body).append(menu);
  menus.set(anchor, menu);
  menu.showPopover();
  anchor.setAttribute('aria-expanded', 'true');
  const from = anchor.getBoundingClientRect();
  const size = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(from.left, innerWidth - size.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(from.bottom + 6, innerHeight - size.height - 8))}px`;
  choices[0]?.focus();
}
