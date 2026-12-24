import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { addCheck, nudgeCheck, removeCheck, removeChecklist } from '../../board/details';
import { FIELD } from '../../board/drafts';
import { cleanLine } from '../../board/text';
import { LIMITS } from '../../model/limits';
import type { Check, Checklist } from '../../model/types';
import { confirmAction } from '../dialogs';
import { el, mayFocus } from '../dom';
import { KeyedList, type ItemView } from '../keyed';
import { iconButton, plural } from '../parts';
import type { CardContext } from './section';
import { TextField } from './text-field';

export interface ChecklistContent extends Checklist {
  readonly checks: readonly Check[];
}

/** One checklist, with its name and its items. */
export class ChecklistView implements ItemView<ChecklistContent> {
  readonly element: HTMLElement;
  readonly #card: CardContext;
  readonly #id: string;
  readonly #name: TextField;
  readonly #progress = el('span', { class: 'progress' });
  readonly #bar = el('progress', { attrs: { 'aria-label': 'Progress' } });
  readonly #remove = iconButton('close', '', () => void this.#onRemove());
  readonly #list: KeyedList<Check>;
  readonly #fields = new Map<string, TextField>();
  readonly #adder: HTMLInputElement;
  readonly #stop: () => void;

  constructor(card: CardContext, { id }: Checklist) {
    this.#card = card;
    this.#id = id;
    this.#name = new TextField({
      label: 'Checklist name', maxLength: LIMITS.name, drafts: card.drafts, field: FIELD.checklist(id),
      save: (name) => card.change(() => [{ t: 'list.set', card: card.id, id, name }]), onEnter: () => this.focus(),
    });
    this.#name.area.classList.add('list-name');
    this.#adder = el('input', {
      attrs: { type: 'text', maxlength: LIMITS.checklistText, autocomplete: 'off', placeholder: 'Add an item', 'aria-label': 'Add an item' },
      on: { input: () => this.#keepNew() },
    });
    this.#adder.value = card.drafts.get(FIELD.newCheck(id))?.text ?? '';
    this.#list = new KeyedList(el('ul', { class: 'checks' }), (check) => this.#checkView(check), () => this.#adder);
    this.element = el('section', { class: 'checklist' },
      el('div', { class: 'checklist-head' }, this.#name.area, this.#progress, this.#remove), this.#bar, this.#list.element,
      el('form', { class: 'row', on: { submit: (event) => { event.preventDefault(); void this.#add(); } } }, this.#adder,
        el('button', { class: 'button', text: 'Add', attrs: { type: 'submit' } })));
    this.element.dataset.list = id;
    this.#stop = dropTargetForElements({ element: this.element, getData: () => ({ list: id }), canDrop: ({ source }) => source.data.kind === 'check' });
  }

  update({ name, checks }: ChecklistContent): void {
    const done = checks.filter((check) => check.done).length;
    this.element.setAttribute('aria-label', name);
    this.#name.update(name);
    this.#remove.setAttribute('aria-label', `Remove the checklist ${name}`);
    this.#remove.title = 'Remove the checklist';
    this.#progress.textContent = checks.length ? `${done} of ${checks.length} done` : '';
    this.#bar.hidden = !checks.length;
    this.#bar.max = Math.max(1, checks.length);
    this.#bar.value = done;
    this.#list.render(checks);
  }

  focus(): void {
    this.#adder.focus();
  }

  flush(): void {
    for (const field of [this.#name, ...this.#fields.values()]) field.flush();
  }

  destroy(): void {
    this.#stop();
    this.#name.destroy();
    this.#list.destroy();
  }

  #keepNew(): void {
    const text = this.#adder.value;
    this.#card.drafts.set(FIELD.newCheck(this.#id), text.trim() ? { text, base: '' } : null);
  }

  async #add(): Promise<void> {
    const typed = this.#adder.value;
    const text = cleanLine(typed);
    if (!text) return;
    this.#adder.value = '';
    const saved = await this.#card.change((state) => addCheck(state, this.#card.id, this.#id, text));
    if (saved) this.#adder.scrollIntoView({ block: 'nearest' });
    else if (this.#adder.value) this.#card.keep('This item could not be added:', [typed]);
    else this.#adder.value = typed;
    this.#keepNew();
  }

  #checkView({ id }: Check): ItemView<Check> {
    const card = this.#card;
    const set = (change: { text: string } | { done: boolean }): Promise<boolean> => card.change(() => [{ t: 'check.set', card: card.id, id, ...change }]);
    const box = el('input', {
      attrs: { type: 'checkbox' }, on: { change: () => void set({ done: box.checked }).then((saved) => { if (!saved) box.checked = !box.checked; }) },
    });
    const field = new TextField({
      label: 'Item', maxLength: LIMITS.checklistText, drafts: card.drafts, field: FIELD.check(id),
      save: (text) => set({ text }), onEnter: () => this.focus(),
    });
    const handle = iconButton('grip', '', () => undefined);
    handle.addEventListener('keydown', (event) => this.#onHandleKey(event, id));
    const remove = iconButton('close', '', () => void this.#onRemoveCheck(id));
    const element = el('li', {}, handle, box, field.area, remove);
    element.dataset.check = id;
    this.#fields.set(id, field);
    const stop = draggable({
      element, dragHandle: handle, getInitialData: () => ({ kind: 'check', id }),
      onDragStart: () => element.classList.add('dragging'), onDrop: () => element.classList.remove('dragging'),
    });
    return {
      element,
      update: ({ text, done }) => {
        box.checked = done;
        box.setAttribute('aria-label', text);
        element.classList.toggle('ticked', done);
        field.update(text);
        handle.setAttribute('aria-label', `Move ${text}: up and down arrows`);
        handle.title = 'Drag, or press the up and down arrows';
        remove.setAttribute('aria-label', `Remove ${text}`);
        remove.title = 'Remove';
      },
      destroy: () => { stop(); field.destroy(); this.#fields.delete(id); },
    };
  }

  #onHandleKey(event: KeyboardEvent, id: string): void {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : null;
    if (!step) return;
    event.preventDefault();
    // If it moves to another checklist, its elements there are new ones.
    const root = this.element.parentElement!;
    this.#fields.get(id)?.flush();
    void this.#card.change((state) => nudgeCheck(state, this.#card.id, id, step)).then((saved) => {
      if (saved && mayFocus(root)) root.querySelector<HTMLElement>(`[data-check="${id}"] button`)?.focus();
    });
  }

  async #onRemoveCheck(id: string): Promise<void> {
    const text = this.#fields.get(id)?.area.value;
    if (!await confirmAction('Remove this item?', `“${text}” will be removed from the checklist.`, 'Remove')) return;
    this.#card.drafts.set(FIELD.check(id), null);
    await this.#removeWithUndo((state) => removeCheck(state, this.#card.id, id), `“${text}” removed`);
  }

  async #onRemove(): Promise<void> {
    const name = this.#name.area.value;
    const items = this.#fields.size ? `Its ${plural(this.#fields.size, 'item')} will be removed too.` : 'It has no items.';
    if (!await confirmAction(`Remove the checklist “${name}”?`, items, 'Remove')) return;
    const { drafts } = this.#card;
    const unsent = drafts.get(FIELD.newCheck(this.#id));
    // Before the change, which would show them as lost.
    const kept = [FIELD.checklist(this.#id), FIELD.newCheck(this.#id), ...[...this.#fields.keys()].map(FIELD.check)].map((field) => [field, drafts.get(field)] as const);
    for (const [field] of kept) drafts.set(field, null);
    const removed = await this.#removeWithUndo((state) => removeChecklist(state, this.#card.id, this.#id), `Checklist “${name}” removed`,
      () => drafts.set(FIELD.newCheck(this.#id), unsent));
    if (!removed) for (const [field, draft] of kept) if (draft) drafts.set(field, draft);
  }

  async #removeWithUndo(make: (state: Parameters<typeof removeCheck>[0]) => ReturnType<typeof removeCheck>, text: string, onUndo?: () => void): Promise<boolean> {
    const card = this.#card;
    let undo: ReturnType<typeof removeCheck> = null;
    const saved = await card.change((state) => { undo = make(state); return undo?.ops ?? []; });
    const ops = (undo as ReturnType<typeof removeCheck>)?.undo;
    if (saved && ops) card.show(text, { label: 'Undo', run: () => { onUndo?.(); void card.change(() => ops); } });
    return saved;
  }
}
