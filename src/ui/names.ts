import { t } from '../i18n';
import { isUser } from '../model/schema';
import type { BoardState, Person } from '../model/types';

/** An erased name is only a dash in the data: each interface says it in its own language (F2-226). */
export const personName = ({ name, erased }: Pick<Person, 'name' | 'erased'>): string => (erased ? t.org.formerMember : name);

/**
 * Who did something. `me` is null on a local board, where there is nobody else. On a shared one, a name typed in by hand
 * says that it is not an account: it comes from a board that was copied there, and anybody could have typed it (F2-245).
 */
export function authorName(state: BoardState, author: string | null, me: string | null): string {
  if (author === me) return t.history.you;
  if (author === null) return t.org.automatic;
  const person = state.people[author] ?? state.people[state.merged[author] ?? ''];
  if (!person) return t.history.somebody;
  return me === null || isUser(author) ? personName(person) : t.org.noAccount(personName(person));
}
