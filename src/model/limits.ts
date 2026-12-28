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
  /** The cards that a card depends on. */
  needs: 50,
  whiteboards: 20,
  /** On each whiteboard. */
  notes: 500,
  mentions: 20,
  /** On a shared board, as JSON and without the content of its files. */
  sharedCard: 2_000_000,
} as const;

export const COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'gray'] as const;

/** What a whiteboard can have behind its notes: chosen when it is created, for good (C-18). */
export const BACKGROUNDS = ['blank', 'business-model', 'value-proposition'] as const;

/** The size of every whiteboard, and the side of a note. */
export const WHITEBOARD = { width: 1_600, height: 1_000, note: 140 } as const;

/** How long the content of a file is kept after it was removed, so that it can come back (C-38). */
export const KEPT_FOR = 30 * 24 * 60 * 60_000;
