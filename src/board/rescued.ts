import * as v from 'valibot';
import { newId } from '../model/ids';
import { TAB } from './tabs';

/** Words of the user that have no place any more. They are kept until the user has seen them. */
export interface Rescued {
  readonly id: string;
  /** What happened. */
  readonly why: string;
  readonly words: readonly string[];
}

const PREFIX = 'lost:';
const Saved = v.object({ why: v.string(), words: v.array(v.string()) });

const entries = (store: Storage): readonly { readonly key: string; readonly tab: string; readonly id: string }[] =>
  Array.from({ length: store.length }, (_, n) => store.key(n)!).filter((key) => key.startsWith(PREFIX)).map((key) => {
    const [tab = '', id = ''] = key.slice(PREFIX.length).split(':');
    return { key, tab, id };
  });

export function rescue(why: string, words: readonly string[], store: Storage = localStorage, tab = TAB): Rescued {
  const id = newId();
  try {
    store.setItem(`${PREFIX}${tab}:${id}`, JSON.stringify({ why, words }));
  } catch {
    // Full: the message is still shown.
  }
  return { id, why, words };
}

export const forget = (id: string, store: Storage = localStorage, tab = TAB): void => store.removeItem(`${PREFIX}${tab}:${id}`);

export const rescuedTabs = (store: Storage = localStorage, tab = TAB): readonly string[] =>
  entries(store).map((entry) => entry.tab).filter((other) => other !== tab);

/** Takes over what a closed tab was still showing. */
export function adoptRescued(from: string, store: Storage = localStorage, tab = TAB): readonly Rescued[] {
  return entries(store).filter((entry) => entry.tab === from).flatMap(({ key }) => {
    const text = store.getItem(key) ?? '';
    store.removeItem(key);
    try {
      const { why, words } = v.parse(Saved, JSON.parse(text));
      return [rescue(why, words, store, tab)];
    } catch {
      return [];
    }
  });
}
