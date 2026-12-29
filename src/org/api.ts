import * as v from 'valibot';
import type { Color } from '../model/types';
import { readJson } from './read';
import type { CopyInProgress } from './server-record';
import { bearerOf, waysOf } from './credentials';
import { PERSON_HEADER } from '../sync/protocol';
import {
  Connected, ConnectionCode, Copied, Invitation, InvitationInfo, Me, Member, Missing, NewCopy, NewLink, NicknameInfo, Nothing, Notices, Org, Proof, PushKey, ResetInfo, Server, Session, SetupInfo, SharedBoardInfo, SharedBoardList, Space, Unread, Wishes, type BoardRights, type Rights, type Role,
} from './answers';
import { REFUSALS, type RefusedCode } from './codes';
import { OrgError } from './error';
import type { NoticeKind } from './notices';
export { OrgError } from './error';

const Refusal = v.object({ error: v.object({ code: v.string(), field: v.optional(v.string()), retryAfter: v.optional(v.number()) }) });

/** In bytes: no refusal is longer. */
const REFUSAL = 10_000;

async function refusalOf(response: Response): Promise<OrgError> {
  const answer = v.safeParse(Refusal, await readJson(response, REFUSAL).catch(() => null));
  // Cloudflare answers by itself, with a page, when the limit of the day is reached.
  if (!answer.success) return new OrgError(response.status === 429 ? 'daily-limit' : 'failed');
  const { code, field, retryAfter } = answer.output.error;
  return new OrgError(Object.hasOwn(REFUSALS, code) ? code as RefusedCode : 'failed', field, retryAfter);
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface ApiOptions {
  /** The address of the server. In the web app it is that of the page. */
  readonly origin?: string;
  /** Who the page is for, once it is known: if another person has signed in meanwhile, the server refuses. */
  readonly user?: string;
  /** The secret of an extension. The web app has a cookie instead. */
  readonly session?: string;
  readonly fetch?: typeof fetch;
}

export interface NewPerson {
  readonly firstName: string;
  readonly lastName: string;
  readonly nickname: string;
  readonly password: string;
}
export type NewInvitation = Pick<NewPerson, 'firstName' | 'lastName'> & ({ readonly role: 'admin' } | { readonly role: 'user'; readonly boards: readonly BoardRights[] });
export interface BoardChange {
  readonly name?: string;
  readonly description?: string;
  readonly color?: Color | null;
}

export type OrgApi = ReturnType<typeof orgApi>;

/** No answer is longer: what comes from a server is not trusted (F2-291). */
const LONGEST = 5_000_000;

/** It is sent as it is. */
const isContent = (body: object | string): body is Blob | string => typeof body === 'string' || body instanceof Blob;

/** The requests to a server that are not about the content of the boards. They all throw `OrgError`. */
export function orgApi({ origin = '', user, session, fetch: request = (...args) => fetch(...args) }: ApiOptions = {}) {
  async function call<S extends v.GenericSchema>(schema: S, what: `${Method} ${string}`, body?: object | string): Promise<v.InferOutput<S>> {
    const [method, path] = what.split(' ') as [Method, string];
    let response: Response;
    try {
      response = await request(`${origin}/api${path}`, {
        method, cache: 'no-store', ...waysOf(session),
        ...(body === undefined ? {} : { body: isContent(body) ? body : JSON.stringify(body) }),
        headers: { ...(body === undefined ? {} : { 'content-type': isContent(body) ? 'application/octet-stream' : 'application/json' }), ...(user ? { [PERSON_HEADER]: user } : {}), ...bearerOf(session) },
      });
    } catch {
      throw new OrgError('offline');
    }
    if (!response.ok) throw await refusalOf(response);
    const answer = v.safeParse(v.object({ data: schema }), await readJson(response, LONGEST).catch(() => null));
    if (!answer.success) throw new OrgError('failed');
    return (answer.output as { data: v.InferOutput<S> }).data;
  }

  return {
    server: () => call(Server, 'GET /server'),
    prove: async (challenge: string) => (await call(Proof, 'POST /server/proof', { challenge })).signature,
    connect: (secret: string) => call(Connected, 'POST /connect', { secret }),
    signIn: (nickname: string, password: string) => call(Me, 'POST /sign-in', { nickname, password }),
    signOut: () => call(Nothing, 'POST /sign-out'),

    lookAtSetup: (token: string) => call(SetupInfo, 'POST /setup/look', { token }),
    setUp: (token: string, person: NewPerson, org?: Org) => call(Me, 'POST /setup', { token, ...person, ...(org ? { org } : {}) }),
    setUpPassword: (token: string, user: string, password: string) => call(Me, 'POST /setup/password', { token, user, password }),
    lookAtInvitation: (secret: string) => call(InvitationInfo, 'POST /invitations/look', { secret }),
    acceptInvitation: (secret: string, person: NewPerson) => call(Me, 'POST /invitations/accept', { secret, ...person }),
    lookAtReset: (secret: string) => call(ResetInfo, 'POST /resets/look', { secret }),
    useReset: (secret: string, password: string) => call(Me, 'POST /resets/use', { secret, password }),

    me: () => call(Me, 'GET /me'),
    changeProfile: (name: Pick<NewPerson, 'firstName' | 'lastName'>) => call(Me, 'PATCH /me', name),
    changeNickname: (nickname: string, password: string) => call(Me, 'PUT /me/nickname', { nickname, password }),
    isNicknameFree: async (nickname: string) => (await call(NicknameInfo, 'POST /me/nickname/look', { nickname })).free,
    changePassword: (current: string, password: string) => call(Nothing, 'PUT /me/password', { current, password }),
    leave: (password: string) => call(Nothing, 'DELETE /me', { password }),
    sessions: () => call(v.array(Session), 'GET /me/sessions'),
    endSession: (id: string) => call(Nothing, `DELETE /me/sessions/${id}`),
    connectionCode: () => call(ConnectionCode, 'POST /me/connection-code'),

    org: () => call(Org, 'GET /org'),
    changeOrg: (org: Org) => call(Org, 'PATCH /org', org),
    space: () => call(Space, 'GET /space'),
    members: () => call(v.array(Member), 'GET /users'),
    changeRole: (user: string, role: Role) => call(Nothing, `PATCH /users/${user}`, { role }),
    removeUser: (user: string, erase: boolean) => call(Nothing, `DELETE /users/${user}`, { erase }),
    newReset: (user: string) => call(NewLink, `POST /users/${user}/reset`),
    cancelReset: (user: string) => call(Nothing, `DELETE /users/${user}/reset`),
    invitations: () => call(v.array(Invitation), 'GET /invitations'),
    invite: (invitation: NewInvitation) => call(NewLink, 'POST /invitations', invitation),
    renewInvitation: (id: string) => call(NewLink, `POST /invitations/${id}/link`),
    cancelInvitation: (id: string) => call(Nothing, `DELETE /invitations/${id}`),

    boards: () => call(SharedBoardList, 'GET /boards'),
    createBoard: (name: string, description = '') => call(SharedBoardInfo, 'POST /boards', { name, description }),
    changeBoard: (id: string, change: BoardChange) => call(SharedBoardInfo, `PATCH /boards/${id}`, change),
    deleteBoard: (id: string, name: string) => call(Nothing, `DELETE /boards/${id}`, { name }),
    /** Null takes the board away from them. */
    giveBoard: (board: string, user: string, rights: Rights | null) => call(Nothing, `PUT /boards/${board}/people/${user}`, { rights }),

    /** What the person was told, from the last one. */
    notices: () => call(Notices, 'GET /me/notices'),
    unread: () => call(Unread, 'GET /me/notices/unread'),
    /** Those of a card, or all until a moment. */
    markRead: (what: { readonly board: string; readonly card: string } | { readonly until: number }) => call(Unread, 'POST /me/notices/read', what),
    /** What they want to be told about, only for the boards where it is not the usual. */
    wishes: () => call(Wishes, 'GET /me/wishes'),
    setWishes: (board: string, kinds: readonly NoticeKind[]) => call(Nothing, `PUT /boards/${board}/wishes`, { kinds }),
    /** Who can see a board now. */
    peopleOn: (board: string) => call(v.array(v.string()), `GET /boards/${board}/people`),
    pushKey: async () => (await call(PushKey, 'GET /push')).key,
    setPush: (endpoint: string) => call(Nothing, 'PUT /me/push', { endpoint }),
    dropPush: () => call(Nothing, 'DELETE /me/push'),

    beginCopy: () => call(NewCopy, 'POST /copies'),
    copyProgress: (id: string) => call(Copied, `GET /copies/${id}`),
    sendCopyLog: (id: string, rows: string) => call(Nothing, `POST /copies/${id}/log`, rows),
    /** Which of these files have not been sent yet. */
    neededByCopy: async (id: string, files: readonly string[]) => (await call(Missing, `POST /copies/${id}/files`, { files })).missing,
    sendCopyFile: (id: string, sha: string, content: Blob) => call(Nothing, `PUT /copies/${id}/files/${sha}`, content),
    /** All the rest: from then on nothing else can be added. */
    sendCopy: (id: string, board: string) => call(Nothing, `PUT /copies/${id}`, board),
    endCopy: (id: string, access: CopyInProgress['access']) => call(SharedBoardInfo, `POST /copies/${id}/end`, { access }),
    cancelCopy: (id: string) => call(Nothing, `DELETE /copies/${id}`),
  };
}
