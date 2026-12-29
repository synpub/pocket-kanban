import type { Spot } from '../model/types';

export type ColumnKind = { readonly done: boolean } | { readonly unplanned: boolean };

/** What the user can do to the board. The views only ask: they change when the board does. */
export interface BoardCommands {
  /** These tell whether the text was saved: if not, it goes back where it was typed. */
  addCard(col: string, title: string): Promise<boolean>;
  openCard(id: string): void;
  renameCard(id: string, title: string): Promise<boolean>;
  /** `index` counts only the other cards that are shown. */
  moveCard(id: string, col: string, index: number): void;
  /** One step from where it is by then, so that quick key presses add up. */
  nudgeCard(id: string, dx: number, dy: number): void;
  archiveCard(id: string): void;
  addColumn(name: string): Promise<boolean>;
  renameColumn(id: string, name: string): Promise<boolean>;
  /** Of completed cards, of cards that are not planned, or of neither. */
  setColumnKind(id: string, kind: ColumnKind): void;
  moveColumn(id: string, index: number): void;
  nudgeColumn(id: string, dx: number): void;
  archiveColumn(id: string): void;
  /** On a whiteboard. Null puts it back in the dock. */
  placeNote(card: string, whiteboard: string, at: Spot | null): void;
  nudgeNote(card: string, whiteboard: string, dx: number, dy: number): void;
  changeForecastRules(): void;
  /** They were being typed, and cannot be added: their column or whiteboard is `gone`, or the user has left it. */
  showLostTexts(texts: readonly string[], gone?: 'column' | 'whiteboard'): void;
}
