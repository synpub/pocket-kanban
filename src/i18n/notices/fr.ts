import { grammarOf } from '../grammar';
import type { NoticeWords } from './en';

const { quote: q, count, number } = grammarOf('fr', '«\u00a0', '\u00a0»');

export const notices: NoticeWords = {
  title: 'Notifications',
  unread: (n: number): string => `${number(n)} à lire`,
  isUnread: 'À lire',
  none: 'Rien pour l’instant.',
  noneText: 'Vous trouverez ici ce que font les autres et qui vous concerne.',
  readAll: 'Tout marquer comme lu',
  tabs: { list: 'Toutes', settings: 'De quoi me prévenir' },
  formerMember: 'Ancien membre',
  said: {
    mentioned: (name: string, card: string): string => `${name} vous cite sur ${q(card)}`,
    assigned: (name: string, card: string): string => `${name} vous a attribué ${q(card)}`,
    done: (name: string, card: string): string => `${name} a terminé ${q(card)}`,
    commented: (name: string, card: string): string => `${name} a commenté ${q(card)}`,
    created: (name: string, card: string): string => `${name} a ajouté ${q(card)}`,
  },
  andMore: (n: number): string => `et ${count(n, 'autre carte', 'autres cartes')}`,
  board: 'Tableau',
  when: 'Me prévenir quand',
  whenText: 'Ce que vous faites vous-même ne vous est jamais signalé.',
  wishes: {
    assigned: 'Une carte m’est attribuée',
    mentioned: 'Quelqu’un me cite',
    done: 'Une carte passe dans une colonne de cartes terminées',
    created: 'Une carte est ajoutée',
    commented: 'Un commentaire est écrit',
  },
  system: 'Notifications du système',
  systemWeb: 'Elles arrivent aussi quand cette page est fermée, si le navigateur est ouvert. L’éditeur de votre navigateur les transmet\xa0: il voit qu’il y a du nouveau, mais pas quoi.',
  systemExtension: 'Elles arrivent aussi quand aucun tableau n’est ouvert, en moins de 5 minutes.',
  turnOn: 'Les afficher sur cet ordinateur',
  denied: 'Le navigateur n’autorise pas les notifications d’ici. Vous pouvez changer cela dans ses paramètres.',
  impossible: 'Ce navigateur ne peut pas les recevoir.',
  gone: 'Cette carte n’est plus sur le tableau.',
  several: (n: number): string => `${count(n, 'nouvelle notification', 'nouvelles notifications')}`,
  something: 'Il y a du nouveau.',
  mention: 'Personnes à citer',
};
