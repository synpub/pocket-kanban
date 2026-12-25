import { t } from '../i18n';
import { settings, type NewColumn, type Settings } from './settings';

/** The columns of a new board: those the user has chosen, or the usual ones in the language in use. */
export function newColumns({ columns }: Pick<Settings, 'columns'> = settings()): readonly NewColumn[] {
  const { toDo, doing, done } = t.column.initial;
  return columns ?? [{ name: toDo, done: false }, { name: doing, done: false }, { name: done, done: true }];
}
