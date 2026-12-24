import 'fake-indexeddb/auto';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import {
  addCheck, addChecklist, addLabel, addPerson, checklistsOf, checksOf, moveCheck, nudgeCheck, removeCheck, removeChecklist,
} from '../src/board/details';
import { fileOp, formatSize, isPreviewable, safeFileName, safeMime } from '../src/board/files';
import { BoardSession } from '../src/board/session';
import { parseOp } from '../src/model/schema';
import { columnsOf } from '../src/model/select';
import type { BoardState } from '../src/model/types';
import { prepareFile, readBlob } from '../src/storage/blobs';
import { commit, createBoard } from '../src/storage/boards';
import { id, run, sample } from './helpers';

const CARD = id('card');
const LIST = id('list');
const texts = (state: BoardState) => checklistsOf(state.cards[CARD]!).map((list) => `${list.name}: ${checksOf(state.cards[CARD]!, list.id).map((item) => item.text).join(' ')}`.trim()).join(', ');
const named = (state: BoardState, text: string) => state.cards[CARD]!.checks.find((item) => item.text === text)!.id;
const withChecks = () => {
  const first = ['b', 'c'].reduce((state, text) => run(state, addCheck(state, CARD, LIST, text)), run(sample(), [{ t: 'check.set', card: CARD, id: id('step'), text: 'a' }]));
  const { id: other, ops } = addChecklist(first, CARD, 'Later');
  return ['x', 'y'].reduce((state, text) => run(state, addCheck(state, CARD, other, text)), run(first, ops));
};
const later = (state: BoardState) => checklistsOf(state.cards[CARD]!)[1]!.id;

describe('checklists', () => {
  it('adds at the end, each on its own', () => expect(texts(withChecks())).toBe('Plan: a b c, Later: x y'));
  it.each([['a', 2, 'b c a'], ['c', 0, 'c a b'], ['b', 9, 'a c b'], ['a', -1, 'a b c'], ['c', 2, 'a b c']])('moves %s to %i', (text, index, expected) => {
    const state = withChecks();
    expect(texts(run(state, moveCheck(state, CARD, named(state, text), LIST, index)))).toBe(`Plan: ${expected}, Later: x y`);
  });
  it('moves an item to another checklist', () => {
    const state = withChecks();
    expect(texts(run(state, moveCheck(state, CARD, named(state, 'a'), later(state), 1)))).toBe('Plan: b c, Later: x a y');
  });
  it.each([['a', 1, 'Plan: b a c, Later: x y'], ['c', 1, 'Plan: a b, Later: c x y'], ['x', -1, 'Plan: a b c x, Later: y'], ['a', -1, null], ['y', 1, null]] as const)(
    'moves %s by one step, %i', (text, step, expected) => {
      const state = withChecks();
      const ops = nudgeCheck(state, CARD, named(state, text), step);
      if (expected) expect(texts(run(state, ops))).toBe(expected);
      else expect(ops).toEqual([]);
    });
  it('separates items that two people put in the same place', () => {
    const state = run(sample(), [{ t: 'check.set', card: CARD, id: id('step'), text: 'a' }, { t: 'check.add', card: CARD, list: LIST, id: id('zz'), text: 'b', pos: 'a0' }, { t: 'check.add', card: CARD, list: LIST, id: id('zzz'), text: 'c', pos: 'a1' }]);
    expect(texts(run(state, moveCheck(state, CARD, id('zzz'), LIST, 1)))).toBe('Plan: a c b');
  });
  it('puts back what was removed', () => {
    const state = run(withChecks(), [{ t: 'check.set', card: CARD, id: id('step'), done: true }]);
    for (const removed of [removeChecklist(state, CARD, LIST)!, removeCheck(state, CARD, id('step'))!]) {
      const without = run(state, removed.ops);
      expect(texts(without)).not.toBe(texts(state));
      const back = run(without, removed.undo);
      expect(texts(back)).toBe(texts(state));
      expect(back.cards[CARD]!.checks.filter((check) => check.done)).toHaveLength(1);
    }
  });
  it('does nothing for what is gone', () => {
    expect(moveCheck(sample(), CARD, id('gone'), LIST, 0)).toEqual([]);
    expect(moveCheck(sample(), CARD, id('step'), id('gone'), 0)).toEqual([]);
    expect(moveCheck(sample(), id('gone'), id('step'), LIST, 0)).toEqual([]);
    expect(nudgeCheck(sample(), CARD, id('gone'), 1)).toEqual([]);
    expect(removeCheck(sample(), CARD, id('gone'))).toBeNull();
    expect(removeChecklist(sample(), CARD, id('gone'))).toBeNull();
    expect(() => addCheck(sample(), id('gone'), LIST, 'x')).toThrow('no longer possible');
  });
});

describe('labels and people', () => {
  it('creates a label already on the card', () => {
    const state = run(sample(), addLabel(CARD, 'Idea', 'yellow'));
    expect(state.cards[CARD]!.labels.map((label) => state.labels[label]!.name)).toEqual(['Bug', 'Idea']);
  });
  it('creates a person, or assigns the one with that name', () => {
    const state = run(sample(), addPerson(sample(), CARD, 'Eva'));
    expect(state.cards[CARD]!.people.map((person) => state.people[person]!.name)).toEqual(['Anna', 'Eva']);
    expect(addPerson(sample(), CARD, 'LUCA')).toEqual([{ t: 'card.assign', id: CARD, person: id('luca'), on: true }]);
  });
});

describe('files', () => {
  it.each([['report.pdf', 'report.pdf'], ['', 'file'], ['  ', 'file'], [`${'x'.repeat(200)}.tar.gz`, `${'x'.repeat(117)}.gz`], ['y'.repeat(200), 'y'.repeat(120)],
    [`a.${'z'.repeat(200)}`, `a.${'z'.repeat(118)}`], ['a\uD800.txt', 'a\uFFFD.txt'], [`${'x'.repeat(115)}😀😀.txt`, `${'x'.repeat(115)}.txt`]])('name %j', (name, expected) => expect(safeFileName(name)).toBe(expected));
  it.each([['image/png', 'image/png'], ['text/plain;charset=utf-8', 'text/plain'], ['', 'application/octet-stream'], ['odd', 'application/octet-stream'], [`a/${'b'.repeat(200)}`, 'application/octet-stream']])(
    'type %j', (type, expected) => expect(safeMime(type)).toBe(expected));
  it('always makes a valid op', async () => {
    const sha = 'a'.repeat(64);
    await fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 300 }), fc.string(), (name, type) => {
      expect(parseOp(fileOp(CARD, { name, type }, { sha, size: 1 }))).not.toBeNull();
    }));
  });
  it('previews only plain images', () => {
    expect(['image/png', 'image/jpeg', 'image/gif', 'image/webp'].every(isPreviewable)).toBe(true);
    expect(['image/svg+xml', 'text/html', 'application/pdf'].some(isPreviewable)).toBe(false);
  });
  it.each([[0, '0 B'], [1023, '1023 B'], [1536, '1.5 KB'], [20 * 1024 * 1024, '20 MB']])('size %i', (size, expected) => expect(formatSize(size)).toBe(expected));
  it('saves the content together with the change', async () => {
    const { state } = await createBoard('Files');
    const card = id('x');
    await commit(state.id, [{ t: 'card.add', id: card, col: columnsOf(state)[0]!.id, pos: 'a0', title: 'x' }]);
    const onError = vi.fn();
    const session = new BoardSession({ onChange: vi.fn(), onDeleted: vi.fn(), onError });
    await session.open(state.id);
    const file = await prepareFile(new Blob(['hello']));
    expect(await session.change(() => [fileOp(card, { name: 'a.txt', type: '' }, file)], [file])).toBe(true);
    expect(await (await readBlob(file.sha))!.text()).toBe('hello');
    const many = Array.from({ length: 50 }, () => fileOp(card, { name: 'a', type: '' }, file));
    expect(await session.change(() => many)).toBe(false);
    expect(onError.mock.calls[0]![0].message).toContain('no room');
    session.close();
  });
});
