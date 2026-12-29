import { isCompleted } from '../model/needs';
import { cardsIn, columnsOf } from '../model/select';
import type { BoardState, Card, ForecastRules } from '../model/types';
import { WorkTime, type Moment } from './work-time';

/** A card, and when it would be done. On the line of the working time. */
export interface Planned {
  readonly card: Card;
  readonly start: number;
  readonly end: number;
  /** It has no estimate: it takes that of the board. */
  readonly guessed: boolean;
  /** Not completed, and not in the forecast: nobody knows when they will be (F1-124). */
  readonly missing: readonly Card[];
  /** The end of the work on the day when it is due. Null if it is not. */
  readonly due: number | null;
  /** How much work there is after that, up to its end. 0 if it is in time. */
  readonly late: number;
}

export interface Group {
  /** Null for the cards that are not assigned. */
  readonly person: string | null;
  /** In the order in which they are done. */
  readonly cards: readonly Planned[];
}

export interface Forecast {
  readonly time: WorkTime;
  readonly groups: readonly Group[];
  /** When everything is done. As the start, if there is nothing to do. */
  readonly end: number;
  /** How many cards are left out because their column is not planned. */
  readonly unplanned: number;
}

const NOBODY = '';

interface Task {
  readonly card: Card;
  readonly length: number;
  /** Its place in the order of the board. */
  readonly rank: number;
  /** How many of those it depends on are not finished yet. */
  waits: number;
}

interface Queue {
  /** Those that can begin, in the order of the board. */
  readonly ready: Task[];
  readonly done: { readonly card: Card; readonly start: number; readonly end: number }[];
  current: { readonly task: Task; readonly end: number } | null;
}

/** The cards to be done, the closest to the end first (F1-123). */
function inOrder(state: BoardState): readonly Card[] {
  return columnsOf(state).filter((col) => !col.done && !col.unplanned).toReversed().flatMap((col) => cardsIn(state, col.id));
}

function insert(ready: Task[], task: Task): void {
  const at = ready.findIndex(({ rank }) => rank > task.rank);
  ready.splice(at < 0 ? ready.length : at, 0, task);
}

/** One card at a time for each person, and none before those it depends on: whoever has to wait goes on with the next one that can begin. */
function schedule(cards: readonly Card[], start: number, usual: number): ReadonlyMap<string, Queue> {
  const tasks = new Map(cards.map((card, rank): [string, Task] => [card.id, { card, rank, length: card.estimate ?? usual, waits: 0 }]));
  const waiting = new Map<string, Task[]>();
  const queues = new Map<string, Queue>();
  const queueOf = ({ people }: Card): Queue => {
    const person = people[0] ?? NOBODY;
    const known = queues.get(person);
    if (known) return known;
    const queue: Queue = { ready: [], done: [], current: null };
    queues.set(person, queue);
    return queue;
  };
  for (const task of tasks.values()) {
    const needs = task.card.needs.filter((id) => tasks.has(id));
    task.waits = needs.length;
    for (const id of needs) waiting.set(id, [...waiting.get(id) ?? [], task]);
    const queue = queueOf(task.card);
    if (!task.waits) queue.ready.push(task);
  }
  // From each moment when something ends to the next one. It comes to an end, as no card depends on itself (C-17).
  for (let now = start; Number.isFinite(now);) {
    for (const queue of queues.values()) {
      if (queue.current?.end !== now) continue;
      const { card } = queue.current.task;
      queue.current = null;
      for (const task of waiting.get(card.id) ?? []) if (!(task.waits -= 1)) insert(queueOf(task.card).ready, task);
    }
    let next = Infinity;
    for (const queue of queues.values()) {
      const task = queue.current ? undefined : queue.ready.shift();
      if (task) {
        queue.current = { task, end: now + task.length };
        queue.done.push({ card: task.card, start: now, end: now + task.length });
      }
      if (queue.current) next = Math.min(next, queue.current.end);
    }
    now = next;
  }
  return queues;
}

/**
 * When each card is done, if the work goes on in the order of the board (F1-121). The same board at the same moment gives
 * the same forecast to everybody. `byName` puts the people in order.
 */
export function forecast(state: BoardState, now: Moment, byName: (a: string, b: string) => number, rules: ForecastRules = state.forecast): Forecast {
  const time = new WorkTime(rules, now);
  const cards = inOrder(state);
  const inPlan = new Set(cards.map(({ id }) => id));
  const plan = ({ card, start, end }: Queue['done'][number]): Planned => {
    const due = card.due === null ? null : time.endOf(card.due);
    return {
      card, start, end, due, guessed: card.estimate === null, late: due === null ? 0 : Math.max(0, end - due),
      missing: card.needs.map((id) => state.cards[id]!).filter((other) => !inPlan.has(other.id) && !isCompleted(state, other)),
    };
  };
  const groups = [...schedule(cards, time.start, rules.estimate)].map(([person, { done }]): Group => ({ person: person === NOBODY ? null : person, cards: done.map(plan) }))
    .toSorted((a, b) => (a.person === null ? 1 : b.person === null ? -1 : byName(a.person, b.person)));
  return {
    time, groups, end: Math.max(time.start, ...groups.map((group) => group.cards.at(-1)!.end)),
    unplanned: columnsOf(state).filter((col) => col.unplanned).reduce((sum, col) => sum + cardsIn(state, col.id).length, 0),
  };
}
