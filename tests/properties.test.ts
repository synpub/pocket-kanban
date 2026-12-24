import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { OP_TYPES, type Op } from '../src/model/schema';
import { emptyState } from '../src/model/state';
import type { BoardState, OpContext } from '../src/model/types';
import { apply, tryApply } from '../src/reducer';
import { BOARD, deepFreeze, id, SHA } from './helpers';

// Few IDs, so that ops often meet: same card, purged column, merged person.
const pick = (...names: string[]) => fc.constantFrom(...names.map(id));
const col = pick('col1', 'col2');
const card = pick('card1', 'card2');
const label = pick('label1', 'label2');
const person = fc.oneof(pick('anna', 'luca'), fc.constantFrom('tg:1'));
const item = pick('item1', 'item2');
const list = pick('list1', 'list2');
const pos = fc.constantFrom('a0', 'a1', 'a2', 'Zz');
const text = fc.constantFrom('one', 'two', 'three');
const on = fc.boolean();
const opt = { requiredKeys: ['t', 'id'] as never };
const t = <T extends string>(type: T) => fc.constant(type);

const byType: Record<Op['t'], fc.Arbitrary<unknown>> = {
  'board.set': fc.record({ t: t('board.set'), name: text }),
  'col.add': fc.record({ t: t('col.add'), id: col, name: text, pos }),
  'col.set': fc.record({ t: t('col.set'), id: col, name: text, pos, done: on }, opt),
  'col.archive': fc.record({ t: t('col.archive'), id: col }),
  'col.restore': fc.record({ t: t('col.restore'), id: col }),
  'col.purge': fc.record({ t: t('col.purge'), id: col }),
  'card.add': fc.record({ t: t('card.add'), id: card, col, pos, title: text }),
  'card.set': fc.record({ t: t('card.set'), id: card, title: text, desc: text, due: fc.constantFrom(null, '2026-12-24') }, opt),
  'card.move': fc.record({ t: t('card.move'), id: card, col, pos }),
  'card.archive': fc.record({ t: t('card.archive'), id: card }),
  'card.restore': fc.record({ t: t('card.restore'), id: card }),
  'card.purge': fc.record({ t: t('card.purge'), id: card }),
  'card.label': fc.record({ t: t('card.label'), id: card, label, on }),
  'card.assign': fc.record({ t: t('card.assign'), id: card, person, on }),
  'label.add': fc.record({ t: t('label.add'), id: label, name: text, color: fc.constantFrom('red', 'blue') }),
  'label.set': fc.record({ t: t('label.set'), id: label, name: text }),
  'label.remove': fc.record({ t: t('label.remove'), id: label }),
  'person.add': fc.record({ t: t('person.add'), id: person, name: text }),
  'person.set': fc.record({ t: t('person.set'), id: person, name: text }),
  'person.merge': fc.record({ t: t('person.merge'), from: person, to: person }),
  'person.remove': fc.record({ t: t('person.remove'), id: person }),
  'list.add': fc.record({ t: t('list.add'), card, id: list, name: text, pos }),
  'list.set': fc.record({ t: t('list.set'), card, id: list, name: text }),
  'list.remove': fc.record({ t: t('list.remove'), card, id: list }),
  'check.add': fc.record({ t: t('check.add'), card, list, id: item, text, pos }),
  'check.set': fc.record({ t: t('check.set'), card, id: item, done: on, list }, opt),
  'check.remove': fc.record({ t: t('check.remove'), card, id: item }),
  'comment.add': fc.record({ t: t('comment.add'), card, id: item, text, mentions: fc.array(person, { maxLength: 3 }) }),
  'comment.set': fc.record({ t: t('comment.set'), card, id: item, text }),
  'comment.remove': fc.record({ t: t('comment.remove'), card, id: item }),
  'file.add': fc.record({ t: t('file.add'), card, id: item, name: text, mime: t('text/plain'), size: fc.nat(9), sha: fc.constant(SHA) }),
  'file.remove': fc.record({ t: t('file.remove'), card, id: item }),
};

const context: fc.Arbitrary<OpContext> = fc.record({
  author: fc.constantFrom(null, 'tg:1', 'tg:2'), at: fc.nat(1_000_000), msg: fc.option(fc.nat(1000)),
});
const step = fc.tuple(fc.oneof(...Object.values(byType)), context);
type Step = readonly [unknown, OpContext];

/** Most random ops need something to exist: without this start, few would be valid. */
const START: readonly Step[] = [
  { t: 'col.add', id: id('col1'), name: 'One', pos: 'a0' }, { t: 'col.add', id: id('col2'), name: 'Two', pos: 'a1' },
  { t: 'card.add', id: id('card1'), col: id('col1'), pos: 'a0', title: 'One' },
  { t: 'label.add', id: id('label1'), name: 'L', color: 'red' }, { t: 'person.add', id: id('anna'), name: 'Anna' },
  { t: 'card.label', id: id('card1'), label: id('label1'), on: true }, { t: 'card.assign', id: id('card1'), person: id('anna'), on: true },
  { t: 'list.add', card: id('card1'), id: id('list1'), name: 'one', pos: 'a0' },
  { t: 'check.add', card: id('card1'), list: id('list1'), id: id('item1'), text: 'one', pos: 'a0' },
  { t: 'comment.add', card: id('card1'), id: id('item1'), text: 'one', mentions: [id('anna')] },
  { t: 'file.add', card: id('card1'), id: id('item1'), name: 'one', mime: 'text/plain', size: 1, sha: SHA },
].map((op) => [op, { author: null, at: 0, msg: null }]);
const history = fc.array(step, { maxLength: 120, size: 'max' }).map((steps): readonly Step[] => [...START, ...steps]);

const replay = (steps: readonly Step[], from = emptyState(BOARD)): BoardState =>
  steps.reduce((state, [op, at]) => apply(deepFreeze(state), op, at), from);

function expectConsistent(state: BoardState): void {
  const people = new Set(Object.keys(state.people));
  for (const c of Object.values(state.cards)) {
    expect(state.cols[c.col]).toBeDefined();
    expect(c.labels.every((l) => state.labels[l])).toBe(true);
    expect(c.people.every((p) => people.has(p))).toBe(true);
    expect(c.comments.flatMap((m) => m.mentions).every((p) => people.has(p))).toBe(true);
    expect(c.checks.every((check) => c.checklists.some((l) => l.id === check.list))).toBe(true);
    for (const list of [c.labels, c.people, c.files.map((f) => f.id), c.comments.map((m) => m.id), c.checklists.map((l) => l.id), c.checks.map((i) => i.id)]) {
      expect(new Set(list).size).toBe(list.length);
    }
  }
  for (const gone of state.purged) expect(state.cards[gone] ?? state.cols[gone]).toBeUndefined();
  for (const [from, to] of Object.entries(state.merged)) {
    expect(state.people[from]).toBeUndefined();
    expect(state.merged[to]).toBeUndefined();
  }
}

describe('any history', () => {
  it('covers every type of op, and reaches each of them', async () => {
    expect(Object.keys(byType).toSorted()).toEqual([...OP_TYPES].toSorted());
    const applied = new Set<string>();
    for (const steps of await fc.sample(history, { numRuns: 500, seed: 1 })) {
      steps.reduce((state, [op, at]) => {
        const result = tryApply(state, op, at);
        if (result.ok) applied.add((op as Op).t);
        return result.state;
      }, emptyState(BOARD));
    }
    expect([...applied].toSorted()).toEqual([...OP_TYPES].toSorted());
  });
  it('gives a consistent board, and the same one to everybody', async () => {
    await fc.assert(fc.property(history, (steps) => {
      const state = replay(steps);
      expectConsistent(state);
      expect(replay(steps)).toEqual(state);
    }), { numRuns: 500 });
  });
  it('can continue from a saved copy, as with a snapshot', async () => {
    await fc.assert(fc.property(history, fc.nat(130), (steps, cut) => {
      const saved = JSON.parse(JSON.stringify(replay(steps.slice(0, cut)))) as BoardState;
      expect(replay(steps.slice(cut), saved)).toEqual(replay(steps));
    }), { numRuns: 300 });
  });
  it('is not affected by junk in the middle', async () => {
    await fc.assert(fc.property(history, fc.array(fc.anything()), context, (steps, junk, at) => {
      const middle = replay(steps);
      expect(junk.reduce<BoardState>((state, op) => apply(state, op, at), middle)).toBe(middle);
    }), { numRuns: 300 });
  });
  it('survives real ops with a random value in one field', async () => {
    await fc.assert(fc.property(history, step, fc.nat(9), fc.anything(), (steps, [op, at], n, value) => {
      const fields = Object.keys(op as object);
      const broken = { ...(op as object), [fields[n % fields.length]!]: value };
      expectConsistent(apply(replay(steps), broken, at));
    }), { numRuns: 300 });
  });
});
