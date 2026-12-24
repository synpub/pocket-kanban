import { formatMoment } from '../../board/dates';
import { FIELD, type Drafts } from '../../board/drafts';
import { LIMITS } from '../../model/limits';
import { columnsOf } from '../../model/select';
import type { BoardState, Card } from '../../model/types';
import { el } from '../dom';
import { iconButton } from '../parts';
import { Checklists } from './checklists';
import { labelsSection, peopleSection } from './choices';
import { ColumnChoice } from './column-choice';
import { Comments } from './comments';
import { Description } from './description';
import { Due } from './due';
import { Files } from './files';
import type { CardContext, Section } from './section';
import { TextField } from './text-field';

export interface PanelEvents {
  readonly onMove: (col: string) => void;
  /** The panel is still open. */
  readonly onArchive: () => void;
  /** `gone` if the card is no longer on the board. */
  readonly onClose: (gone: boolean) => void;
}

/** The card in full, over the board. */
export class CardPanel {
  readonly dialog: HTMLDialogElement;
  readonly drafts: Drafts;
  readonly #id: string;
  readonly #title: TextField;
  readonly #column: ColumnChoice;
  readonly #created = el('p', { class: 'hint' });
  readonly #sections: readonly Section[];
  #shown = false;
  #gone = false;

  constructor(context: CardContext, events: PanelEvents) {
    this.#id = context.id;
    this.drafts = context.drafts;
    this.#title = new TextField({
      label: 'Title', maxLength: LIMITS.title, drafts: context.drafts, field: FIELD.title,
      save: (title) => context.change(() => [{ t: 'card.set', id: context.id, title }]),
      onEnter: () => this.#title.area.blur(),
    });
    this.#title.area.classList.add('title');
    this.#column = new ColumnChoice(events.onMove);
    const files = new Files(context);
    this.#sections = [
      new Due(context), labelsSection(context), peopleSection(context), new Description(context), new Checklists(context), files, new Comments(context),
    ];
    const close = iconButton('close', 'Close', () => this.close());
    const archive = iconButton('archive', 'Archive', () => events.onArchive());
    close.autofocus = true;
    this.dialog = el('dialog', { class: 'panel' },
      el('div', { class: 'panel-body' },
        el('header', { class: 'panel-head' }, this.#title.area, archive, close),
        el('div', { class: 'row panel-place' }, this.#column.element),
        ...this.#sections.map((section) => section.element), this.#created));
    this.#listen(files, events);
  }

  open(state: BoardState): void {
    const card = state.cards[this.#id]!;
    this.#created.textContent = `Created ${formatMoment(card.createdAt)}`;
    this.#render(state, card);
    document.body.append(this.dialog);
    this.dialog.showModal();
    this.#shown = true;
  }

  /** Saves everything, then closes. */
  close(): void {
    this.flush();
    this.dialog.close();
  }

  flush(): void {
    this.#title.flush();
    for (const section of this.#sections) section.flush?.();
  }

  update(state: BoardState): void {
    // It says that it is closed a little later: by now the board may be another one.
    if (!this.#shown || !this.dialog.open) return;
    const card = state.cards[this.#id];
    if (card && !card.archived && !state.cols[card.col]!.archived) return this.#render(state, card);
    this.#gone = true;
    // An archived card can still be changed, a deleted one cannot.
    if (card) this.flush();
    this.dialog.close();
  }

  #render(state: BoardState, card: Card): void {
    this.dialog.setAttribute('aria-label', card.title);
    this.#title.update(card.title);
    this.#column.update(columnsOf(state), card.col);
    for (const section of this.#sections) section.update(state, card);
  }

  #listen(files: Files, events: PanelEvents): void {
    const { dialog } = this;
    let pressedOutside = false;
    // Selecting text and letting go outside must not close it.
    dialog.addEventListener('pointerdown', (event) => { pressedOutside = event.target === dialog; });
    dialog.addEventListener('click', (event) => {
      // The second click of a double one on the card that opened it is not for this.
      if (pressedOutside && event.target === dialog && event.detail < 2) this.close();
    });
    dialog.addEventListener('cancel', (event) => { if (event.target === dialog) this.flush(); });
    dialog.addEventListener('close', (event) => {
      // A dialog opened on top of this one says so here too.
      if (event.target !== dialog) return;
      for (const section of this.#sections) section.destroy?.();
      dialog.remove();
      events.onClose(this.#gone);
    });
    dialog.addEventListener('paste', (event) => files.onPaste(event));
    const mark = (event: DragEvent): void => { dialog.classList.toggle('dropping', event.type === 'dragover' && !!event.dataTransfer?.types.includes('Files')); };
    dialog.addEventListener('dragover', (event) => {
      mark(event);
      if (event.dataTransfer?.types.includes('Files')) event.dataTransfer.dropEffect = 'copy';
    });
    dialog.addEventListener('dragleave', mark);
    dialog.addEventListener('drop', (event) => {
      mark(event);
      const dropped = [...event.dataTransfer?.files ?? []];
      if (dropped.length) void files.add(dropped);
    });
  }
}
