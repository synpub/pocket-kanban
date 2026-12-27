import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { addChecklist, checklistsOf, checksOf, moveCheck } from '../../board/details';
import { cleanLine } from '../../board/text';
import { t } from '../../i18n';
import { LIMITS } from '../../model/limits';
import type { BoardState, Card } from '../../model/types';
import { el, mayFocus } from '../dom';
import { countBefore, DropLine } from '../drag';
import { KeyedList } from '../keyed';
import { UNSAVED } from '../language-change';
import { onlyToEdit, textButton } from '../parts';
import { ChecklistView, type ChecklistContent } from './checklist';
import { sectionBox, type CardContext, type Section } from './section';

/** All the checklists of the card, and a form to add one. */
export class Checklists implements Section {
  readonly element: HTMLElement;
  readonly #card: CardContext;
  readonly #views = new Map<string, ChecklistView>();
  readonly #list: KeyedList<ChecklistContent>;
  readonly #opener = onlyToEdit(textButton(t.checklists.add, () => this.#open(true), 'small'));
  readonly #name: HTMLInputElement;
  readonly #form: HTMLFormElement;
  readonly #stop: () => void;

  constructor(card: CardContext) {
    this.#card = card;
    this.#name = el('input', { attrs: { type: 'text', maxlength: LIMITS.name, autocomplete: 'off', 'aria-label': t.checklists.newName, ...UNSAVED } });
    this.#form = el('form', {
      class: 'row', attrs: { hidden: true },
      on: {
        submit: (event) => { event.preventDefault(); void this.#add(); },
        keydown: (event) => {
          if (event.key !== 'Escape' || event.isComposing) return;
          event.preventDefault();
          this.#open(false);
        },
      },
    }, this.#name, el('button', { class: 'button primary', text: t.buttons.add, attrs: { type: 'submit' } }), textButton(t.buttons.cancel, () => this.#open(false)));
    this.#list = new KeyedList(el('div', { class: 'checklists' }), (list) => {
      const view = new ChecklistView(card, list);
      this.#views.set(list.id, view);
      return view;
    }, () => this.#opener);
    this.element = sectionBox(t.checklists.title, [this.#opener], this.#form, this.#list.element);
    this.#stop = this.#followDrags();
  }

  update(_: BoardState, card: Card): void {
    const lists = checklistsOf(card);
    this.#list.render(lists.map((list) => ({ ...list, checks: checksOf(card, list.id) })));
    for (const id of this.#views.keys()) if (!lists.some((list) => list.id === id)) this.#views.delete(id);
  }

  flush(): void {
    for (const view of this.#views.values()) view.flush();
  }

  destroy(): void {
    this.#stop();
    this.#list.destroy();
  }

  #open(open: boolean): void {
    this.#show(open);
    if (!open) return this.#opener.focus();
    this.#name.value = t.checklists.initial;
    this.#name.select();
  }

  #show(form: boolean): void {
    this.#form.hidden = !form;
    this.#opener.hidden = form;
  }

  async #add(): Promise<void> {
    const name = cleanLine(this.#name.value);
    if (!name || this.#form.hidden) return;
    // At once, so that pressing Enter again does not add another one.
    this.#show(false);
    let id = '';
    const saved = await this.#card.change((state) => {
      const added = addChecklist(state, this.#card.id, name);
      id = added.id;
      return added.ops;
    });
    if (!saved) this.#show(true);
    if (mayFocus(this.element)) (saved ? this.#views.get(id) : this.#name)?.focus();
  }

  #followDrags(): () => void {
    const line = new DropLine();
    const target = (list: string, id: string, y: number): { index: number; before: Element | undefined; element: Element } => {
      const element = this.element.querySelector(`[data-list="${list}"] .checks`)!;
      const others = [...element.querySelectorAll<HTMLElement>('[data-check]')].filter((check) => check.dataset.check !== id);
      const index = countBefore(others, (box) => box.top + box.height / 2 < y);
      return { index, before: others[index], element };
    };
    return monitorForElements({
      canMonitor: ({ source }) => source.data.kind === 'check',
      onDrag: ({ source, location: { current } }) => {
        const over = current.dropTargets[0]?.data.list;
        if (!over) return line.remove();
        const { element, before } = target(String(over), String(source.data.id), current.input.clientY);
        line.showAbove(element, before);
      },
      onDrop: ({ source, location: { current } }) => {
        line.remove();
        const over = current.dropTargets[0]?.data.list;
        if (!over) return;
        const [list, id] = [String(over), String(source.data.id)];
        const { index } = target(list, id, current.input.clientY);
        // Its text may be changing: saved before its field goes away.
        this.flush();
        void this.#card.change((state) => moveCheck(state, this.#card.id, id, list, index));
      },
    });
  }
}
