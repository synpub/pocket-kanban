import type { NoticeWords } from '../i18n/notices';
import type { Notice, Unread } from './answers';

type Said = Pick<Notice, 'kind' | 'title' | 'more' | 'author'>;

export interface Piece {
  readonly text: string;
  /** It is a name. */
  readonly strong: boolean;
}

/** In the place of the names, to find where each language puts them. */
const [NAME, CARD] = ['\u0001', '\u0002'];

/** One notice, in words, with the names apart. */
export function noticePieces(words: NoticeWords, { kind, title, more, author }: Said): readonly Piece[] {
  const names = new Map([[NAME, author ?? words.formerMember], [CARD, title]]);
  const pieces = words.said[kind](NAME!, CARD!).split(/([\u0001\u0002])/).filter(Boolean).map((text): Piece => ({ text: names.get(text) ?? text, strong: names.has(text) }));
  return more ? [...pieces, { text: ` ${words.andMore(more)}`, strong: false }] : pieces;
}

export const noticeText = (words: NoticeWords, said: Said): string => noticePieces(words, said).map(({ text }) => text).join('');

export interface Alert {
  readonly title: string;
  readonly body: string;
  /** Where it leads to, if it is about only one card. */
  readonly card: Pick<Notice, 'board' | 'card'> | null;
}

/** How many of them are told in a system notification. */
const LINES = 3;

/** One system notification for all that is new (F2-284). They may be more than those that are known here. */
export function alertFor(words: NoticeWords, news: Unread['latest'], total = news.length): Alert {
  const [first] = news;
  const isOne = total === news.length && new Set(news.map(({ board, card }) => `${board} ${card}`)).size === 1;
  return {
    title: total === 1 ? first!.boardName : words.several(total),
    body: news.slice(0, LINES).map((notice) => noticeText(words, notice)).join('\n'),
    card: isOne ? { board: first!.board, card: first!.card } : null,
  };
}
