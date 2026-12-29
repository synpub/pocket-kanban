import * as fc from 'fast-check';
import { FIRST_RULES } from '../src/model/limits';
import type { Op } from '../src/model/schema';
import type { OpContext } from '../src/model/types';
import { id, SHA, USER, USER2 } from './helpers';

// Few IDs, so that ops often meet: same card, purged column, merged person.
const pick = (...names: string[]) => fc.constantFrom(...names.map(id));
const col = pick('col1', 'col2', 'col3');
const card = pick('card1', 'card2', 'card3');
const whiteboard = pick('wall1', 'wall2');
const label = pick('label1', 'label2');
const person = fc.oneof(pick('anna', 'luca'), fc.constant(USER));
const nickname = fc.constantFrom('anna', 'luca.b');
const item = pick('item1', 'item2');
const list = pick('list1', 'list2');
const pos = fc.constantFrom('a0', 'a1', 'a2', 'Zz');
const text = fc.constantFrom('one', 'two', 'three');
const on = fc.boolean();
const opt = { requiredKeys: ['t', 'id'] as never };
const t = <T extends string>(type: T) => fc.constant(type);

export const byType: Record<Op['t'], fc.Arbitrary<unknown>> = {
  'board.set': fc.record({ t: t('board.set'), name: text, color: fc.constantFrom(null, 'red', 'blue'), description: text, forecast: fc.constantFrom(FIRST_RULES, { ...FIRST_RULES, step: 15 }) }, { requiredKeys: ['t'] }),
  'col.add': fc.record({ t: t('col.add'), id: col, name: text, pos }),
  'col.set': fc.record({ t: t('col.set'), id: col, name: text, pos, done: on, unplanned: on }, opt),
  'col.archive': fc.record({ t: t('col.archive'), id: col }),
  'col.restore': fc.record({ t: t('col.restore'), id: col }),
  'col.purge': fc.record({ t: t('col.purge'), id: col }),
  'card.add': fc.record({ t: t('card.add'), id: card, col, pos, title: text }),
  'card.set': fc.record({ t: t('card.set'), id: card, title: text, desc: text, due: fc.constantFrom(null, '2026-12-24'), color: fc.constantFrom(null, 'red' as const, 'blue' as const), estimate: fc.constantFrom(null, 30, 45) }, opt),
  'card.move': fc.record({ t: t('card.move'), id: card, col, pos }),
  'card.archive': fc.record({ t: t('card.archive'), id: card }),
  'card.restore': fc.record({ t: t('card.restore'), id: card }),
  'card.purge': fc.record({ t: t('card.purge'), id: card }),
  'card.label': fc.record({ t: t('card.label'), id: card, label, on }),
  'card.assign': fc.record({ t: t('card.assign'), id: card, person, on, at: fc.nat(2) }, { requiredKeys: ['t', 'id', 'person', 'on'] }),
  'card.order': fc.record({ t: t('card.order'), id: card, person, at: fc.nat(2) }),
  'card.need': fc.record({ t: t('card.need'), id: card, other: card, on }),
  'card.place': fc.record({ t: t('card.place'), id: card, whiteboard, at: fc.option(fc.record({ x: fc.nat(3), y: fc.nat(3) })) }),
  'whiteboard.add': fc.record({ t: t('whiteboard.add'), id: whiteboard, name: text, background: fc.constantFrom('blank', 'business-model') }),
  'whiteboard.set': fc.record({ t: t('whiteboard.set'), id: whiteboard, name: text }),
  'whiteboard.remove': fc.record({ t: t('whiteboard.remove'), id: whiteboard }),
  'label.add': fc.record({ t: t('label.add'), id: label, name: text, color: fc.constantFrom('red', 'blue') }),
  'label.set': fc.record({ t: t('label.set'), id: label, name: text }),
  'label.remove': fc.record({ t: t('label.remove'), id: label }),
  'person.add': fc.record({ t: t('person.add'), id: person, name: text, nickname }, { requiredKeys: ['t', 'id', 'name'] }),
  'person.set': fc.record({ t: t('person.set'), id: person, name: text, nickname }, { requiredKeys: ['t', 'id', 'name'] }),
  'person.merge': fc.record({ t: t('person.merge'), from: person, to: person }),
  'person.erase': fc.record({ t: t('person.erase'), id: person }),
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
  'comment.restore': fc.record({ t: t('comment.restore'), card, id: item }),
  'file.add': fc.record({ t: t('file.add'), card, id: item, name: text, mime: t('text/plain'), size: fc.nat(9), sha: fc.constant(SHA) }),
  'file.remove': fc.record({ t: t('file.remove'), card, id: item }),
};

export const context: fc.Arbitrary<OpContext> = fc.record({
  author: fc.constantFrom(null, USER, USER2), at: fc.nat(1_000_000), shared: fc.boolean(),
});
export const anyOp = fc.oneof(...Object.values(byType));
export const step = fc.tuple(anyOp, context);
export type Step = readonly [unknown, OpContext];

/** Most random ops need something to exist: without this start, few would be valid. */
export const START: readonly Step[] = [
  { t: 'col.add', id: id('col1'), name: 'One', pos: 'a0' }, { t: 'col.add', id: id('col2'), name: 'Two', pos: 'a1' },
  { t: 'card.add', id: id('card1'), col: id('col1'), pos: 'a0', title: 'One' }, { t: 'card.add', id: id('card3'), col: id('col2'), pos: 'a0', title: 'Three' },
  { t: 'card.need', id: id('card1'), other: id('card3'), on: true },
  { t: 'whiteboard.add', id: id('wall1'), name: 'one', background: 'blank' }, { t: 'card.place', id: id('card1'), whiteboard: id('wall1'), at: { x: 1, y: 1 } },
  { t: 'label.add', id: id('label1'), name: 'L', color: 'red' }, { t: 'person.add', id: id('anna'), name: 'Anna' },
  { t: 'card.label', id: id('card1'), label: id('label1'), on: true }, { t: 'card.assign', id: id('card1'), person: id('anna'), on: true },
  { t: 'person.add', id: id('luca'), name: 'Luca' }, { t: 'card.assign', id: id('card1'), person: id('luca'), on: true },
  { t: 'list.add', card: id('card1'), id: id('list1'), name: 'one', pos: 'a0' },
  { t: 'check.add', card: id('card1'), list: id('list1'), id: id('item1'), text: 'one', pos: 'a0' },
  { t: 'comment.add', card: id('card1'), id: id('item1'), text: 'one', mentions: [id('anna')] },
  { t: 'comment.add', card: id('card1'), id: id('item2'), text: 'two', mentions: [] }, { t: 'comment.remove', card: id('card1'), id: id('item2') },
  { t: 'file.add', card: id('card1'), id: id('item1'), name: 'one', mime: 'text/plain', size: 1, sha: SHA },
].map((op) => [op, { author: null, at: 0 }]);
export const history = fc.array(step, { maxLength: 120, size: 'max' }).map((steps): readonly Step[] => [...START, ...steps]);
