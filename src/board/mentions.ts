import { LIMITS } from '../model/limits';

/** Somebody who can be mentioned, as everybody sees them. */
export interface Mentionable { readonly id: string; readonly name: string; readonly nickname?: string }

const isPartOfWord = (character: string | undefined): boolean => character !== undefined && /[\p{L}\p{N}_]/u.test(character);

interface Found { readonly at: number; readonly end: number; readonly id: string; readonly name: string }

/** What can follow the `@`: a nickname, where capitals make no difference, or a whole name. */
interface Handle { readonly id: string; readonly name: string; readonly length: number; readonly isAt: (text: string, at: number) => boolean }

const byName = ({ id, name }: Mentionable): Handle => ({
  id, name, length: name.length, isAt: (text, at) => text.startsWith(name, at) && !isPartOfWord(text[at + name.length]),
});
/** A longer nickname that nobody has is not this one; a full stop after it is only the end of a sentence. */
const byNickname = ({ id, name }: Mentionable, nickname: string): Handle => ({
  id, name, length: nickname.length,
  isAt: (text, at) => text.slice(at, at + nickname.length).toLowerCase() === nickname && !/^[._-]*[\p{L}\p{N}_]/u.test(text.slice(at + nickname.length)),
});

/** Where people are mentioned in a text without formatting: `@` and their nickname, or their whole name. Of two that begin in the same way, the longer one. */
export function findMentions(text: string, people: readonly Mentionable[]): readonly Found[] {
  const longest = people.flatMap((person) => [...(person.nickname ? [byNickname(person, person.nickname)] : []), ...(person.name ? [byName(person)] : [])]).toSorted((a, b) => b.length - a.length);
  const found: Found[] = [];
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    // As in an address of email.
    if (isPartOfWord(text[at - 1])) continue;
    const here = longest.filter(({ isAt }) => isAt(text, at + 1));
    // Two people with the same name are both mentioned: nobody could tell which one was meant.
    for (const { id, name, length } of here) if (length === here[0]!.length) found.push({ at, end: at + 1 + length, id, name });
  }
  return found;
}

export const mentionsIn = (text: string, people: readonly Mentionable[]): readonly string[] =>
  [...new Set(findMentions(text, people).map(({ id }) => id))].slice(0, LIMITS.mentions);

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** What is being typed after an `@`, just before the cursor. Null if it is not the beginning of a mention. */
export function mentionBefore(text: string): string | null {
  const [, query = null] = /(?:^|[^\p{L}\p{N}_])@([^@\n]{0,60})$/u.exec(text) ?? [];
  return query === null || /^\s|\s\s/.test(query) ? null : query;
}

const SHOWN = 8;
/** Those whose nickname or name, or one of its words, begins like that. */
export function matching<T extends Mentionable>(people: readonly T[], query: string): readonly T[] {
  const wanted = plain(query);
  const starts = ({ name, nickname = '' }: T): boolean => nickname.startsWith(wanted) || plain(name).startsWith(wanted);
  const others = people.filter((person) => !starts(person) && plain(person.name).split(/\s+/).some((word) => word.startsWith(wanted)));
  return [...people.filter(starts), ...others].slice(0, SHOWN);
}
