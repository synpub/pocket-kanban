import type { Drafts } from '../../board/drafts';
import type { Op } from '../../model/schema';
import type { BoardState, Card } from '../../model/types';
import type { PreparedFile } from '../../storage/blobs';
import type { ToastAction } from '../messages';
import { el } from '../dom';
import type { HistorySource } from '../history-list';

/** What the parts of the panel can do to the card. */
export interface CardContext extends HistorySource {
  readonly id: string;
  /** What is being typed in the card. */
  readonly drafts: Drafts;
  /** Tells whether the change was saved. If not, the user has already been told why. */
  change(make: (state: BoardState) => readonly Op[], files?: readonly PreparedFile[]): Promise<boolean>;
  /** The content of a file. Null if it is gone. */
  file(sha: string): Promise<Blob | null>;
  /** The IDs of who can be mentioned. Only on a shared board. */
  people?(): Promise<readonly string[]>;
  /** Closes this card, and opens another one. */
  openOther(id: string): void;
  /** Only for screen readers. */
  say(text: string): void;
  show(text: string, action?: ToastAction): void;
  /** Says what has just been done, with a button to undo it. `before` runs when it is undone, before the card shows it. */
  offerUndo(text: string, before?: () => void): void;
  /** Shows words of the user that have no place any more, until the user closes the message. */
  keep(why: string, words: readonly string[]): void;
}

/** A part of the panel, about some of the fields of the card. */
export interface Section {
  readonly element: HTMLElement;
  update(state: BoardState, card: Card): void;
  /** Saves what is being typed. */
  flush?(): void;
  destroy?(): void;
}

export const sectionBox = (name: string, tools: readonly Node[], ...body: readonly Node[]): HTMLElement =>
  el('section', { class: 'part', attrs: { 'aria-label': name } }, el('div', { class: 'part-head' }, el('h2', { text: name }), ...tools), ...body);
