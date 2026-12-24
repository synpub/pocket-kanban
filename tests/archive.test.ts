import { describe, expect, it } from 'vitest';
import { allCardsIn, purge, restoreCard, searchArchive } from '../src/board/archive';
import { cardsIn } from '../src/model/select';
import { id, run, sample } from './helpers';

const CARD = id('card');
const TODO = id('todo');
const cardIn = run(sample(), [{ t: 'card.archive', id: CARD }]);
const bothIn = run(cardIn, [{ t: 'col.archive', id: TODO }]);

describe('the archive', () => {
  it('is searched by the words of cards and columns', () => {
    const state = run(bothIn, [{ t: 'card.add', id: id('other'), col: TODO, pos: 'a1', title: 'Went with it' }]);
    const found = (text: string) => { const { columns, cards } = searchArchive(state, text); return [...columns.map((col) => col.name), ...cards.map((card) => card.title)]; };
    expect(found('')).toEqual(['To do', 'Fix login']);
    expect(found('steps')).toEqual(['To do', 'Fix login']);
    expect(found('went')).toEqual(['To do']);
    expect(found('nothing')).toEqual([]);
    expect(allCardsIn(state, TODO)).toHaveLength(2);
  });
  it('gives a card back to its column', () => {
    const state = run(cardIn, restoreCard(cardIn, CARD));
    expect(cardsIn(state, TODO).map((card) => card.id)).toEqual([CARD]);
    expect(restoreCard(state, CARD)).toEqual([]);
    expect(restoreCard(state, id('gone'))).toEqual([]);
  });
  it('never gives it back where nobody would see it', () => {
    const elsewhere = run(bothIn, restoreCard(bothIn, CARD));
    expect(cardsIn(elsewhere, id('done')).map((card) => card.id)).toEqual([CARD]);
    expect(elsewhere.cols[TODO]!.archived).toBe(true);
    const empty = run(bothIn, [{ t: 'col.archive', id: id('done') }]);
    const back = run(empty, restoreCard(empty, CARD));
    expect(back.cols[TODO]!.archived).toBe(false);
    expect(cardsIn(back, TODO)).toHaveLength(1);
  });
  it('deletes forever only what is in it', () => {
    expect(purge(sample(), 'card', CARD)).toEqual([]);
    expect(purge(sample(), 'col', id('gone'))).toEqual([]);
    expect(run(cardIn, purge(cardIn, 'card', CARD)).cards).toEqual({});
    expect(run(bothIn, purge(bothIn, 'col', TODO)).purged).toEqual([TODO, CARD]);
  });
});
