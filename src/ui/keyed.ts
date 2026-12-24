import { reconcile } from './dom';

export interface ItemView<T> {
  readonly element: HTMLElement;
  update(item: T): void;
  destroy?(): void;
}

/** A list that keeps the element of each item, with its focus and what is being typed in it. */
export class KeyedList<T extends { readonly id: string }> {
  readonly #views = new Map<string, ItemView<T>>();

  /** `fallback` gets the focus when the item that had it is removed. */
  constructor(readonly element: HTMLElement, readonly create: (item: T) => ItemView<T>, readonly fallback: () => { focus(): void }) {}

  render(items: readonly T[]): void {
    const focused = this.element.contains(document.activeElement) ? document.activeElement : null;
    // First of all, so that a field knows that it is going away, and not only losing the focus.
    const kept = new Set(items.map(({ id }) => id));
    for (const [id, view] of this.#views) {
      if (kept.has(id)) continue;
      view.destroy?.();
      this.#views.delete(id);
    }
    reconcile(this.element, items.map((item) => {
      const view = this.#views.get(item.id) ?? this.create(item);
      this.#views.set(item.id, view);
      view.update(item);
      return view.element;
    }));
    // A list inside this one may have already taken care of it.
    if (focused && !focused.isConnected && !this.element.contains(document.activeElement)) this.fallback().focus();
  }

  destroy(): void {
    for (const view of this.#views.values()) view.destroy?.();
    this.#views.clear();
  }
}
