import { generateNKeysBetween } from 'fractional-indexing';
import { t } from '../i18n';
import { newId } from '../model/ids';
import type { Op } from '../model/schema';
import { settings, type NewColumn, type Settings } from './settings';

/** The columns of a new board: those the user has chosen, or the usual ones in the language in use. */
export function newColumns({ columns }: Pick<Settings, 'columns'> = settings()): readonly NewColumn[] {
  const { toDo, doing, done } = t.column.initial;
  return columns ?? [{ name: toDo, done: false }, { name: doing, done: false }, { name: done, done: true }];
}

/** What adds them to an empty board. */
export function columnOps(columns: readonly NewColumn[] = newColumns()): readonly Op[] {
  const positions = generateNKeysBetween(null, null, columns.length);
  return columns.map(({ name, done }, n) => ({ t: 'col.add', id: newId(), name, pos: positions[n]!, ...(done ? { done } : {}) }));
}
