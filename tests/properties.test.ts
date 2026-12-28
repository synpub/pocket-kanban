import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hasCircle } from '../src/model/needs';
import { parseState } from '../src/model/state-schema';
import { OP_TYPES, type Op } from '../src/model/schema';
import { emptyState } from '../src/model/state';
import type { BoardState } from '../src/model/types';
import { apply, tryApply } from '../src/reducer';
import { byType, context, history, step, type Step } from './arbitraries';
import { BOARD, deepFreeze } from './helpers';

const replay = (steps: readonly Step[], from = emptyState(BOARD)): BoardState =>
  steps.reduce((state, [op, at]) => apply(deepFreeze(state), op, at), from);

function expectConsistent(state: BoardState): void {
  const people = new Set(Object.keys(state.people));
  for (const c of Object.values(state.cards)) {
    expect(state.cols[c.col]).toBeDefined();
    expect(c.labels.every((l) => state.labels[l])).toBe(true);
    expect(c.people.every((p) => people.has(p))).toBe(true);
    expect([...c.comments, ...c.deletedComments].flatMap((m) => m.mentions).every((p) => people.has(p))).toBe(true);
    expect(c.needs.every((need) => state.cards[need])).toBe(true);
    expect(Object.keys(c.places).every((place) => state.whiteboards[place])).toBe(true);
    expect(c.checks.every((check) => c.checklists.some((l) => l.id === check.list))).toBe(true);
    for (const list of [c.labels, c.people, c.needs, c.files.map((f) => f.id), [...c.comments, ...c.deletedComments].map((m) => m.id), c.checklists.map((l) => l.id), c.checks.map((i) => i.id)]) {
      expect(new Set(list).size).toBe(list.length);
    }
  }
  expect(hasCircle(state.cards)).toBe(false);
  // It can be saved, exported and read again.
  expect(parseState(JSON.parse(JSON.stringify({ ...state, name: 'x' })))).not.toBeNull();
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
