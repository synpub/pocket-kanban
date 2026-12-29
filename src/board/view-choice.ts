import * as v from 'valibot';

/** How the tab shows a board. */
const ViewChoiceSchema = v.strictObject({
  /** Null for the columns. */
  whiteboard: v.nullable(v.string()),
  /** Instead of the columns. */
  forecast: v.optional(v.boolean(), false),
  /** Whether the lines of the dependencies are shown. */
  lines: v.boolean(),
});
export type ViewChoice = v.InferOutput<typeof ViewChoiceSchema>;

export const FIRST_VIEW: ViewChoice = { whiteboard: null, forecast: false, lines: false };

const ForecastChoiceSchema = v.strictObject({
  scale: v.picklist(['hours', 'days', 'weeks']),
  /** The people whose cards are together on one row. The one with no name is nobody. */
  closed: v.array(v.string()),
});
export type ForecastChoice = v.InferOutput<typeof ForecastChoiceSchema>;
export type Scale = ForecastChoice['scale'];

export const FIRST_FORECAST: ForecastChoice = { scale: 'days', closed: [] };

const viewKey = (board: string): string => `pocket-kanban:view:${board}`;
const forecastKey = (board: string): string => `pocket-kanban:forecast:${board}`;

/** As the filters, it belongs to the tab: it is still there after a reload, and the others do not see it. */
function read<T>(key: string, schema: v.GenericSchema<unknown, T>, first: T): T {
  try {
    const result = v.safeParse(schema, JSON.parse(sessionStorage.getItem(key) ?? 'null'));
    return result.success ? result.output : first;
  } catch {
    return first;
  }
}

export const savedView = (board: string): ViewChoice => read(viewKey(board), ViewChoiceSchema, FIRST_VIEW);
export const saveView = (board: string, view: ViewChoice): void => write(viewKey(board), view);
export const savedForecast = (board: string): ForecastChoice => read(forecastKey(board), ForecastChoiceSchema, FIRST_FORECAST);
export const saveForecast = (board: string, choice: ForecastChoice): void => write(forecastKey(board), choice);

function write(key: string, choice: ViewChoice | ForecastChoice): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(choice));
  } catch (error) {
    // It still works until the page is reloaded.
    console.warn('[Pocket Kanban]', error);
  }
}
