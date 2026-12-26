import type { Rights } from '../../../src/sync/ledger';
import type { FromServer } from '../../../src/sync/protocol';
import type { Piece } from '../../../src/sync/pieces';
import { rowOf, type LogRow } from '../../../src/sync/rows';
import type { Action, Stacks } from '../../../src/sync/stacks';

/** Beyond these, in batches and characters, the whole board takes less. */
const limits = [500, 1_000_000] as const;
const STACKS = 500_000;

export const welcome = { limits };

/** The last ones, which are the first to be undone, up to a reasonable size. */
function recent(actions: readonly Action[]): readonly LogRow[] {
  let left = STACKS;
  const rows: LogRow[] = [];
  for (const action of actions.toReversed()) {
    const row = rowOf(action);
    left -= JSON.stringify(row).length;
    if (left < 0) break;
    rows.unshift(row);
  }
  return rows;
}

interface WholeBoard {
  readonly generation: string;
  readonly seq: number;
  readonly rights: Rights;
  readonly stacks: Stacks;
  readonly arrived: readonly LogRow[];
  /** As they are in the database: they are neither read nor put together again here. */
  readonly pieces: readonly Piece[];
}

/** The messages that take the whole board to a client. */
export function* wholeBoard({ generation, seq, rights, stacks, arrived, pieces }: WholeBoard): Generator<string> {
  yield JSON.stringify({
    t: 'whole', generation, rights, seq, parts: pieces.length, undo: recent(stacks.undo), redo: recent(stacks.redo),
    arrived: arrived.map(({ batch, refused }) => ({ batch, ...(refused ? { refused } : {}) })),
  } satisfies FromServer);
  for (const { block, text } of pieces) yield JSON.stringify({ t: 'part', block, text } satisfies FromServer);
}
