import * as v from 'valibot';
import type { Op } from '../model/schema';
import type { BoardState, Card } from '../model/types';
import { TAB } from './tabs';
import { cleanLine } from './text';

/** A text not saved yet, with what was saved when the user changed it. */
export interface Draft {
  readonly text: string;
  readonly base: string;
}

const PREFIX = 'draft:';
const Fields = v.record(v.string(), v.object({ text: v.string(), base: v.string() }));

function read(store: Storage, key: string): Readonly<Record<string, Draft>> {
  try {
    const result = v.safeParse(Fields, JSON.parse(store.getItem(key) ?? '{}'));
    return result.success ? result.output : {};
  } catch {
    return {};
  }
}

interface Place { readonly key: string; readonly board: string; readonly card: string; readonly tab: string }

const placesOf = (store: Storage): readonly Place[] =>
  Array.from({ length: store.length }, (_, n) => store.key(n)!).filter((key) => key.startsWith(PREFIX)).map((key) => {
    const [board = '', card = '', tab = ''] = key.slice(PREFIX.length).split(':');
    return { key, board, card, tab };
  });

/**
 * What is being typed in a card. Unlike the database, localStorage writes at once, even while the
 * page is closing: a text is never only on the screen. Each tab has its own, so that the same card
 * can be open in more than one; those of a tab that closes go to another one, or to the next.
 */
export class Drafts {
  readonly #key: string;

  constructor(readonly board: string, readonly card: string, readonly store: Storage = localStorage, readonly tab = TAB) {
    this.#key = `${PREFIX}${board}:${card}:${tab}`;
  }

  get(field: string): Draft | null {
    const fields = read(this.store, this.#key);
    return Object.hasOwn(fields, field) ? fields[field]! : null;
  }

  all(): readonly (readonly [string, Draft])[] {
    return Object.entries(read(this.store, this.#key));
  }

  set(field: string, draft: Draft | null): void {
    const others = this.all().filter(([name]) => name !== field);
    if (!draft && !others.length) return this.store.removeItem(this.#key);
    try {
      this.store.setItem(this.#key, JSON.stringify(Object.fromEntries(draft ? [...others, [field, draft]] : others)));
    } catch {
      // Full: this is only a safety net, and the text will be saved in the usual way.
    }
  }
}

/** The cards of this tab with something not saved. */
export const drafted = (store: Storage = localStorage, tab = TAB): readonly Drafts[] =>
  placesOf(store).filter((place) => place.tab === tab).map(({ board, card }) => new Drafts(board, card, store, tab));

export const draftTabs = (store: Storage = localStorage, tab = TAB): readonly string[] =>
  [...new Set(placesOf(store).map((place) => place.tab))].filter((other) => other !== tab);

/** On some boards, in any tab. */
const draftsOn = (boards: ReadonlySet<string>, store: Storage): readonly Place[] => placesOf(store).filter(({ board }) => boards.has(board));
export const countDrafts = (boards: ReadonlySet<string>, store: Storage = localStorage): number => draftsOn(boards, store).length;
export const dropDrafts = (boards: ReadonlySet<string>, store: Storage = localStorage): void => draftsOn(boards, store).forEach(({ key }) => store.removeItem(key));

/**
 * Takes over what was being typed in a closed tab. Returns the texts for which there is no place,
 * because this tab has a different one in the same field. `busy` is a card to leave for later.
 */
export function adoptDrafts(from: string, busy: string | null = null, store: Storage = localStorage, tab = TAB): readonly string[] {
  return placesOf(store).filter((place) => place.tab === from && place.card !== busy).flatMap(({ key, board, card }) => {
    const mine = new Drafts(board, card, store, tab);
    const theirs = Object.entries(read(store, key));
    // Before writing them again, so that there is always room.
    store.removeItem(key);
    return theirs.flatMap(([field, draft]) => {
      const text = mine.get(field)?.text;
      if (text === undefined) mine.set(field, draft);
      return text === undefined || text === draft.text ? [] : [draft.text];
    });
  });
}

/** What a draft would change, by the name of its field. */
interface Target {
  /** What is saved now. */
  readonly value: string;
  /** Null if only the user can say when it is ready, as for a comment. */
  readonly op: ((text: string) => Op) | null;
  /** Blank is not allowed. */
  readonly line: boolean;
}

export const FIELD = {
  title: 'title', desc: 'desc', comment: 'comment',
  editedComment: (id: string) => `comment:${id}`,
  checklist: (id: string) => `list:${id}`,
  newCheck: (list: string) => `new:${list}`,
  check: (id: string) => `check:${id}`,
} as const;

function targetOf(card: Card, field: string): Target | null {
  const [kind, id = ''] = field.split(':');
  const find = <T extends { readonly id: string }>(items: readonly T[], value: (item: T) => string, op: ((text: string) => Op) | null): Target | null => {
    const item = items.find((other) => other.id === id);
    return item ? { value: value(item), op, line: true } : null;
  };
  switch (kind) {
    case 'title': return { value: card.title, op: (title) => ({ t: 'card.set', id: card.id, title }), line: true };
    case 'desc': return { value: card.desc, op: (desc) => ({ t: 'card.set', id: card.id, desc }), line: false };
    case 'comment': return id ? find(card.comments, (comment) => comment.text, null) : { value: '', op: null, line: false };
    case 'list': return find(card.checklists, (list) => list.name, (name) => ({ t: 'list.set', card: card.id, id, name }));
    case 'new': return find(card.checklists, () => '', null);
    case 'check': return find(card.checks, (check) => check.text, (text) => ({ t: 'check.set', card: card.id, id, text }));
    default: return null;
  }
}

/** Texts that the page had no time to save before closing, unless what they change has changed since. */
export function pendingOps(state: BoardState, store: Storage = localStorage, tab = TAB): readonly { readonly op: Op; readonly done: () => void }[] {
  return drafted(store, tab).filter((drafts) => drafts.board === state.id).flatMap((drafts) => {
    const card = state.cards[drafts.card];
    return drafts.all().flatMap(([field, draft]) => {
      const target = card && targetOf(card, field);
      if (!target?.op || target.value !== draft.base) return [];
      const text = target.line ? cleanLine(draft.text) : draft.text.toWellFormed();
      if (text === target.value || (target.line && !text)) return [];
      const done = (): void => {
        const now = drafts.get(field);
        // More was typed in the meantime.
        drafts.set(field, now && now.text !== draft.text ? { text: now.text, base: text } : null);
      };
      return [{ op: target.op(text), done }];
    });
  });
}

/**
 * Takes away, and returns, the texts that have lost their place: what they belonged to is gone.
 * With `strict`, also those that would undo a change made after them.
 */
export function takeLost(drafts: Drafts, card: Card | undefined, strict = false): readonly string[] {
  return drafts.all().flatMap(([field, { text, base }]) => {
    const target = card && targetOf(card, field);
    if (target && !(strict && target.op && target.value !== base)) return [];
    drafts.set(field, null);
    return text.trim() && text !== target?.value ? [text] : [];
  });
}
