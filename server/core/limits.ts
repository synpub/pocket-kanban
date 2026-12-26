import { LIMITS } from '../../src/model/limits';

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const SERVER_LIMITS = {
  /** First and last name, with a space between them, must fit in the name of a person on a board. */
  personName: Math.floor((LIMITS.name - 1) / 2),
  orgName: 80,
  description: 1_000,
  users: LIMITS.people,
  boards: 100,
  /** For each user: beyond these, the one used least recently ends. The last use is known to the nearest hour. */
  sessions: 20,
  /** For each user, as above. */
  devices: 20,
  /** In bytes. For each board, one of the objects of the free plan: at 1 GB, Cloudflare itself would refuse to write. */
  boardSpace: 900 * 1024 ** 2,
  /**
   * In characters. For each board, what is on it now, without the history: an object has 128 MB of memory for everything.
   * A thousand cards with long texts take about one million.
   */
  boardState: 10_000_000,
  /** For each person, on each board: tabs and devices. */
  connections: 20,
  /** For each person, how many files can arrive at the same moment where each of them is kept. */
  uploads: 4,
  /** All the attachments kept in the database (F2-271). */
  filesSpace: 3 * 1024 ** 3,
  /** How many actions at a time. */
  historyPage: 50,
  /** In bytes, for the requests of this API. */
  body: 64 * 1024,
} as const;

export const LASTS = {
  setupToken: DAY,
  invitation: 7 * DAY,
  /** Expired invitations stay in the list for a while, so that the admin can make a new link. */
  expiredInvitation: 30 * DAY,
  reset: DAY,
  session: 30 * DAY,
  /** To open the connection of a board. */
  ticket: 30_000,
  /** Then it needs another ticket. */
  connection: DAY,
  /** What was sent and never used, or is no longer needed by any board. */
  unusedFile: DAY,
  /** The last use of a session is written at most this often: rows written are limited each day. */
  sessionTouch: HOUR,
  /** From the last time that somebody has signed in from there. */
  device: 180 * DAY,
  /** From the first failure. */
  attempts: DAY,
  /** How often the old ones are deleted. */
  attemptsCleaning: HOUR,
} as const;
