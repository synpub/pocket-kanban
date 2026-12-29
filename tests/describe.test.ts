import { describe, expect, it } from 'vitest';
import { describe as tell } from '../src/history/describe';
import { erase, logOps } from '../src/history/entry';
import { withHistory } from '../src/storage/upgrade';
import { FIRST_RULES } from '../src/model/limits';
import { OP_TYPES, type Op } from '../src/model/schema';
import { BOARD, ctx, id, run, sample, SHA, USER } from './helpers';

const CARD = id('card');
const start = run(sample(), [{ t: 'card.add', id: id('second'), col: id('todo'), pos: 'a1', title: 'Second' }]);
const logged = (ops: readonly Op[], before = start, context = ctx()) => logOps(before, ops, { board: BOARD, seq: 0, batch: 'b', kind: 'do', prev: null }, context);
const words = (op: Op, before: readonly Op[] = []) => {
  // Only a server erases a name.
  const context = ctx({ shared: op.t === 'person.erase' });
  const { entries, state } = logged([op], run(start, before, context), context);
  return [tell(entries[0]!, state).text, tell(entries[0]!, state, true).text];
};
const told = new Set<string>();

describe('the words of the history', () => {
  it.each<[Op, string, string?, (readonly Op[])?]>([
    [{ t: 'card.add', id: id('new'), col: id('todo'), pos: 'a5', title: 'New' }, 'Added “New” to “To do”', 'Created in “To do”'],
    [{ t: 'card.move', id: CARD, col: id('done'), pos: 'a0' }, 'Moved “Fix login” from “To do” to “Done”', 'Moved from “To do” to “Done”'],
    [{ t: 'card.move', id: CARD, col: id('todo'), pos: 'a5' }, 'Moved “Fix login” down in “To do”', 'Moved down in “To do”'],
    [{ t: 'card.move', id: id('second'), col: id('todo'), pos: 'Zz' }, 'Moved “Second” up in “To do”', 'Moved up in “To do”'],
    [{ t: 'card.set', id: CARD, title: 'New' }, 'Renamed “Fix login” to “New”', 'Renamed “Fix login” to “New”'],
    [{ t: 'card.set', id: CARD, desc: 'New' }, 'Changed the description of “Fix login”', 'Changed the description'],
    [{ t: 'card.set', id: CARD, desc: '' }, 'Removed the description of “Fix login”', 'Removed the description'],
    [{ t: 'card.set', id: id('second'), desc: 'New' }, 'Wrote the description of “Second”', 'Wrote the description'],
    [{ t: 'card.set', id: CARD, due: '2020-02-03' }, 'Set the due date of “Fix login” to Feb 3, 2020', 'Set the due date to Feb 3, 2020'],
    [{ t: 'card.set', id: CARD, due: null }, 'Removed the due date of “Fix login”', 'Removed the due date'],
    [{ t: 'card.set', id: CARD, color: 'teal' }, 'Set the color of “Fix login” to teal', 'Set the color to teal'],
    [{ t: 'card.set', id: CARD, color: null }, 'Removed the color of “Fix login”', 'Removed the color', [{ t: 'card.set', id: CARD, color: 'red' }]],
    [{ t: 'card.set', id: CARD, estimate: 90 }, 'Estimated “Fix login”: 1h 30m', 'Estimated: 1h 30m'],
    [{ t: 'card.set', id: CARD, estimate: null }, 'Removed the estimate of “Fix login”', 'Removed the estimate', [{ t: 'card.set', id: CARD, estimate: 90 }]],
    [{ t: 'board.set', forecast: { ...FIRST_RULES, days: [1] } }, 'Changed the estimates and the working hours of the board'],
    [{ t: 'col.set', id: id('todo'), unplanned: true }, 'The cards in “To do” are not planned any more'],
    [{ t: 'col.set', id: id('todo'), unplanned: false }, 'The cards in “To do” are planned again', undefined, [{ t: 'col.set', id: id('todo'), unplanned: true }]],
    [{ t: 'col.set', id: id('todo'), done: true, unplanned: false }, 'The cards in “To do” now count as completed', undefined, [{ t: 'col.set', id: id('todo'), unplanned: true }]],
    [{ t: 'card.archive', id: CARD }, 'Archived “Fix login”', 'Archived'],
    [{ t: 'card.restore', id: CARD }, 'Took “Fix login” out of the archive', 'Taken out of the archive', [{ t: 'card.archive', id: CARD }]],
    [{ t: 'card.purge', id: CARD }, 'Deleted a card forever', undefined, [{ t: 'card.archive', id: CARD }]],
    [{ t: 'card.label', id: CARD, label: id('bug'), on: false }, 'Took off the label “Bug” from “Fix login”', 'Took off the label “Bug”'],
    [{ t: 'card.label', id: id('second'), label: id('bug'), on: true }, 'Added the label “Bug” to “Second”', 'Added the label “Bug”'],
    [{ t: 'card.assign', id: CARD, person: id('luca'), on: true }, 'Assigned “Fix login” to Luca', 'Assigned to Luca'],
    [{ t: 'card.assign', id: CARD, person: id('anna'), on: false }, '“Fix login” is no longer assigned to Anna', 'No longer assigned to Anna'],
    [{ t: 'card.order', id: CARD, person: id('luca'), at: 0 }, 'Put Luca in place 1 among those assigned to “Fix login”', 'Put Luca in place 1 among those it is assigned to', [{ t: 'card.assign', id: CARD, person: id('luca'), on: true }]],
    [{ t: 'card.assign', id: CARD, person: id('luca'), on: true, at: 0 }, 'Assigned “Fix login” to Luca', 'Assigned to Luca'],
    [{ t: 'card.need', id: CARD, other: id('second'), on: true }, '“Fix login” now depends on “Second”', 'Now depends on “Second”'],
    [{ t: 'card.need', id: CARD, other: id('second'), on: false }, '“Fix login” no longer depends on “Second”', 'No longer depends on “Second”', [{ t: 'card.need', id: CARD, other: id('second'), on: true }]],
    [{ t: 'card.place', id: CARD, whiteboard: id('wall'), at: { x: 1, y: 1 } }, 'Put “Fix login” on the whiteboard “Plan”', 'Put on the whiteboard “Plan”', [{ t: 'whiteboard.add', id: id('wall'), name: 'Plan', background: 'blank' }]],
    [{ t: 'card.place', id: CARD, whiteboard: id('wall'), at: { x: 2, y: 1 } }, 'Moved “Fix login” on the whiteboard “Plan”', 'Moved on the whiteboard “Plan”', [{ t: 'whiteboard.add', id: id('wall'), name: 'Plan', background: 'blank' }, { t: 'card.place', id: CARD, whiteboard: id('wall'), at: { x: 1, y: 1 } }]],
    [{ t: 'card.place', id: CARD, whiteboard: id('wall'), at: null }, 'Took “Fix login” off the whiteboard “Plan”', 'Taken off the whiteboard “Plan”', [{ t: 'whiteboard.add', id: id('wall'), name: 'Plan', background: 'blank' }, { t: 'card.place', id: CARD, whiteboard: id('wall'), at: { x: 1, y: 1 } }]],
    [{ t: 'whiteboard.add', id: id('wall'), name: 'Plan', background: 'blank' }, 'Created the whiteboard “Plan”'],
    [{ t: 'whiteboard.set', id: id('wall'), name: 'New' }, 'Renamed the whiteboard “Plan” to “New”', undefined, [{ t: 'whiteboard.add', id: id('wall'), name: 'Plan', background: 'blank' }]],
    [{ t: 'whiteboard.remove', id: id('wall') }, 'Deleted the whiteboard “Plan”', undefined, [{ t: 'whiteboard.add', id: id('wall'), name: 'Plan', background: 'blank' }]],
    [{ t: 'list.add', card: CARD, id: id('new'), name: 'Later', pos: 'a5' }, 'Added the checklist “Later” in “Fix login”', 'Added the checklist “Later”'],
    [{ t: 'list.set', card: CARD, id: id('list'), name: 'Later' }, 'Renamed the checklist “Plan” to “Later” in “Fix login”', 'Renamed the checklist “Plan” to “Later”'],
    [{ t: 'list.set', card: CARD, id: id('list'), pos: 'a5' }, 'Moved the checklist “Plan” in “Fix login”', 'Moved the checklist “Plan”'],
    [{ t: 'list.remove', card: CARD, id: id('list') }, 'Removed the checklist “Plan” in “Fix login”', 'Removed the checklist “Plan”'],
    [{ t: 'check.add', card: CARD, list: id('list'), id: id('new'), text: 'Ship', pos: 'a5' }, 'Added “Ship” to “Plan” in “Fix login”', 'Added “Ship” to “Plan”'],
    [{ t: 'check.set', card: CARD, id: id('step'), done: true }, 'Ticked “Write a test” in “Fix login”', 'Ticked “Write a test”'],
    [{ t: 'check.set', card: CARD, id: id('step'), done: false }, 'Unticked “Write a test” in “Fix login”', 'Unticked “Write a test”', [{ t: 'check.set', card: CARD, id: id('step'), done: true }]],
    [{ t: 'check.set', card: CARD, id: id('step'), text: 'Test' }, 'Changed “Write a test” to “Test” in “Fix login”', 'Changed “Write a test” to “Test”'],
    [{ t: 'check.set', card: CARD, id: id('step'), pos: 'a5' }, 'Moved “Write a test” down in “Plan” in “Fix login”', 'Moved “Write a test” down in “Plan”'],
    [{ t: 'check.set', card: CARD, id: id('step'), list: id('two'), pos: 'a5' }, 'Moved “Write a test” to “Two” in “Fix login”', 'Moved “Write a test” to “Two”', [{ t: 'list.add', card: CARD, id: id('two'), name: 'Two', pos: 'a6' }]],
    [{ t: 'check.remove', card: CARD, id: id('step') }, 'Removed “Write a test” from “Plan” in “Fix login”', 'Removed “Write a test” from “Plan”'],
    [{ t: 'comment.add', card: CARD, id: id('new'), text: 'x' }, 'Wrote a comment in “Fix login”', 'Wrote a comment'],
    [{ t: 'comment.set', card: CARD, id: id('note'), text: 'x' }, 'Changed a comment in “Fix login”', 'Changed a comment'],
    [{ t: 'comment.remove', card: CARD, id: id('note') }, 'Deleted a comment in “Fix login”', 'Deleted a comment'],
    [{ t: 'comment.restore', card: CARD, id: id('note') }, 'Brought back a comment in “Fix login”', 'Brought back a comment', [{ t: 'comment.remove', card: CARD, id: id('note') }]],
    [{ t: 'file.add', card: CARD, id: id('new'), name: 'a.txt', mime: 'text/plain', size: 1, sha: SHA }, 'Added the file “a.txt” in “Fix login”', 'Added the file “a.txt”'],
    [{ t: 'file.remove', card: CARD, id: id('shot') }, 'Removed the file “shot.png” in “Fix login”', 'Removed the file “shot.png”'],
    [{ t: 'board.set', name: 'Home' }, 'Renamed the board “Work” to “Home”'],
    [{ t: 'board.set', description: 'What it is for' }, 'Changed the description of the board'],
    [{ t: 'person.erase', id: USER }, 'Erased the name of somebody who left', undefined, [{ t: 'person.add', id: USER, name: 'Eva' }]],
    [{ t: 'board.set', color: 'red' }, 'Changed the color of the board'],
    [{ t: 'board.set', color: null }, 'Removed the color of the board', undefined, [{ t: 'board.set', color: 'red' }]],
    [{ t: 'col.add', id: id('new'), name: 'New', pos: 'a5' }, 'Added the column “New”'],
    [{ t: 'col.set', id: id('todo'), name: 'New' }, 'Renamed the column “To do” to “New”'],
    [{ t: 'col.set', id: id('todo'), pos: 'a5' }, 'Moved the column “To do”'],
    [{ t: 'col.set', id: id('todo'), done: true }, 'The cards in “To do” now count as completed'],
    [{ t: 'col.set', id: id('done'), done: false }, 'The cards in “Done” no longer count as completed'],
    [{ t: 'col.archive', id: id('todo') }, 'Archived the column “To do”'],
    [{ t: 'col.restore', id: id('todo') }, 'Took the column “To do” out of the archive', undefined, [{ t: 'col.archive', id: id('todo') }]],
    [{ t: 'col.purge', id: id('todo') }, 'Deleted a column forever, with its cards', undefined, [{ t: 'col.archive', id: id('todo') }]],
    [{ t: 'label.add', id: id('new'), name: 'New', color: 'red' }, 'Created the label “New”'],
    [{ t: 'label.set', id: id('bug'), name: 'New', color: 'red' }, 'Renamed the label “Bug” to “New”'],
    [{ t: 'label.set', id: id('bug'), name: 'Bug', color: 'blue' }, 'Changed the color of the label “Bug”'],
    [{ t: 'label.remove', id: id('bug') }, 'Deleted the label “Bug”'],
    [{ t: 'person.add', id: id('eva'), name: 'Eva' }, 'Added Eva to the people'],
    [{ t: 'person.set', id: id('anna'), name: 'Eva' }, 'Renamed Anna to Eva'],
    [{ t: 'person.merge', from: id('anna'), to: id('luca') }, 'Merged Anna into another person'],
    [{ t: 'person.remove', id: id('anna') }, 'Removed Anna from the people'],
  ])('%j', (op, onBoard, onCard, before) => {
    told.add(op.t);
    expect(words(op, before)[0]).toBe(onBoard);
    if (onCard) expect(words(op, before)[1]).toBe(onCard);
  });
  it('cover every op', () => expect([...told].toSorted()).toEqual([...OP_TYPES].toSorted()));
  it('tell a new nickname from a new name', () => {
    const { entries, state } = logged([{ t: 'person.add', id: 'u:eva000000000', name: 'Eva', nickname: 'eva' }, { t: 'person.set', id: 'u:eva000000000', name: 'Eva', nickname: 'eva2' }], start, ctx({ author: null, shared: true }));
    expect(tell(entries[1]!, state).text).toBe('Changed the nickname of Eva');
  });
  it('come with the two versions of a long text', () => {
    const { entries, state } = logged([{ t: 'card.set', id: CARD, desc: 'New' }, { t: 'comment.set', card: CARD, id: id('note'), text: 'Other' }]);
    expect(entries.map((entry) => tell(entry, state).versions)).toEqual([{ before: 'Steps', after: 'New' }, { before: 'See this, Luca', after: 'Other' }]);
  });
  it('do without what is no longer known', () => {
    const { entries, state } = logged([{ t: 'card.move', id: CARD, col: id('done'), pos: 'a0' }]);
    // From before the names were kept.
    expect(tell(withHistory(entries[0]!), state).text).toBe('Moved “Fix login” to “Done”');
    const gone = run(state, [{ t: 'col.archive', id: id('todo') }, { t: 'col.purge', id: id('todo') }]);
    expect(tell(erase(entries[0]!, new Set([id('todo')])), gone).text).toBe('Moved “Fix login” to “Done”');
    expect(tell(erase(entries[0]!, new Set([CARD])), state).text).toBe('Something deleted forever');
  });
  it('are not too long', () => {
    const { entries, state } = logged([{ t: 'card.set', id: CARD, title: `${'x'.repeat(78)}😀yyy` }]);
    expect(tell(entries[0]!, state).text).toBe(`Renamed “Fix login” to “${'x'.repeat(78)}…”`);
  });
});
