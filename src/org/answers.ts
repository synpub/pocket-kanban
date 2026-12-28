import * as v from 'valibot';
import { FIELDS } from '../model/schema';

/** What the server says about the Org. What comes from outside is checked, also when it comes from our server (F2-291). */
const id = v.string();
const time = v.number();
const role = v.picklist(['admin', 'user']);
const rights = v.picklist(['edit', 'read']);
const boardRights = v.object({ id, rights });
const room = v.object({ used: v.number(), limit: v.number() });

export const Nothing = v.unknown();
export const Me = v.object({ id, firstName: v.string(), lastName: v.string(), nickname: v.string(), role });
export const NicknameInfo = v.object({ free: v.boolean() });
export const Server = v.object({ version: v.string(), protocol: v.number(), ready: v.boolean() });
export const Org = v.object({ name: v.string(), description: v.string() });
export const Session = v.object({ id, browser: v.string(), createdAt: time, usedAt: time, current: v.boolean() });
export const SharedBoardInfo = v.object({ id: FIELDS.board, name: v.string(), description: v.string(), color: v.nullable(FIELDS.color), rights });
export const Member = v.object({
  id, firstName: v.string(), lastName: v.string(), nickname: v.nullable(v.string()), role, createdAt: time, removedAt: v.nullable(time),
  erased: v.optional(v.literal(true)), boards: v.array(boardRights), reset: v.nullable(v.object({ expiresAt: time, usedAt: v.nullable(time) })),
});
export const Invitation = v.object({
  id, firstName: v.string(), lastName: v.string(), role, boards: v.array(boardRights), createdAt: time, expiresAt: time, expired: v.boolean(),
});
export const NewLink = v.object({ link: v.pipe(v.string(), v.url()), expiresAt: time });
export const InvitationInfo = v.object({ org: Org, firstName: v.string(), lastName: v.string(), role, boards: v.array(v.string()), expiresAt: time });
export const ResetInfo = v.object({ org: v.string(), firstName: v.string(), nickname: v.string() });
export const SetupInfo = v.object({
  /** Null if the server is new. */
  org: v.nullable(Org), admins: v.array(v.object({ id, firstName: v.string(), lastName: v.string(), nickname: v.string() })),
});
export const Space = v.object({
  server: room, files: room, boards: v.array(v.object({ id, name: v.string(), bytes: room, characters: room })),
});

export type Me = v.InferOutput<typeof Me>;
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
export type Room = Space['server'];
export type Role = Me['role'];
export type Rights = SharedBoardInfo['rights'];
export type BoardRights = v.InferOutput<typeof boardRights>;
