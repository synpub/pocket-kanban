import { grammarOf } from '../grammar';
import type { NoticeWords } from './en';

const { quote: q, count, number } = grammarOf('de', '„', '“');

export const notices: NoticeWords = {
  title: 'Benachrichtigungen',
  unread: (n: number): string => `${number(n)} ungelesen`,
  isUnread: 'Ungelesen',
  none: 'Noch nichts.',
  noneText: 'Hier findest du, was andere tun und dich betrifft.',
  readAll: 'Alle als gelesen markieren',
  tabs: { list: 'Alle', settings: 'Worüber ich informiert werde' },
  formerMember: 'Ehemaliges Mitglied',
  said: {
    mentioned: (name: string, card: string): string => `${name} hat dich bei ${q(card)} erwähnt`,
    assigned: (name: string, card: string): string => `${name} hat dir ${q(card)} zugewiesen`,
    done: (name: string, card: string): string => `${name} hat ${q(card)} erledigt`,
    commented: (name: string, card: string): string => `${name} hat ${q(card)} kommentiert`,
    created: (name: string, card: string): string => `${name} hat ${q(card)} hinzugefügt`,
  },
  andMore: (n: number): string => `und ${count(n, 'weitere Karte', 'weitere Karten')}`,
  board: 'Board',
  when: 'Benachrichtige mich, wenn',
  whenText: 'Über das, was du selbst tust, wirst du nie benachrichtigt.',
  wishes: {
    assigned: 'mir eine Karte zugewiesen wird',
    mentioned: 'mich jemand erwähnt',
    done: 'eine Karte in eine Spalte für Erledigtes kommt',
    created: 'eine Karte hinzugefügt wird',
    commented: 'ein Kommentar geschrieben wird',
  },
  system: 'Systembenachrichtigungen',
  systemWeb: 'Sie kommen auch an, wenn diese Seite geschlossen ist, solange der Browser offen ist. Der Hersteller deines Browsers stellt sie zu: Er sieht, dass es etwas Neues gibt, aber nicht, was.',
  systemExtension: 'Sie kommen auch an, wenn kein Board offen ist, innerhalb von 5 Minuten.',
  turnOn: 'Auf diesem Computer anzeigen',
  denied: 'Der Browser erlaubt hier keine Benachrichtigungen. Du kannst das in seinen Einstellungen ändern.',
  impossible: 'Dieser Browser kann sie nicht empfangen.',
  gone: 'Diese Karte ist nicht mehr auf dem Board.',
  several: (n: number): string => `${count(n, 'neue Benachrichtigung', 'neue Benachrichtigungen')}`,
  something: 'Es gibt etwas Neues.',
  mention: 'Personen zum Erwähnen',
};
