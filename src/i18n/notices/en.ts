import { grammarOf } from '../grammar';

const { quote: q, count, number } = grammarOf('en', '“', '”');

/** What people are told about, in the list and in the system notifications. Apart from the rest: the service worker of the web app needs only these. */
export const notices = {
  title: 'Notifications',
  /** Of the button that opens them. */
  unread: (n: number): string => `${number(n)} unread`,
  isUnread: 'Unread',
  none: 'Nothing yet.',
  noneText: 'Here you will find what the others do that is about you.',
  readAll: 'Mark all as read',
  tabs: { list: 'All', settings: 'What to tell me' },
  /** Instead of a name that was erased. */
  formerMember: 'Former member',
  /** Who did what. */
  said: {
    mentioned: (name: string, card: string): string => `${name} mentioned you on ${q(card)}`,
    assigned: (name: string, card: string): string => `${name} assigned ${q(card)} to you`,
    done: (name: string, card: string): string => `${name} completed ${q(card)}`,
    commented: (name: string, card: string): string => `${name} commented on ${q(card)}`,
    created: (name: string, card: string): string => `${name} added ${q(card)}`,
  },
  /** After one of those above, if it happened to other cards too. */
  andMore: (n: number): string => `and ${count(n, 'other card', 'other cards')}`,
  board: 'Board',
  when: 'Tell me when',
  whenText: 'You are never told about what you do yourself.',
  wishes: {
    assigned: 'A card is assigned to me',
    mentioned: 'Somebody mentions me',
    done: 'A card moves to a column of completed cards',
    created: 'A card is added',
    commented: 'A comment is written',
  },
  system: 'System notifications',
  systemWeb: 'They arrive also when this page is closed, if the browser is open. The company that makes your browser delivers them: it sees that there is something new, not what.',
  systemExtension: 'They arrive also when no board is open, within 5 minutes.',
  turnOn: 'Show them on this computer',
  denied: 'The browser does not allow notifications from here. You can change this in its settings.',
  impossible: 'This browser cannot receive them.',
  gone: 'This card is no longer on the board.',
  /** The title of a system notification. */
  several: (n: number): string => `${count(n, 'new notification', 'new notifications')}`,
  something: 'There is something new.',
  /** The people that can be mentioned, while writing a comment. */
  mention: 'People to mention',
};

export type NoticeWords = typeof notices;
