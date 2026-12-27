import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { addCheck, nudgeCheck, removeCheck, removeChecklist } from '../../board/details';
import { FIELD } from '../../board/drafts';
import { cleanLine } from '../../board/text';
import { t } from '../../i18n';
import { LIMITS } from '../../model/limits';
import type { Op } from '../../model/schema';
import type { BoardState, Check, Checklist } from '../../model/types';
import { confirmRemoval } from '../dialogs';
import { EDITS, isReading } from '../access';
import { el, mayFocus } from '../dom';
import { KeyedList, type ItemView } from '../keyed';
import { iconButton, onlyToEdit } from '../parts';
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
  readonly #bar = el('progress', { attrs: { 'aria-label': t.checklists.progress } });
  readonly #remove = onlyToEdit(iconButton('close', '', () => void this.#onRemove()));
  readonly #list: KeyedList<Check>;
  readonly #fields = new Map<string, TextField>();
  readonly #adder: HTMLInputElement;
  readonly #stop: () => void;

  constructor(card: CardContext, { id }: Checklist) {
    this.#card = card;
    this.#id = id;
    this.#name = new TextField({
      label: t.checklists.name, maxLength: LIMITS.name, drafts: card.drafts, field: FIELD.checklist(id),
      save: (name) => card.change(() => [{ t: 'list.set', card: card.id, id, name }]), onEnter: () => this.focus(),
    });
    this.#name.area.classList.add('list-name');
    this.#adder = el('input', {
      attrs: { type: 'text', maxlength: LIMITS.checklistText, autocomplete: 'off', placeholder: t.checklists.addItem, 'aria-label': t.checklists.addItem },
      on: { input: () => this.#keepNew() },
    });
    this.#adder.value = card.drafts.get(FIELD.newCheck(id))?.text ?? '';
    this.#list = new KeyedList(el('ul', { class: 'checks' }), (check) => this.#checkView(check), () => this.#adder);
    this.element = el('section', { class: 'checklist' },
      el('div', { class: 'checklist-head' }, this.#name.area, this.#progress, this.#remove), this.#bar, this.#list.element,
      el('form', { class: 'row', attrs: EDITS, on: { submit: (event) => { event.preventDefault(); void this.#add(); } } }, this.#adder,
        el('button', { class: 'button', text: t.buttons.add, attrs: { type: 'submit' } })));
    this.element.dataset.list = id;
    this.#stop = dropTargetForElements({ element: this.element, getData: () => ({ list: id }), canDrop: ({ source }) => source.data.kind === 'check' });
  }

  update({ name, checks }: ChecklistContent): void {
    const done = checks.filter((check) => check.done).length;
    this.element.setAttribute('aria-label', name);
    this.#name.update(name);
    this.#remove.setAttribute('aria-label', t.checklists.removeNamed(name));
    this.#remove.title = t.checklists.remove;
    this.#progress.textContent = checks.length ? t.checklists.done(done, checks.length) : '';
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
    else if (this.#adder.value) this.#card.keep(t.checklists.notAdded, [typed]);
    else this.#adder.value = typed;
    this.#keepNew();
  }

  #checkView({ id }: Check): ItemView<Check> {
    const card = this.#card;
    const set = (change: { text: string } | { done: boolean }): Promise<boolean> => card.change(() => [{ t: 'check.set', card: card.id, id, ...change }]);
    const box = el('input', {
      attrs: { type: 'checkbox', disabled: isReading() }, on: { change: () => void set({ done: box.checked }).then((saved) => { if (!saved) box.checked = !box.checked; }) },
    });
    const field = new TextField({
      label: t.checklists.item, maxLength: LIMITS.checklistText, drafts: card.drafts, field: FIELD.check(id),
      save: (text) => set({ text }), onEnter: () => this.focus(),
    });
    const handle = onlyToEdit(iconButton('grip', '', () => undefined));
    handle.addEventListener('keydown', (event) => this.#onHandleKey(event, id));
    const remove = onlyToEdit(iconButton('close', '', () => void this.#onRemoveCheck(id)));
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
        handle.setAttribute('aria-label', t.moveWithArrows(text));
        handle.title = t.dragHandle;
        remove.setAttribute('aria-label', t.removeIt(text));
        remove.title = t.buttons.remove;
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
    if (!await confirmRemoval(t.checklists.removeItem, t.checklists.removeItemText(text ?? ''), t.buttons.remove)) return;
    this.#card.drafts.set(FIELD.check(id), null);
    await this.#removeWithUndo((state) => removeCheck(state, this.#card.id, id), t.checklists.itemRemoved(text ?? ''));
  }

  async #onRemove(): Promise<void> {
    const name = this.#name.area.value;
    const items = this.#fields.size ? t.checklists.withItems(this.#fields.size) : t.checklists.noItems;
    if (!await confirmRemoval(t.checklists.removeQuestion(name), items, t.buttons.remove)) return;
    const { drafts } = this.#card;
    const unsent = drafts.get(FIELD.newCheck(this.#id));
    // Before the change, which would show them as lost.
    const kept = [FIELD.checklist(this.#id), FIELD.newCheck(this.#id), ...[...this.#fields.keys()].map(FIELD.check)].map((field) => [field, drafts.get(field)] as const);
    for (const [field] of kept) drafts.set(field, null);
    const removed = await this.#removeWithUndo((state) => removeChecklist(state, this.#card.id, this.#id), t.checklists.removed(name),
      () => drafts.set(FIELD.newCheck(this.#id), unsent));
    if (!removed) for (const [field, draft] of kept) if (draft) drafts.set(field, draft);
  }

  async #removeWithUndo(make: (state: BoardState) => readonly Op[], text: string, onUndo?: () => void): Promise<boolean> {
    let removed = false;
    const saved = await this.#card.change((state) => { const ops = make(state); removed = ops.length > 0; return ops; });
    if (saved && removed) this.#card.offerUndo(text, onUndo);
    return saved;
  }
}
