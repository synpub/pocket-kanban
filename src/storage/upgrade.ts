import type { LoggedOp } from '../history/entry';
import { cardOf } from '../history/names';
import type { BoardState } from '../model/types';
import type { SavedState } from './db';

type Data = Readonly<Record<string, unknown>>;
interface OldState { readonly cards: Readonly<Record<string, Data>> }

/**
 * Version 2: a card has any number of named checklists, instead of one without a name. The one it
 * had takes the ID of the card, so that the saved board and the log agree on it.
 */
export function splitChecklist<T extends { readonly state: unknown }>(saved: T): T {
  const state = saved.state as OldState;
  const cards = Object.entries(state.cards).map(([id, { checklist, ...card }]) => {
    if (!Array.isArray(checklist)) return [id, state.cards[id]] as const;
    const items = checklist as readonly Data[];
    return [id, {
      ...card, checklists: items.length ? [{ id, name: 'Checklist', pos: 'a0' }] : [], checks: items.map((item) => ({ ...item, list: id })),
    }] as const;
  });
  return { ...saved, state: { ...state, cards: Object.fromEntries(cards) } };
}

export function nameChecklist<T extends { readonly op: unknown }>(logged: T): T {
  const op = logged.op as Data;
  return op.t === 'check.add' && !op.list ? { ...logged, op: { ...op, list: op.card } } : logged;
}

/** Version 3: comments can come back, and there is something to undo. */
export function keepDeletedComments(saved: SavedState): SavedState {
  const cards = Object.entries(saved.state.cards).map(([id, card]) => [id, { ...card, deletedComments: [] }] as const);
  return { ...saved, undo: null, redo: null, state: { ...saved.state, cards: Object.fromEntries(cards) } };
}

/** Version 4: a board can have its own color. */
export const withColor = (saved: SavedState): SavedState => ({ ...saved, state: { ...saved.state, color: saved.state.color ?? null } });

type Fields = Record<string, unknown>;
const withoutNotify = <T>(op: T): T => ((op as Fields | null)?.t === 'board.set' ? (({ notify: _, ...rest }) => rest)(op as Fields) as T : op);

/** Version 5: a board has a description, and nothing is left of the first plan for the shared ones, which was never used. */
export function readyToShare(state: BoardState): BoardState {
  const { notify: _, ...rest } = state as BoardState & { readonly notify?: unknown };
  const cards = Object.entries(state.cards).map(([id, card]) => [id, {
    ...card, files: card.files?.map((file) => (({ msg: __, ...kept }) => kept)(file as typeof file & { readonly msg?: unknown })),
  }] as const);
  return { ...rest, color: state.color ?? null, description: state.description ?? '', cards: Object.fromEntries(cards) };
}

export const opsReadyToShare = <T extends { readonly op: unknown; readonly undo: readonly unknown[] }>(logged: T): T =>
  ({ ...logged, op: withoutNotify(logged.op), undo: logged.undo.map(withoutNotify) });

/** What was done before is in the history of its card, but it cannot be undone: nobody wrote down how things were. */
export function withHistory(logged: LoggedOp): LoggedOp {
  const { op, board, seq } = logged;
  const card = op && cardOf(op);
  return {
    ...logged, undo: [], names: {}, kind: 'do', prev: null, quiet: false, cards: card ? [[board, card, seq]] : [],
    ...(op?.t === 'file.add' ? { sha: op.sha } : {}),
  };
}
