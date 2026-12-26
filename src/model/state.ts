import type { BoardState } from './types';

export const emptyState = (id: string): BoardState => ({
  id,
  name: '',
  description: '',
  color: null,
  cols: {},
  cards: {},
  labels: {},
  people: {},
  purged: [],
  merged: {},
});
