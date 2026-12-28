import * as v from 'valibot';
import { FIELDS } from '../../src/model/schema';
import { NOTICE_KINDS } from '../../src/org/notices';
import { isPushService } from '../../src/org/push-services';
import { NICKNAME } from '../../src/org/nicknames';
import { SERVER_LIMITS } from './limits';
import { Refused } from './refused';

const wellFormed = v.check<string, string>((text) => text.isWellFormed(), 'broken text');
/** One line: no control characters, which could hide something. */
const line = (max: number) => v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max), v.regex(/^\P{Cc}*$/u), wellFormed);
const description = v.pipe(v.string(), v.maxLength(SERVER_LIMITS.description), wellFormed);
const may = v.exactOptional;

const personName = line(SERVER_LIMITS.personName);
const nickname = v.pipe(v.string(), v.trim(), v.toLowerCase(), v.regex(NICKNAME));
/** Only a limit to the work: whether it is good enough is up to acceptPassword. */
const password = v.pipe(v.string(), v.maxLength(1_000), wellFormed);
const secret = v.pipe(v.string(), v.regex(/^[\w-]{43}$/));
const user = v.pipe(v.string(), v.regex(/^u:[A-Za-z0-9]{12}$/));
const rights = v.picklist(['edit', 'read']);
const board = FIELDS.board;

/** The parts of the addresses of the requests. */
export const IDS = { user, board, session: FIELDS.id, invitation: FIELDS.id, sha: FIELDS.sha } as const;

const person = { firstName: personName, lastName: personName, nickname, password };
const org = v.strictObject({ name: line(SERVER_LIMITS.orgName), description });
const boardName = v.pipe(v.string(), v.trim(), FIELDS.name);
const invited = { firstName: personName, lastName: personName };
const invitedTo = v.pipe(
  v.array(v.strictObject({ id: board, rights })), v.maxLength(SERVER_LIMITS.boards),
  v.check((boards) => new Set(boards.map(({ id }) => id)).size === boards.length, 'repeated board'),
);

export const BODIES = {
  token: v.strictObject({ token: secret }),
  setup: v.strictObject({ token: secret, ...person, org: may(org) }),
  setupPassword: v.strictObject({ token: secret, user, password }),
  proof: v.strictObject({ challenge: secret }),
  signIn: v.strictObject({ nickname: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.maxLength(100)), password }),
  secret: v.strictObject({ secret }),
  accept: v.strictObject({ secret, ...person }),
  useReset: v.strictObject({ secret, password }),
  profile: v.strictObject({ firstName: may(personName), lastName: may(personName) }),
  nickname: v.strictObject({ nickname, password }),
  lookAtNickname: v.strictObject({ nickname }),
  leave: v.strictObject({ password }),
  password: v.strictObject({ current: password, password }),
  org: v.partial(org),
  board: v.strictObject({ name: boardName, description: may(description, ''), color: may(v.nullable(FIELDS.color), null) }),
  boardChange: v.strictObject({ name: may(boardName), description: may(description), color: may(v.nullable(FIELDS.color)) }),
  contents: v.strictObject({ files: v.pipe(v.array(FIELDS.sha), v.maxLength(SERVER_LIMITS.copiedFiles)) }),
  access: v.strictObject({ access: v.pipe(v.array(v.strictObject({ user, rights })), v.maxLength(SERVER_LIMITS.users)) }),
  typedName: v.strictObject({ name: v.pipe(v.string(), v.trim()) }),
  rights: v.strictObject({ rights: v.nullable(rights) }),
  role: v.strictObject({ role: v.picklist(['admin', 'user']) }),
  removal: v.strictObject({ erase: may(v.boolean(), false) }),
  /** The kinds of notices that they want from a board. */
  wishes: v.strictObject({ kinds: v.pipe(v.array(v.picklist(NOTICE_KINDS)), v.maxLength(NOTICE_KINDS.length)) }),
  readNotices: v.union([v.strictObject({ board, card: FIELDS.id }), v.strictObject({ until: v.pipe(v.number(), v.integer(), v.minValue(0)) })]),
  push: v.strictObject({ endpoint: v.pipe(v.string(), v.maxLength(1_000), v.check(isPushService, 'not a push service')) }),
  invitation: v.variant('role', [
    v.strictObject({ ...invited, role: v.literal('admin') }),
    v.strictObject({ ...invited, role: v.literal('user'), boards: invitedTo }),
  ]),
} as const;

/** What follows the ? in an address, where everything is text. */
const count = (max: number) => v.pipe(v.string(), v.regex(/^\d{1,15}$/), v.transform(Number), v.minValue(1), v.maxValue(max));
export const QUERIES = {
  history: v.strictObject({ before: may(count(2 ** 48), String(2 ** 48)), count: may(count(SERVER_LIMITS.historyPage), String(SERVER_LIMITS.historyPage)), card: may(FIELDS.id) }),
} as const;

export type Input<K extends keyof typeof BODIES> = v.InferOutput<(typeof BODIES)[K]>;
export type Rights = v.InferOutput<typeof rights>;
export type Role = Input<'role'>['role'];

export function parseInput<S extends v.GenericSchema>(schema: S, input: unknown): v.InferOutput<S> {
  const result = v.safeParse(schema, input, { abortEarly: true });
  if (result.success) return result.output;
  const { path, expected } = result.issues[0];
  // The name of a field that does not exist comes from outside: it is not sent back.
  throw new Refused('invalid', path && expected !== 'never' ? { field: path.map(({ key }) => String(key)).join('.') } : {});
}
