/** Part of the protocol: every client must refuse the same ops. Lengths are in UTF-16 code units. */
export const LIMITS = {
  name: 80,
  title: 200,
  description: 10_000,
  boardDescription: 1_000,
  comment: 4_000,
  checklistText: 200,
  fileName: 120,
  mime: 100,
  position: 100,
  fileSize: 20 * 1024 * 1024,
  columns: 50,
  labels: 50,
  /** Typed in by hand. */
  people: 200,
  cards: 5_000,
  cardLabels: 20,
  cardPeople: 20,
  checklists: 20,
  /** In each checklist. */
  checks: 100,
  comments: 500,
  /** In each card, those that can still come back. */
  deletedComments: 500,
  files: 50,
  mentions: 20,
  /** On a shared board, as JSON and without the content of its files. */
  sharedCard: 2_000_000,
} as const;

export const COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'gray'] as const;

/** How long the content of a file is kept after it was removed, so that it can come back (C-38). */
export const KEPT_FOR = 30 * 24 * 60 * 60_000;
