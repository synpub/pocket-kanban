import { t } from '../i18n';
import type { BoardState, Person } from '../model/types';

/** An erased name is only a dash in the data: each interface says it in its own language (F2-226). */
export const personName = ({ name, erased }: Pick<Person, 'name' | 'erased'>): string => (erased ? t.org.formerMember : name);

/** Who did something. `me` is null on a local board, where there is nobody else. */
export function authorName(state: BoardState, author: string | null, me: string | null): string {
  if (author === me) return t.history.you;
  if (author === null) return t.org.automatic;
  const person = state.people[author];
  return person ? personName(person) : t.history.somebody;
}
