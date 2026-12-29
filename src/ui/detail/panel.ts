import { formatMoment } from '../../board/dates';
import { FIELD, type Drafts } from '../../board/drafts';
import { t } from '../../i18n';
import { LIMITS } from '../../model/limits';
import { columnsOf, isOnBoard } from '../../model/select';
import type { BoardState, Card } from '../../model/types';
import { EDITS, isReading } from '../access';
import { closeFromOutside, el } from '../dom';
import { iconButton } from '../parts';
import type { CardSteps } from './card-steps';
import { Checklists } from './checklists';
import { labelsSection, peopleSection } from './choices';
import { CardColor } from './color';
import { ColumnChoice } from './column-choice';
import { Comments } from './comments';
import { Description } from './description';
import { Due } from './due';
import { Estimate } from './estimate';
import { Files } from './files';
import { Needs } from './needs';
import type { CardContext, Section } from './section';
import { TextField } from './text-field';
import { Timeline } from './timeline';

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
  readonly #timeline: Timeline;
  readonly #steps: CardSteps;
  #shown = false;
  #gone = false;

  constructor(context: CardContext, steps: CardSteps, events: PanelEvents) {
    this.#steps = steps;
    this.#id = context.id;
    this.drafts = context.drafts;
    this.#title = new TextField({
      label: t.detail.title, maxLength: LIMITS.title, drafts: context.drafts, field: FIELD.title,
      save: (title) => context.change(() => [{ t: 'card.set', id: context.id, title }]),
      onEnter: () => this.#title.area.blur(),
    });
    this.#title.area.classList.add('title');
    this.#column = new ColumnChoice(events.onMove);
    const files = new Files(context);
    this.#timeline = new Timeline(context);
    this.#sections = [
      new Due(context), new Estimate(context), labelsSection(context), new CardColor(context), peopleSection(context), new Needs(context), new Description(context), new Checklists(context), files, new Comments(context), this.#timeline,
    ];
    const close = iconButton('close', t.buttons.close, () => this.close());
    const archive = iconButton('archive', t.archiving.button, () => events.onArchive());
    archive.dataset.edits = EDITS['data-edits'];
    close.autofocus = true;
    this.dialog = el('dialog', { class: 'panel' },
      el('div', { class: 'panel-body' },
        el('header', { class: 'panel-head' }, steps.element, this.#title.area, archive, close),
        el('div', { class: 'row panel-place' }, this.#column.element),
        ...this.#sections.map((section) => section.element), this.#created));
    this.#listen(files, events);
  }

  open(state: BoardState): void {
    const card = state.cards[this.#id]!;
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

  /** Something that was done can be read only now. */
  onLogged(): void {
    this.#timeline.refresh();
  }

  flush(): void {
    this.#title.flush();
    for (const section of this.#sections) section.flush?.();
  }

  update(state: BoardState): void {
    // It says that it is closed a little later: by now the board may be another one.
    if (!this.#shown || !this.dialog.open) return;
    const card = state.cards[this.#id];
    if (card && isOnBoard(state, this.#id)) return this.#render(state, card);
    this.#gone = true;
    // An archived card can still be changed, a deleted one cannot.
    if (card) this.flush();
    this.dialog.close();
  }

  #render(state: BoardState, card: Card): void {
    this.dialog.setAttribute('aria-label', card.title);
    this.#created.textContent = t.detail.created(formatMoment(card.createdAt));
    this.#steps.update(state);
    this.#title.update(card.title);
    this.#column.update(columnsOf(state), card.col);
    for (const section of this.#sections) section.update(state, card);
  }

  #listen(files: Files, events: PanelEvents): void {
    const { dialog } = this;
    closeFromOutside(dialog, () => this.close());
    dialog.addEventListener('cancel', (event) => { if (event.target === dialog) this.flush(); });
    dialog.addEventListener('close', (event) => {
      // A dialog opened on top of this one says so here too.
      if (event.target !== dialog) return;
      for (const section of this.#sections) section.destroy?.();
      dialog.remove();
      events.onClose(this.#gone);
    });
    // The page itself refuses the files that nobody takes.
    if (isReading()) return;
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
