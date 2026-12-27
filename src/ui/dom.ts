export type Listeners = { readonly [E in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[E]) => void };

interface Props {
  readonly class?: string;
  readonly text?: string;
  /** `true` adds an attribute without a value, `false` leaves it out. */
  readonly attrs?: Readonly<Record<string, string | number | boolean>>;
  readonly on?: Listeners;
}

/** Text only ever goes in as text, never as HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Props = {}, ...children: readonly (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props.class) element.className = props.class;
  if (props.text !== undefined) element.textContent = props.text;
  for (const [name, value] of Object.entries(props.attrs ?? {})) {
    if (value !== false) element.setAttribute(name, value === true ? '' : String(value));
  }
  for (const [type, listener] of Object.entries(props.on ?? {})) element.addEventListener(type, listener as EventListener);
  element.append(...children);
  return element;
}

/** Unlike `insertBefore`, keeps focus, scroll, open menus and text being composed. */
function move(parent: Element, child: Element, before: Element | null): void {
  // The web app is used also in browsers that do not have it yet.
  if (child.isConnected && parent.isConnected && 'moveBefore' in parent) parent.moveBefore(child, before);
  else parent.insertBefore(child, before);
}

/** Takes in the elements that are now elsewhere on the page, before anybody removes them from there. */
export function adopt(parent: Element, wanted: readonly Element[]): void {
  for (const child of wanted) if (child.parentElement !== parent) move(parent, child, null);
}

/** Makes `wanted` the children of `parent`, touching only what differs. */
export function reconcile(parent: Element, wanted: readonly Element[]): void {
  const keep = new Set(wanted);
  for (const child of [...parent.children]) if (!keep.has(child)) child.remove();
  let next = parent.firstElementChild;
  for (const child of wanted) {
    if (child !== next && next && next.nextElementSibling === child) {
      // The one in the way has gone further down: moving it is less work than moving all the others.
      const passed: Element = next;
      next = child;
      move(parent, passed, null);
    }
    if (child === next) next = next.nextElementSibling;
    else move(parent, child, next);
  }
}

export const isTyping = (target: EventTarget | null): boolean =>
  (target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'radio')
  || target instanceof HTMLTextAreaElement
  || (target instanceof HTMLElement && target.isContentEditable);

/** Closes a dialog with a click outside of it. Selecting text and letting go outside must not close it. */
export function closeFromOutside(dialog: HTMLDialogElement, close: () => void): void {
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (event) => { pressedOutside = event.target === dialog; });
  dialog.addEventListener('click', (event) => {
    // The second click of a double one on what opened it is not for this.
    if (pressedOutside && event.target === dialog && event.detail < 2) close();
  });
}

let pressing = false;
addEventListener('pointerdown', () => { pressing = true; }, true);
for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, () => { pressing = false; }, true);

/** Now, or as soon as the button of the mouse is up and its click has arrived. */
export function afterPress(run: () => void): void {
  if (!pressing) return run();
  const stop = new AbortController();
  const later = (): void => { stop.abort(); setTimeout(run); };
  for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, later, { signal: stop.signal });
}

/** Whether `box` may take the focus after a wait: not if the user has gone on to something else. */
export const mayFocus = (box: Element): boolean => {
  const { activeElement } = document;
  return !activeElement || activeElement === document.body || activeElement instanceof HTMLDialogElement || box.contains(activeElement);
};
