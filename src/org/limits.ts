import { LIMITS } from '../model/limits';

/** What the server accepts, to be known also by the forms. */
export const ORG_LIMITS = {
  /** First and last name, with a space between them, must fit in the name of a person on a board. */
  personName: Math.floor((LIMITS.name - 1) / 2),
  orgName: 80,
  description: 1_000,
  nickname: 30,
  shortestPassword: 10,
  longestPassword: 128,
} as const;
