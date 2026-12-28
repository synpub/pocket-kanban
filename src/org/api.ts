import * as v from 'valibot';
import type { Color } from '../model/types';
import { PERSON_HEADER } from '../sync/protocol';
import {
  Invitation, InvitationInfo, Me, Member, NewLink, NicknameInfo, Nothing, Org, ResetInfo, Server, Session, SetupInfo, SharedBoardInfo, Space, type BoardRights, type Rights, type Role,
} from './answers';
import { REFUSALS, type RefusedCode } from './codes';
import { OrgError } from './error';
export { OrgError } from './error';

const Refusal = v.object({ error: v.object({ code: v.string(), field: v.optional(v.string()), retryAfter: v.optional(v.number()) }) });

async function refusalOf(response: Response): Promise<OrgError> {
  const answer = v.safeParse(Refusal, await response.json().catch(() => null));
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

/** The requests to a server that are not about the content of the boards. They all throw `OrgError`. */
export function orgApi({ origin = '', user, fetch: request = (...args) => fetch(...args) }: ApiOptions = {}) {
  async function call<S extends v.GenericSchema>(schema: S, what: `${Method} ${string}`, body?: object): Promise<v.InferOutput<S>> {
    const [method, path] = what.split(' ') as [Method, string];
    let response: Response;
    try {
      response = await request(`${origin}/api${path}`, {
        method, credentials: 'same-origin', cache: 'no-store',
        ...(body ? { body: JSON.stringify(body) } : {}),
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(user ? { [PERSON_HEADER]: user } : {}) },
      });
    } catch {
      throw new OrgError('offline');
    }
    if (!response.ok) throw await refusalOf(response);
    const answer = v.safeParse(v.object({ data: schema }), await response.json().catch(() => null));
    if (!answer.success) throw new OrgError('failed');
    return (answer.output as { data: v.InferOutput<S> }).data;
  }

  return {
    server: () => call(Server, 'GET /server'),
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

    boards: () => call(v.array(SharedBoardInfo), 'GET /boards'),
    createBoard: (name: string, description = '') => call(SharedBoardInfo, 'POST /boards', { name, description }),
    changeBoard: (id: string, change: BoardChange) => call(SharedBoardInfo, `PATCH /boards/${id}`, change),
    deleteBoard: (id: string, name: string) => call(Nothing, `DELETE /boards/${id}`, { name }),
    /** Null takes the board away from them. */
    giveBoard: (board: string, user: string, rights: Rights | null) => call(Nothing, `PUT /boards/${board}/people/${user}`, { rights }),
  };
}
