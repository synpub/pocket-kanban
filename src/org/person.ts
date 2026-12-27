import * as v from 'valibot';
import { countLost, countUnsent, forgetPerson, whoIsHere } from '../storage/shared';

/**
 * Who has used the shared boards in this browser. What was being typed is not divided by person, as what is in the
 * database is: only one person at a time can have something here.
 */
const KEY = 'pocket-kanban:person';
const Saved = v.object({ user: v.string(), signedOut: v.boolean() });
export type LastPerson = v.InferOutput<typeof Saved>;

/** What is being typed, or still to be read: see `drafts.ts`, `rescued.ts` and `language-change.ts`. */
const TYPED = ['draft:', 'lost:'] as const;
const typedIn = (store: Storage): readonly string[] =>
  Array.from({ length: store.length }, (_, n) => store.key(n)!).filter((key) => TYPED.some((prefix) => key.startsWith(prefix)));

export function lastPerson(store: Storage = localStorage): LastPerson | null {
  try {
    const saved = v.safeParse(Saved, JSON.parse(store.getItem(KEY) ?? 'null'));
    return saved.success ? saved.output : null;
  } catch {
    return null;
  }
}

/** Whose this tab is. */
const TAB_OF = 'pocket-kanban:tab-of';

/** Whether somebody else was using this tab: what is waiting in it is theirs. */
export const isTabOfOthers = (user: string, session: Storage = sessionStorage): boolean => ![null, user].includes(session.getItem(TAB_OF));

/** From now on what is typed here is theirs. A tab that somebody else had left open may still have something of them. */
export function enters(user: string, store: Storage = localStorage, session: Storage = sessionStorage): void {
  if (session.getItem(TAB_OF) !== user) session.clear();
  session.setItem(TAB_OF, user);
  store.setItem(KEY, JSON.stringify({ user, signedOut: false } satisfies LastPerson));
}

/** The board that was open, to find it again the next time. */
const LAST_BOARD = 'pocket-kanban:last-board';
export const lastBoard = (store: Storage = localStorage): string | null => store.getItem(LAST_BOARD);
export const rememberBoard = (id: string, store: Storage = localStorage): void => store.setItem(LAST_BOARD, id);

/** Calls back when, from another tab, that person signs out, or somebody else comes in. */
export function watchPerson(user: string, onChange: () => void): void {
  addEventListener('storage', ({ key }) => {
    if (key !== KEY) return;
    const last = lastPerson();
    if (last?.user !== user || last.signedOut) onChange();
  });
}

/** What would be lost by deleting everything of a person from this browser (F2-263). */
export async function leftBy(server: string, user: string, store: Storage = localStorage): Promise<number> {
  const [unsent, lost] = await Promise.all([countUnsent(server, user), countLost(server, user)]);
  return unsent + lost + (lastPerson(store)?.user === user ? typedIn(store).length : 0);
}

/** Nothing of theirs stays here (F2-238). */
export async function forgetEverything(server: string, user: string, store: Storage = localStorage, session: Storage = sessionStorage): Promise<void> {
  if (lastPerson(store)?.user === user) {
    [...typedIn(store), LAST_BOARD].forEach((key) => store.removeItem(key));
    // Another tab may still be saving what it had: the next page that opens deletes that too.
    store.setItem(KEY, JSON.stringify({ user, signedOut: true } satisfies LastPerson));
  }
  session.clear();
  await forgetPerson(server, user);
}

/** Those who have, or may have, something here, apart from one. */
export async function othersHere(server: string, user: string | null, store: Storage = localStorage): Promise<readonly string[]> {
  const last = lastPerson(store);
  // What the last one was typing may also be in `sessionStorage`.
  const here = new Set([...await whoIsHere(server), ...(last && (!last.signedOut || typedIn(store).length) ? [last.user] : [])]);
  return [...here].filter((other) => other !== user);
}
