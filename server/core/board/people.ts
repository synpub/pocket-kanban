import type { Op } from '../../../src/model/schema';
import type { BoardState } from '../../../src/model/types';
import type { BoardNews } from './ports';

/** What the server does to a board when something about its people changes. Who can no longer see it stays, with what they did. */
export function peopleOps(state: BoardState, { people, erased }: Pick<BoardNews, 'people' | 'erased'>): readonly Op[] {
  const taken = new Map(people.map(({ id, nickname }) => [nickname, id]));
  // Who can no longer see it may have left their nickname to somebody else.
  const left = Object.values(state.people).filter(({ id, nickname = '' }) => taken.has(nickname) && !people.some((person) => person.id === id))
    .map(({ id, name }): Op => ({ t: 'person.set', id, name }));
  const known = people.flatMap(({ id, name, nickname }): Op[] => {
    const now = state.people[id];
    if (!now) return [{ t: 'person.add', id, name, nickname }];
    return now.name === name && now.nickname === nickname ? [] : [{ t: 'person.set', id, name, nickname }];
  });
  return [...left, ...known, ...erased.filter((id) => state.people[id] && !state.people[id].erased).map((id): Op => ({ t: 'person.erase', id }))];
}
