/** To put on what changes the board: who can only read it does not see it (F2-223). */
export const EDITS = { 'data-edits': 'yes' } as const;

let reading = false;

/** Whether the open board can only be read. */
export const isReading = (): boolean => reading;

/** The style sheet hides what has `EDITS`. */
export function setReading(next: boolean): void {
  reading = next;
  document.documentElement.dataset.access = next ? 'read' : 'edit';
}
