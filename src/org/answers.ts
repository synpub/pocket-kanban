import * as v from 'valibot';
import { FIELDS } from '../model/schema';
import { NOTICE_KINDS, NOTICE_LIMITS } from './notices';

/** What the server says about the Org. What comes from outside is checked, also when it comes from our server (F2-291). */
/** Longer than any name or description: it only keeps a server from filling the memory. */
const text = v.pipe(v.string(), v.maxLength(2_000));
const id = text;
const time = v.number();
const role = v.picklist(['admin', 'user']);
const rights = v.picklist(['edit', 'read']);
const boardRights = v.object({ id, rights });
const room = v.object({ used: v.number(), limit: v.number() });

export const Nothing = v.unknown();
export const Me = v.object({ id, firstName: text, lastName: text, nickname: text, role });
export const NicknameInfo = v.object({ free: v.boolean() });
/** With its ID and its public key (F2-204). */
export const Server = v.object({ id: FIELDS.board, publicKey: v.pipe(v.string(), v.maxLength(200)), version: v.pipe(v.string(), v.maxLength(100)), protocol: v.number(), ready: v.boolean() });
export const Proof = v.object({ signature: v.pipe(v.string(), v.maxLength(200)) });
export const Org = v.object({ name: text, description: text });
export const Session = v.object({ id, browser: text, createdAt: time, usedAt: time, current: v.boolean(), extension: v.boolean() });
export const SharedBoardInfo = v.object({ id: FIELDS.board, name: text, description: text, color: v.nullable(FIELDS.color), rights });
export const SharedBoardList = v.pipe(v.array(SharedBoardInfo), v.maxLength(1_000));
/** A local board that is being copied. */
export const NewCopy = v.object({ id: FIELDS.board });
export const Copied = v.object({ last: v.number(), done: v.boolean(), board: v.nullable(SharedBoardInfo) });
export const Missing = v.object({ missing: v.array(FIELDS.sha) });
export const ConnectionCode = v.object({ code: v.pipe(v.string(), v.url()), expiresAt: time });
export const Member = v.object({
  id, firstName: text, lastName: text, nickname: v.nullable(text), role, createdAt: time, removedAt: v.nullable(time),
  erased: v.optional(v.literal(true)), boards: v.array(boardRights), reset: v.nullable(v.object({ expiresAt: time, usedAt: v.nullable(time) })),
});
export const Invitation = v.object({
  id, firstName: text, lastName: text, role, boards: v.array(boardRights), createdAt: time, expiresAt: time, expired: v.boolean(),
});
/** The secret of the session stays in the extension (F2-241). */
export const Connected = v.object({ user: Me, session: v.pipe(v.string(), v.regex(/^[\w-]{43}$/)) });
export const NewLink = v.object({ link: v.pipe(v.string(), v.url()), expiresAt: time });
export const InvitationInfo = v.object({ org: Org, firstName: text, lastName: text, role, boards: v.array(text), expiresAt: time });
export const ResetInfo = v.object({ org: text, firstName: text, nickname: text });
export const SetupInfo = v.object({
  /** Null if the server is new. */
  org: v.nullable(Org), admins: v.array(v.object({ id, firstName: text, lastName: text, nickname: text })),
});
export const Space = v.object({
  server: room, files: room, boards: v.array(v.object({ id, name: text, bytes: room, characters: room })),
});

const kinds = v.picklist(NOTICE_KINDS);
/** Null as the author if their name was erased. */
export const Notice = v.object({
  board: FIELDS.board, boardName: text, card: FIELDS.id, title: text, kind: kinds, more: v.number(), author: v.nullable(text), at: time, seq: v.number(), read: v.boolean(),
});
export const Notices = v.pipe(v.array(Notice), v.maxLength(NOTICE_LIMITS.kept));
export const Unread = v.object({ unread: v.pipe(v.number(), v.integer(), v.minValue(0)), latest: v.pipe(v.array(Notice), v.maxLength(NOTICE_LIMITS.latest)) });
export const Wishes = v.array(v.object({ board: FIELDS.board, kinds: v.array(kinds) }));
export const PushKey = v.object({ key: v.pipe(v.string(), v.regex(/^[\w-]{87}$/)) });

export type Me = v.InferOutput<typeof Me>;
export type Connected = v.InferOutput<typeof Connected>;
export type Copied = v.InferOutput<typeof Copied>;
export type Server = v.InferOutput<typeof Server>;
export type Org = v.InferOutput<typeof Org>;
export type Session = v.InferOutput<typeof Session>;
export type SharedBoardInfo = v.InferOutput<typeof SharedBoardInfo>;
export type Member = v.InferOutput<typeof Member>;
export type Invitation = v.InferOutput<typeof Invitation>;
export type InvitationInfo = v.InferOutput<typeof InvitationInfo>;
export type SetupInfo = v.InferOutput<typeof SetupInfo>;
export type ResetInfo = v.InferOutput<typeof ResetInfo>;
export type Space = v.InferOutput<typeof Space>;
export type Notice = v.InferOutput<typeof Notice>;
export type Unread = v.InferOutput<typeof Unread>;
export type Wishes = v.InferOutput<typeof Wishes>;
export type Room = Space['server'];
export type Role = Me['role'];
export type Rights = SharedBoardInfo['rights'];
export type BoardRights = v.InferOutput<typeof boardRights>;
