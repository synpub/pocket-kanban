import { grammarOf } from '../grammar';
import type { NoticeWords } from './en';

const { quote: q, count, number } = grammarOf('es', '“', '”');

export const notices: NoticeWords = {
  title: 'Notificaciones',
  unread: (n: number): string => `${number(n)} sin leer`,
  isUnread: 'Sin leer',
  none: 'Nada por ahora.',
  noneText: 'Aquí encontrarás lo que hacen los demás y te concierne.',
  readAll: 'Marcar todas como leídas',
  tabs: { list: 'Todas', settings: 'De qué avisarme' },
  formerMember: 'Antiguo miembro',
  said: {
    mentioned: (name: string, card: string): string => `${name} te ha mencionado en ${q(card)}`,
    assigned: (name: string, card: string): string => `${name} te ha asignado ${q(card)}`,
    done: (name: string, card: string): string => `${name} ha completado ${q(card)}`,
    commented: (name: string, card: string): string => `${name} ha comentado ${q(card)}`,
    created: (name: string, card: string): string => `${name} ha añadido ${q(card)}`,
  },
  andMore: (n: number): string => `y ${count(n, 'tarjeta más', 'tarjetas más')}`,
  board: 'Tablero',
  when: 'Avisarme cuando',
  whenText: 'Nunca recibes avisos de lo que haces tú.',
  wishes: {
    assigned: 'Se me asigna una tarjeta',
    mentioned: 'Alguien me menciona',
    done: 'Una tarjeta pasa a una columna de tarjetas completadas',
    created: 'Se añade una tarjeta',
    commented: 'Se escribe un comentario',
  },
  system: 'Avisos del sistema',
  systemWeb: 'Llegan también con esta página cerrada, si el navegador está abierto. Los entrega quien hace tu navegador: ve que hay algo nuevo, pero no qué.',
  systemExtension: 'Llegan también cuando no hay ningún tablero abierto, en menos de 5 minutos.',
  turnOn: 'Mostrarlos en este ordenador',
  denied: 'El navegador no permite los avisos desde aquí. Puedes cambiarlo en su configuración.',
  impossible: 'Este navegador no puede recibirlos.',
  gone: 'Esta tarjeta ya no está en el tablero.',
  several: (n: number): string => `${count(n, 'notificación nueva', 'notificaciones nuevas')}`,
  something: 'Hay algo nuevo.',
  mention: 'Personas que mencionar',
};
