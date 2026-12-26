import type { Op } from '../../../src/model/schema';
import type { BoardState } from '../../../src/model/types';
import type { BoardNews } from './ports';

/** What the server does to a board when something about its people changes. Who can no longer see it stays, with what they did. */
export function peopleOps(state: BoardState, { people, erased }: Pick<BoardNews, 'people' | 'erased'>): readonly Op[] {
  const known = people.flatMap(({ id, name }): Op[] => {
    const now = state.people[id];
    if (!now) return [{ t: 'person.add', id, name }];
    return now.name === name ? [] : [{ t: 'person.set', id, name }];
  });
  return [...known, ...erased.filter((id) => state.people[id] && !state.people[id].erased).map((id): Op => ({ t: 'person.erase', id }))];
}
