/**
 * What a person can be told about (F2-280). Of one change to a card, each person is told only the first of these that
 * they want.
 */
export const NOTICE_KINDS = ['mentioned', 'assigned', 'done', 'commented', 'created'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** For who has not chosen anything else. */
export const USUAL_WISHES: readonly NoticeKind[] = ['mentioned', 'assigned', 'done'];

/** Always in the same order, to be compared. */
export const inOrder = (kinds: readonly NoticeKind[]): readonly NoticeKind[] => NOTICE_KINDS.filter((kind) => kinds.includes(kind));
export const areUsual = (kinds: readonly NoticeKind[]): boolean => inOrder(kinds).join() === inOrder(USUAL_WISHES).join();

export const NOTICE_LIMITS = {
  /** How many are kept for each person, and for how long. */
  kept: 200,
  lasts: 90 * 24 * 60 * 60_000,
  /** How many of those not read yet are told together with their number. */
  latest: 10,
} as const;
