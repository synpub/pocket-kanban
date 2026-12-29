import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveAssignee, nudgeAssignee } from '../src/board/details';
import { lineBetween, visibleBox, type Box } from '../src/board/lines';
import { candidates } from '../src/board/needs';
import { FIRST_FORECAST, FIRST_VIEW, savedForecast, savedView, saveForecast, saveView } from '../src/board/view-choice';
import { addWhiteboard, freeSpot, nextBox, nudgeNote, placeNote, spotAt, wheelZoom, whiteboardsOf } from '../src/board/whiteboards';
import { WHITEBOARD } from '../src/model/limits';
import type { Op } from '../src/model/schema';
import type { BoardState } from '../src/model/types';
import { id, run, sample } from './helpers';

const CARD = id('card');
const WALL = id('wall');
const wall = (state = sample()): BoardState => run(state, [{ t: 'whiteboard.add', id: WALL, name: 'Plan', background: 'blank' }]);
const place = (card: string, x: number, y: number): Op => ({ t: 'card.place', id: id(card), whiteboard: WALL, at: { x, y } });
const add = (name: string, col = 'todo', pos = 'a5'): Op => ({ t: 'card.add', id: id(name), col: id(col), pos, title: name });
const box = (left: number, top: number, width = 100, height = 50): Box => ({ left, top, right: left + width, bottom: top + height });

describe('the notes on a whiteboard', () => {
  it('stay all inside it', () => {
    expect(spotAt(-5, 3.4)).toEqual({ x: 0, y: 3 });
    expect(spotAt(9_999, 9_999)).toEqual({ x: WHITEBOARD.width - WHITEBOARD.note, y: WHITEBOARD.height - WHITEBOARD.note });
  });

  it('go one step at a time, and from the dock to the first free place', () => {
    const first = run(wall(), nudgeNote(wall(), CARD, WALL, 1, 0));
    expect(first.cards[CARD]!.places[WALL]).toEqual({ x: 20, y: 60 });
    expect(nudgeNote(wall(), CARD, WALL, -1, 0)).toEqual([]);
    expect(nudgeNote(wall(), CARD, WALL, 0, 1)).toEqual([]);
    expect(run(first, nudgeNote(first, CARD, WALL, 0, 1)).cards[CARD]!.places[WALL]).toEqual({ x: 20, y: 80 });
    const corner = run(wall(), [place('card', 0, 0)]);
    expect(nudgeNote(corner, CARD, WALL, -1, 0)).toEqual([]);
    expect(freeSpot(first, WALL)).toEqual({ x: 180, y: 60 });
  });

  it('go one over the other when it is full', () => {
    const names = Array.from({ length: 60 }, (_, n) => `n${n}x`);
    let state = run(wall(), names.map((name) => add(name)));
    for (const name of names) state = run(state, nudgeNote(state, id(name), WALL, 1, 0));
    const spots = names.map((name) => JSON.stringify(state.cards[id(name)]!.places[WALL]));
    expect(new Set(spots.slice(0, 54)).size).toBe(54);
    expect(spots.slice(54).every((spot) => spot !== 'undefined')).toBe(true);
  });

  it('change nothing if they are already there, or if something is gone', () => {
    const state = run(wall(), [place('card', 5, 5)]);
    expect(placeNote(state, CARD, WALL, { x: 5, y: 5 })).toEqual([]);
    expect(placeNote(wall(), CARD, WALL, null)).toEqual([]);
    expect(placeNote(state, CARD, WALL, null)).toEqual([{ t: 'card.place', id: CARD, whiteboard: WALL, at: null }]);
    expect(placeNote(state, id('nope'), WALL, null)).toEqual([]);
    expect(placeNote(sample(), CARD, WALL, { x: 1, y: 1 })).toEqual([]);
  });

  it('are found by going towards them', () => {
    const others = [{ id: 'right', box: box(300, 0) }, { id: 'far right', box: box(600, 0) }, { id: 'diagonal', box: box(200, 400) }, { id: 'left', box: box(-300, 10) }];
    const next = (dx: number, dy: number): string | undefined => nextBox(box(0, 0), others, dx, dy)?.id;
    expect([next(1, 0), next(-1, 0), next(0, 1), next(0, -1)]).toEqual(['right', 'left', 'diagonal', undefined]);
  });
});

describe('the whiteboards of a board', () => {
  it('are in the order of their names', () => {
    const names = ['b', 'A', 'c'];
    const state = run(sample(), names.flatMap((name) => addWhiteboard(name, 'blank').ops));
    expect(whiteboardsOf(state).map(({ name }) => name)).toEqual(['A', 'b', 'c']);
  });
});

describe('what a card can depend on', () => {
  it('is any other card on the board that would not close a circle', () => {
    const state = run(sample(), [add('two', 'todo', 'a1'), add('three', 'done', 'a0'), add('four', 'done', 'a1'), { t: 'card.archive', id: id('four') },
      { t: 'card.need', id: id('two'), other: CARD, on: true }]);
    const titles = (card: string, text = ''): readonly string[] => candidates(state, id(card), text).map(({ title }) => title);
    expect(titles('card')).toEqual(['three']);
    expect(titles('three')).toEqual(['Fix login', 'two']);
    expect(titles('three', 'LOG fix')).toEqual(['Fix login']);
    expect(titles('two')).toEqual(['three']);
    expect(titles('nope')).toEqual([]);
  });
});

describe('the order of the people of a card', () => {
  const state = run(sample(), [{ t: 'card.assign', id: CARD, person: id('luca'), on: true }]);
  it('changes only if it is another one', () => {
    expect(moveAssignee(state, CARD, id('luca'), 0)).toEqual([{ t: 'card.order', id: CARD, person: id('luca'), at: 0 }]);
    expect(nudgeAssignee(state, CARD, id('anna'), 1)).toEqual([{ t: 'card.order', id: CARD, person: id('anna'), at: 1 }]);
    expect(nudgeAssignee(state, CARD, id('anna'), -1)).toEqual([]);
    expect(moveAssignee(state, CARD, id('luca'), 9)).toEqual([]);
    expect(moveAssignee(state, CARD, id('nobody'), 0)).toEqual([]);
    expect(nudgeAssignee(state, id('nope'), id('anna'), 1)).toEqual([]);
  });
});

describe('the lines between the cards', () => {
  const ends = (a: Box, b: Box, around = false): readonly string[] => {
    const { curve, arrow } = lineBetween(a, b, around);
    return [/^M([^C]+)/.exec(curve)![1]!, /^M([^L]+)/.exec(arrow)![1]!];
  };
  it('go from the closest side to the closest side', () => {
    expect(ends(box(0, 0), box(300, 100))).toEqual(['100 25', '300 125']);
    expect(ends(box(300, 100), box(0, 0))).toEqual(['300 125', '100 25']);
    expect(ends(box(0, 0), box(20, 300))).toEqual(['50 50', '70 300']);
    expect(ends(box(20, 300), box(0, 0))).toEqual(['70 300', '50 50']);
  });
  it('go around the other cards of the same list', () => expect(ends(box(0, 0), box(0, 300), true)).toEqual(['100 25', '100 325']));
  it('end on the edge of the list if the card is out of sight', () => {
    const list = box(0, 100, 100, 200);
    expect(visibleBox(box(0, 0), list)).toEqual({ left: 0, right: 100, top: 100, bottom: 100 });
    expect(visibleBox(box(0, 900), list)).toEqual({ left: 0, right: 100, top: 300, bottom: 300 });
    expect(visibleBox(box(0, 280), list)).toEqual({ left: 0, right: 100, top: 280, bottom: 300 });
  });
});

describe('how a tab shows a board', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it('is kept for that board, and starts from the columns if it cannot be read', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } });
    expect(savedView('a')).toEqual(FIRST_VIEW);
    saveView('a', { whiteboard: 'w', forecast: false, lines: true });
    expect(savedView('a')).toEqual({ whiteboard: 'w', forecast: false, lines: true });
    expect(savedView('b')).toEqual(FIRST_VIEW);
    kept.set('pocket-kanban:view:b', '{"lines":1}');
    kept.set('pocket-kanban:view:c', '{');
    expect([savedView('b'), savedView('c')]).toEqual([FIRST_VIEW, FIRST_VIEW]);
  });
  it('remembers how the forecast is shown too, and what was chosen before there was one', () => {
    const kept = new Map([['pocket-kanban:view:a', '{"whiteboard":null,"lines":true}'], ['pocket-kanban:forecast:b', '{"scale":"years","closed":[]}']]);
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } });
    expect(savedView('a')).toEqual({ whiteboard: null, forecast: false, lines: true });
    expect([savedForecast('a'), savedForecast('b')]).toEqual([FIRST_FORECAST, FIRST_FORECAST]);
    saveForecast('a', { scale: 'hours', closed: ['x', ''] });
    expect(savedForecast('a')).toEqual({ scale: 'hours', closed: ['x', ''] });
  });
  it('does not stop anything if there is no room', () => {
    vi.stubGlobal('sessionStorage', { setItem: () => { throw new Error('full'); } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    saveView('a', FIRST_VIEW);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('the wheel on a whiteboard', () => {
  it('makes it larger or smaller by the same step, and follows the touchpad closely', () => {
    expect(wheelZoom(-100, true)).toBeCloseTo(1.284, 3);
    expect(wheelZoom(-100, true) * wheelZoom(100, true)).toBeCloseTo(1);
    expect(wheelZoom(-1, false)).toBe(wheelZoom(-100, true));
    expect(wheelZoom(-2, true)).toBeCloseTo(1.02, 3);
    expect(wheelZoom(0, true)).toBe(1);
  });
});
