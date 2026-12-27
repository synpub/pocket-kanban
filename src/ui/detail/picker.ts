import { LOCALE, t } from '../../i18n';
import { COLORS, LIMITS } from '../../model/limits';
import type { Color } from '../../model/types';
import { confirmRemoval } from '../dialogs';
import { el, mayFocus } from '../dom';
import { cleanLine } from '../../board/text';
import { KeyedList, type ItemView } from '../keyed';
import { UNSAVED } from '../language-change';
import { iconButton, labelChip, swatch, textButton } from '../parts';

/** A label or a person of the board. */
export interface Choice {
  readonly id: string;
  readonly name: string;
  readonly color?: Color;
  /** It cannot be changed from here: it is somebody with an account. */
  readonly fixed?: boolean;
  /** On this card. */
  readonly on: boolean;
  /** On how many cards. */
  readonly used: number;
}

interface PickerOptions {
  readonly noun: 'label' | 'person';
  /** Nothing can be added: only what is already there can be chosen, or changed. */
  readonly closed?: boolean;
  readonly toggle: (id: string, on: boolean) => Promise<boolean>;
  readonly add: (name: string, color: Color) => Promise<boolean>;
  readonly change: (id: string, name: string, color: Color) => Promise<boolean>;
  readonly remove: (id: string, name: string) => Promise<boolean>;
}

/** Chooses the labels or the people of a card, and creates, renames and deletes them for the whole board. */
export class Picker {
  readonly element: HTMLElement;
  readonly #options: PickerOptions;
  readonly #list: KeyedList<Choice>;
  readonly #name: HTMLInputElement;
  readonly #colors: HTMLElement;
  readonly #form: HTMLFormElement;
  readonly #submit = el('button', { class: 'button primary', attrs: { type: 'submit' } });
  readonly #cancel = textButton(t.buttons.cancel, () => this.#edit(null));
  readonly #delete = textButton(t.buttons.delete, () => void this.#remove(), 'danger');
  #choices: readonly Choice[] = [];
  #editing: string | null = null;
  /** The user has chosen a color: it stays until the label is added. */
  #picked = false;
  #saving = false;

  constructor(options: PickerOptions) {
    const { noun } = options;
    this.#options = options;
    this.#name = el('input', { attrs: { type: 'text', maxlength: LIMITS.name, autocomplete: 'off', 'aria-label': noun === 'label' ? t.labels.name : t.people.name, ...UNSAVED } });
    this.#colors = el('div', { class: 'swatches', attrs: { role: 'radiogroup', 'aria-label': t.labels.color, hidden: noun !== 'label' } }, ...COLORS.map((color) => swatch('label-color', color, () => { this.#picked = true; })));
    this.#list = new KeyedList(el('ul', { class: 'choices' }), (choice) => this.#choiceView(choice), () => this.#name);
    this.element = el('div', { class: 'picker', attrs: { hidden: true } }, this.#list.element,
      this.#form = el('form', { on: { submit: (event) => { event.preventDefault(); void this.#save(); } } }, this.#name, this.#colors,
        el('div', { class: 'row' }, this.#submit, this.#cancel, this.#delete)));
    this.#edit(null, false);
  }

  update(choices: readonly Choice[]): void {
    this.#choices = choices.toSorted((a, b) => a.name.localeCompare(b.name, LOCALE));
    this.#list.render(this.#choices);
    if (this.#editing && !choices.some(({ id }) => id === this.#editing)) this.#edit(null, false);
    else if (!this.#editing && !this.#name.value && !this.#picked) this.#color = this.#unusedColor;
  }

  focus(): void {
    (this.#editing ? this.#name : this.#list.element.querySelector('input') ?? this.#name).focus();
  }

  get #color(): Color {
    return (this.#colors.querySelector<HTMLInputElement>(':checked')?.value ?? COLORS[0]) as Color;
  }

  set #color(color: Color) {
    this.#colors.querySelector<HTMLInputElement>(`[value=${color}]`)!.checked = true;
  }

  get #unusedColor(): Color {
    return COLORS.find((color) => !this.#choices.some((choice) => choice.color === color)) ?? COLORS[0];
  }

  #choiceView(first: Choice): ItemView<Choice> {
    const { id } = first;
    const box = el('input', {
      attrs: { type: 'checkbox' },
      on: { change: () => void this.#options.toggle(id, box.checked).then((saved) => { if (!saved) box.checked = !box.checked; }) },
    });
    const name = el('span');
    const edit = iconButton('edit', '', () => this.#edit(id));
    edit.hidden = first.fixed ?? false;
    return {
      element: el('li', {}, el('label', {}, box, name), edit),
      update: (choice) => {
        box.checked = choice.on;
        name.replaceChildren(choice.color ? labelChip({ name: choice.name, color: choice.color }) : choice.name);
        edit.title = t.picker.edit(choice.name);
        edit.setAttribute('aria-label', edit.title);
      },
    };
  }

  /** Null goes back to creating new ones. */
  #edit(id: string | null, focus = true): void {
    const choice = this.#choices.find((other) => other.id === id);
    this.#editing = choice?.id ?? null;
    this.#picked = false;
    this.#name.value = choice?.name ?? '';
    this.#name.placeholder = this.#options.noun === 'label' ? t.labels.new : t.people.new;
    this.#color = choice?.color ?? this.#unusedColor;
    this.#submit.textContent = choice ? t.buttons.save : t.buttons.add;
    this.#cancel.hidden = !choice;
    this.#delete.hidden = !choice;
    this.#form.hidden = !choice && (this.#options.closed ?? false);
    if (focus) this.focus();
  }

  async #save(): Promise<void> {
    const name = cleanLine(this.#name.value);
    if (!name || this.#saving) return;
    const id = this.#editing;
    this.#saving = true;
    const saved = await (id ? this.#options.change(id, name, this.#color) : this.#options.add(name, this.#color));
    this.#saving = false;
    // Unless the user has gone on to something else.
    if (saved && this.#editing === id && cleanLine(this.#name.value) === name) this.#edit(null, mayFocus(this.element));
  }

  async #remove(): Promise<void> {
    const choice = this.#choices.find((other) => other.id === this.#editing);
    if (!choice) return;
    const where = choice.used ? t.picker.onCards(choice.used) : t.picker.onNoCard;
    if (await confirmRemoval(t.picker.delete(choice.name), where, t.buttons.delete) && await this.#options.remove(choice.id, choice.name) && mayFocus(this.element)) this.#name.focus();
  }
}
