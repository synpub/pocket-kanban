import { LIMITS } from '../../src/model/limits';
import { ORG_LIMITS } from '../../src/org/limits';

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const SERVER_LIMITS = {
  personName: ORG_LIMITS.personName,
  orgName: ORG_LIMITS.orgName,
  description: ORG_LIMITS.description,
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
  /** In bytes, everything together. The free plan has 5 GB: the rest is for what grows between a count and the next. */
  serverSpace: 4_800_000_000,
  /** How many actions at a time. */
  historyPage: 50,
  /** How many contents of a copied board are asked for at a time: each is a call, and they are limited. */
  copiedFiles: 100,
  /** How many messages to the push services at a time: on the free plan a request can make 50 calls (F2-285). */
  pushes: 40,
  /** How many times in a row a push service that does not answer is tried for the same news. */
  pushTries: 5,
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
  /** A copy of a local board that nobody goes on with. */
  copy: DAY,
  /** To connect an extension. */
  connectionCode: 10 * MINUTE,
  /** To open the connection of a board. */
  ticket: 30_000,
  /** Then it needs another ticket. */
  connection: DAY,
  /** What was sent and never used, or is no longer needed by any board. */
  unusedFile: DAY,
  /** After it was moved elsewhere: somebody may still be reading it. */
  leavingFile: HOUR,
  /** The last use of a session is written at most this often: rows written are limited each day. */
  sessionTouch: HOUR,
  /** From the last time that somebody has signed in from there. */
  device: 180 * DAY,
  /** From the first failure. */
  attempts: DAY,
  /** A board that has no room, because the whole server has none, asks again after this time. */
  noRoom: HOUR,
  /** Several events close together make one system notification (F2-284). */
  gathering: 10_000,
  /** A push service that did not answer is tried again after this time. */
  pushRetry: 5 * MINUTE,
  /** How long a push service goes on trying, in seconds: then the news is old. */
  pushed: 24 * 60 * 60,
  /** How often the old ones are deleted. */
  attemptsCleaning: HOUR,
} as const;
