import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { moveAssignee, nudgeAssignee } from '../../board/details';
import { t } from '../../i18n';
import type { BoardState, Card, Person } from '../../model/types';
import { isReading } from '../access';
import { el, mayFocus } from '../dom';
import { DropLine } from '../drag';
import { KeyedList, type ItemView } from '../keyed';
import { personName } from '../names';
import { iconButton, onlyToEdit, personBadge } from '../parts';
import type { CardContext } from './section';

const STEPS: Readonly<Record<string, 1 | -1>> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };

/** Those a card is assigned to, in order: the first is the most responsible (F1-20). They are dragged, or moved with the arrows. */
export class Assignees {
  readonly element = el('ol', { class: 'chosen assignees' });
  readonly #card: CardContext;
  readonly #list: KeyedList<Person>;
  readonly #line = new DropLine();
  readonly #stop: () => void;
  #people: readonly Person[] = [];

  constructor(card: CardContext) {
    this.#card = card;
    this.#list = new KeyedList(this.element, (person) => this.#view(person), () => ({ focus: () => undefined }));
    this.#stop = dropTargetForElements({
      element: this.element,
      canDrop: ({ source }) => source.data.kind === 'person' && source.data.card === card.id,
      onDrag: ({ source, location }) => this.#showLine(this.#target(source.element, location.current.input).before),
      onDragLeave: () => this.#line.remove(),
      onDrop: ({ source, location }) => {
        this.#line.remove();
        const person = String(source.data.id);
        const { index } = this.#target(source.element, location.current.input);
        void this.#move((state) => moveAssignee(state, card.id, person, index), person);
      },
    });
  }

  update({ people }: BoardState, card: Card): void {
    this.#people = card.people.map((id) => people[id]!);
    this.element.classList.toggle('alone', card.people.length < 2);
    this.#list.render(this.#people);
  }

  destroy(): void {
    this.#stop();
    this.#list.destroy();
  }

  #view({ id }: Person): ItemView<Person> {
    const badge = el('span', { class: 'face' });
    const handle = onlyToEdit(iconButton('grip', '', () => undefined));
    handle.title = t.dragHandle;
    handle.addEventListener('keydown', (event) => {
      const step = STEPS[event.key];
      if (!step) return;
      event.preventDefault();
      void this.#move((state) => nudgeAssignee(state, this.#card.id, id, step), id).then(() => { if (mayFocus(this.element)) handle.focus(); });
    });
    const element = el('li', { class: 'assignee' }, handle, badge, el('span', { class: 'main', text: t.people.main }));
    const stop = draggable({
      element, dragHandle: handle, canDrag: () => !isReading(), getInitialData: () => ({ kind: 'person', id, card: this.#card.id }),
      onDragStart: () => element.classList.add('dragging'), onDrop: () => element.classList.remove('dragging'),
    });
    return {
      element,
      update: (person) => {
        badge.replaceChildren(personBadge(person), personName(person));
        handle.setAttribute('aria-label', t.moveWithArrows(personName(person)));
      },
      destroy: stop,
    };
  }

  /** They are in rows, if there are many: those before are the ones above, and those on the left in the same row. */
  #target(dragged: Element, { clientX, clientY }: { readonly clientX: number; readonly clientY: number }): { readonly index: number; readonly before: Element | undefined } {
    const others = [...this.element.querySelectorAll('.assignee')].filter((item) => item !== dragged);
    const next = others.findIndex((item) => {
      const { left, right, top, bottom } = item.getBoundingClientRect();
      return clientY < top || (clientY <= bottom && clientX < (left + right) / 2);
    });
    return { index: next < 0 ? others.length : next, before: others[next] };
  }

  #showLine(before: Element | undefined): void {
    const around = this.element.getBoundingClientRect();
    const last = [...this.element.querySelectorAll('.assignee')].at(-1);
    const box = (before ?? last)?.getBoundingClientRect();
    if (box) this.#line.show(this.element, { left: (before ? box.left - 7 : box.right + 4) - around.left, top: box.top - around.top, width: 3, height: box.height });
  }

  async #move(make: Parameters<CardContext['change']>[0], person: string): Promise<void> {
    let moved = false;
    const saved = await this.#card.change((state) => {
      const ops = make(state);
      moved = ops.length > 0;
      return ops;
    });
    const place = this.#people.findIndex(({ id }) => id === person);
    if (saved && moved && place >= 0) this.#card.say(t.people.moved(personName(this.#people[place]!), place + 1, this.#people.length));
  }
}
