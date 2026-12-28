import * as v from 'valibot';

/** How the tab shows a board. */
const ViewChoiceSchema = v.strictObject({
  /** Null for the columns. */
  whiteboard: v.nullable(v.string()),
  /** Whether the lines of the dependencies are shown. */
  lines: v.boolean(),
});
export type ViewChoice = v.InferOutput<typeof ViewChoiceSchema>;

export const FIRST_VIEW: ViewChoice = { whiteboard: null, lines: false };

const keyOf = (board: string): string => `pocket-kanban:view:${board}`;

/** As the filters, it belongs to the tab: it is still there after a reload, and the others do not see it. */
export function savedView(board: string): ViewChoice {
  try {
    const result = v.safeParse(ViewChoiceSchema, JSON.parse(sessionStorage.getItem(keyOf(board)) ?? 'null'));
    return result.success ? result.output : FIRST_VIEW;
  } catch {
    return FIRST_VIEW;
  }
}

export function saveView(board: string, view: ViewChoice): void {
  try {
    sessionStorage.setItem(keyOf(board), JSON.stringify(view));
  } catch (error) {
    // It still works until the page is reloaded.
    console.warn('[Pocket Kanban]', error);
  }
}
