import { findMentions, mentionsIn, type Mentionable } from '../board/mentions';
import { isUser, type Op } from '../model/schema';
import type { BoardState } from '../model/types';
import type { CardContext } from './detail/section';
import { el } from './dom';
import { plainText } from './rich/mention-list';
import { fromMarkdown } from './rich/parse';

/** All those who have an account, except for `me`: also who can no longer see the board, but was mentioned when they could. */
export const mentionable = (state: BoardState, me: string | null): readonly Mentionable[] =>
  Object.values(state.people).filter(({ id, erased }) => isUser(id) && !erased && id !== me);

type Around = Pick<CardContext, 'people' | 'me'>;

/** Who can see the board now, by name. On a local board there is nobody to tell. */
export function peopleToMention({ people, me }: Around, state: () => BoardState): (() => Promise<readonly Mentionable[]>) | undefined {
  if (!people) return undefined;
  return async () => {
    const all = mentionable(state(), me);
    try {
      const seeing = new Set(await people());
      return all.filter(({ id }) => seeing.has(id));
    } catch {
      // Without a connection: the server tells only who can see the board.
      return all;
    }
  };
}

/** Whom a text mentions, apart from who writes it. Their own name too has to be recognized, or a shorter one could be found in it. */
export const mentionedIn = (plain: string, state: BoardState, me: string | null): readonly string[] =>
  mentionsIn(plain, mentionable(state, null)).filter((id) => id !== me);

/** Only those that the description did not mention before: it saves itself many times while it is being written. */
export function withMentions(op: Op, state: BoardState, me: string | null): Op {
  if (op.t !== 'card.set' || typeof op.desc !== 'string') return op;
  const mentioned = (text: string): readonly string[] => mentionedIn(plainText(fromMarkdown(text)), state, me);
  const before = mentioned(state.cards[op.id]?.desc ?? '');
  const mentions = mentioned(op.desc).filter((person) => !before.includes(person));
  return mentions.length ? { ...op, mentions } : op;
}

/** Makes the mentions stand out in a text that is already on the page. */
export function markMentions<T extends Node>(text: T, state: BoardState): T {
  const people = mentionable(state, null);
  const nodes = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  while (nodes.nextNode()) if (!nodes.currentNode.parentElement?.closest('code, pre, a')) found.push(nodes.currentNode as Text);
  for (const node of found) {
    const { data } = node;
    let from = 0;
    const parts: (Node | string)[] = [];
    for (const { at, end, name } of findMentions(data, people)) {
      // Two people with the same name are in the same place.
      if (at < from) continue;
      parts.push(data.slice(from, at), el('span', { class: 'mention', text: data.slice(at, end), attrs: { title: name } }));
      from = end;
    }
    if (from) node.replaceWith(...parts, data.slice(from));
  }
  return text;
}
