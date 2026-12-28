import { describe, expect, it } from 'vitest';
import type { BoardState } from '../src/model/types';
import { authorName } from '../src/ui/names';
import { id, run, sample, USER, USER2 } from './helpers';

const state: BoardState = { ...sample(), people: { ...sample().people, [USER]: { id: USER, name: 'Mario Rossi' } } };
const asMario = run(state, [{ t: 'person.set', id: id('anna'), name: 'Mario Rossi' }]);

describe('who did something', () => {
  it('is never taken for somebody with an account, on a shared board', () => {
    expect(authorName(asMario, USER, USER2)).toBe('Mario Rossi');
    expect(authorName(asMario, id('anna'), USER2)).toBe('Mario Rossi (no account)');
    // Also after being matched to the account: nobody has checked it.
    const merged = run(state, [{ t: 'person.merge', from: id('anna'), to: USER }]);
    expect(authorName(merged, id('anna'), USER2)).toBe('Mario Rossi (no account)');
  });

  it('is only a name on a local board, where nobody has an account', () => {
    expect(authorName(asMario, id('anna'), null)).toBe('Mario Rossi');
    expect(authorName(run(state, [{ t: 'person.merge', from: id('anna'), to: id('luca') }]), id('anna'), null)).toBe('Luca');
    expect(authorName(state, null, null)).toBe('You');
    expect(authorName(state, id('nobody'), null)).toBe('Somebody');
  });
});
