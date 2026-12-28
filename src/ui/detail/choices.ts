import { addLabel, addPerson } from '../../board/details';
import { t } from '../../i18n';
import { isUser, type Op } from '../../model/schema';
import type { BoardState, Card } from '../../model/types';
import { el } from '../dom';
import { personName } from '../names';
import { labelChip, onlyToEdit, textButton } from '../parts';
import { Assignees } from './assignees';
import { Picker, type Choice } from './picker';
import { sectionBox, type CardContext, type Section } from './section';

/** What is on the card. */
interface Chosen {
  readonly element: HTMLElement;
  update(state: BoardState, card: Card): void;
  destroy?(): void;
}

/** What is on the card, with a button to open the list to choose from. */
class ChoiceSection implements Section {
  readonly element: HTMLElement;
  readonly #none: HTMLElement;

  constructor(
    readonly words: Readonly<Record<'title' | 'edit' | 'done' | 'none', string>>, readonly picker: Picker,
    readonly chosen: Chosen, readonly choices: (state: BoardState, card: Card) => readonly Choice[],
  ) {
    const show = (open: boolean): void => {
      picker.element.hidden = !open;
      button.textContent = open ? t.buttons.done : t.buttons.edit;
      button.setAttribute('aria-expanded', String(open));
      button.setAttribute('aria-label', open ? words.done : words.edit);
      if (open) picker.focus();
    };
    const button = textButton(t.buttons.edit, () => show(button.getAttribute('aria-expanded') !== 'true'), 'small');
    show(false);
    onlyToEdit(button);
    this.#none = el('span', { class: 'none', text: words.none });
    this.element = sectionBox(words.title, [button], this.#none, chosen.element, picker.element);
  }

  update(state: BoardState, card: Card): void {
    this.chosen.update(state, card);
    this.#none.hidden = this.chosen.element.childElementCount > 0;
    this.chosen.element.hidden = !this.#none.hidden;
    this.picker.update(this.choices(state, card));
  }

  destroy(): void {
    this.chosen.destroy?.();
  }
}

const count = (state: BoardState, on: (card: Card) => boolean): number => Object.values(state.cards).filter(on).length;

async function removeWithUndo(card: CardContext, op: Op, name: string): Promise<boolean> {
  const removed = await card.change(() => [op]);
  if (removed) card.offerUndo(t.picker.deleted(name));
  return removed;
}

function chosenLabels(): Chosen {
  const element = el('div', { class: 'chosen' });
  return { element, update: ({ labels }, card) => element.replaceChildren(...card.labels.map((id) => labelChip(labels[id]!))) };
}

export const labelsSection = (card: CardContext): Section => new ChoiceSection(t.labels, new Picker({
  noun: 'label',
  toggle: (label, on) => card.change(() => [{ t: 'card.label', id: card.id, label, on }]),
  add: (name, color) => card.change(() => addLabel(card.id, name, color)),
  change: (id, name, color) => card.change(() => [{ t: 'label.set', id, name, color }]),
  remove: (id, name) => removeWithUndo(card, { t: 'label.remove', id }, name),
}), chosenLabels(), (state, { labels }) => Object.values(state.labels).map((label) => ({
  ...label, on: labels.includes(label.id), used: count(state, (other) => other.labels.includes(label.id)),
})));

export const peopleSection = (card: CardContext): Section => new ChoiceSection(t.people, new Picker({
  noun: 'person',
  toggle: (person, on) => card.change(() => [{ t: 'card.assign', id: card.id, person, on }]),
  add: (name) => card.change((state) => addPerson(state, card.id, name)),
  change: (id, name) => card.change(() => [{ t: 'person.set', id, name }]),
  remove: (id, name) => removeWithUndo(card, { t: 'person.remove', id }, name),
  // On a shared board people are those who use it: a name typed by hand would be nobody.
  closed: card.me !== null,
}), new Assignees(card), (state, { people }) =>
  // Who left stays only where they already are.
  Object.values(state.people).filter(({ id, erased }) => !erased || people.includes(id)).map((person) => ({ person, id: person.id })).map(({ person, id }) => ({
    id, name: personName(person), fixed: isUser(id), on: people.includes(id), used: count(state, (other) => other.people.includes(id)),
  })));
