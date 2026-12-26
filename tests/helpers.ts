import type { Op } from '../src/model/schema';
import { emptyState } from '../src/model/state';
import type { BoardState, OpContext } from '../src/model/types';
import { tryApply, type Rejection } from '../src/reducer';

/** A readable ID of the right length: id('todo') → 'todo00000000'. */
export const id = (name: string): string => name.padEnd(12, '0');
export const BOARD = 'board00000000000';
export const SHA = 'a'.repeat(64);
/** Two people with an account on a server. */
export const USER = 'u:user00000001';
export const USER2 = 'u:user00000002';

export const ctx = (over: Partial<OpContext> = {}): OpContext => ({ author: null, at: 1000, ...over });

export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** Applies ops that must all be valid. */
export function run(state: BoardState, ops: readonly Op[], context = ctx()): BoardState {
  return ops.reduce((current, op) => {
    const result = tryApply(deepFreeze(current), op, context);
    if (!result.ok) throw new Error(`${op.t}: ${result.reason}`);
    return result.state;
  }, state);
}

export function rejection(state: BoardState, op: unknown, context = ctx()): Rejection | null {
  const result = tryApply(deepFreeze(state), op, context);
  if (!result.ok && result.state !== state) throw new Error('a rejected op changed the state');
  return result.ok ? null : result.reason;
}

/** Two columns, a card with one of everything, a label and two people. */
export const sample = (): BoardState => run(emptyState(BOARD), [
  { t: 'board.set', name: 'Work' },
  { t: 'col.add', id: id('todo'), name: 'To do', pos: 'a0' },
  { t: 'col.add', id: id('done'), name: 'Done', pos: 'a1', done: true },
  { t: 'label.add', id: id('bug'), name: 'Bug', color: 'red' },
  { t: 'person.add', id: id('anna'), name: 'Anna' },
  { t: 'person.add', id: id('luca'), name: 'Luca' },
  { t: 'card.add', id: id('card'), col: id('todo'), pos: 'a0', title: 'Fix login', desc: 'Steps', due: '2026-12-31' },
  { t: 'card.label', id: id('card'), label: id('bug'), on: true },
  { t: 'card.assign', id: id('card'), person: id('anna'), on: true },
  { t: 'list.add', card: id('card'), id: id('list'), name: 'Plan', pos: 'a0' },
  { t: 'check.add', card: id('card'), list: id('list'), id: id('step'), text: 'Write a test', pos: 'a0' },
  { t: 'comment.add', card: id('card'), id: id('note'), text: 'See this, Luca', mentions: [id('luca')] },
  { t: 'file.add', card: id('card'), id: id('shot'), name: 'shot.png', mime: 'image/png', size: 10, sha: SHA },
]);

export function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; }, key: (n) => [...map.keys()][n] ?? null, clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value), removeItem: (key) => void map.delete(key),
  };
}
