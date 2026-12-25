import type { BoardState } from './types';

export const emptyState = (id: string): BoardState => ({
  id,
  name: '',
  color: null,
  notify: { assigned: true, mentioned: true, completed: true, created: false, commented: false },
  cols: {},
  cards: {},
  labels: {},
  people: {},
  purged: [],
  merged: {},
});
