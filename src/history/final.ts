import type { OpType } from '../model/schema';

/** These cannot be undone, and undoing never does them. */
export const FINAL: ReadonlySet<OpType> = new Set(['card.purge', 'col.purge', 'person.merge', 'person.erase']);
