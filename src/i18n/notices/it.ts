import { grammarOf } from '../grammar';
import type { NoticeWords } from './en';

const { quote: q, count, number } = grammarOf('it', '“', '”');

export const notices: NoticeWords = {
  title: 'Notifiche',
  unread: (n: number): string => `${number(n)} da leggere`,
  isUnread: 'Da leggere',
  none: 'Ancora niente.',
  noneText: 'Qui troverai quello che fanno gli altri e che ti riguarda.',
  readAll: 'Segna tutte come lette',
  tabs: { list: 'Tutte', settings: 'Di cosa avvisarmi' },
  formerMember: 'Ex membro',
  said: {
    mentioned: (name: string, card: string): string => `${name} ti ha menzionato su ${q(card)}`,
    assigned: (name: string, card: string): string => `${name} ti ha assegnato ${q(card)}`,
    done: (name: string, card: string): string => `${name} ha completato ${q(card)}`,
    commented: (name: string, card: string): string => `${name} ha commentato ${q(card)}`,
    created: (name: string, card: string): string => `${name} ha aggiunto ${q(card)}`,
  },
  andMore: (n: number): string => `e ${count(n, 'altra scheda', 'altre schede')}`,
  board: 'Bacheca',
  when: 'Avvisami quando',
  whenText: 'Non ricevi mai avvisi per quello che fai tu.',
  wishes: {
    assigned: 'Mi viene assegnata una scheda',
    mentioned: 'Qualcuno mi menziona',
    done: 'Una scheda passa in una colonna di schede completate',
    created: 'Viene aggiunta una scheda',
    commented: 'Viene scritto un commento',
  },
  system: 'Avvisi di sistema',
  systemWeb: 'Arrivano anche quando questa pagina è chiusa, se il browser è aperto. Li consegna chi produce il tuo browser: vede che c’è qualcosa di nuovo, non che cosa.',
  systemExtension: 'Arrivano anche quando nessuna bacheca è aperta, entro 5 minuti.',
  turnOn: 'Mostrali su questo computer',
  denied: 'Il browser non permette gli avvisi da qui. Puoi cambiarlo nelle sue impostazioni.',
  impossible: 'Questo browser non può riceverli.',
  gone: 'Questa scheda non è più sulla bacheca.',
  several: (n: number): string => `${count(n, 'nuova notifica', 'nuove notifiche')}`,
  something: 'C’è qualcosa di nuovo.',
  mention: 'Persone da menzionare',
};
