import { boardFor, boardsOf, createBoard, deleteBoard, giveBoard } from '../../core/boards';
import { BODIES } from '../../core/input';
import { changeOrg, orgInfo } from '../../core/org';
import { spaceInfo } from '../../core/space';
import { changeRole, listMembers, removeUser } from '../../core/users';
import { route, type Route } from '../route';
import { signedOut } from './account';

export const ORG: readonly Route[] = [
  route('GET /api/org', 'user', null, ({ services: { db } }) => orgInfo(db)),
  route('PATCH /api/org', 'admin', BODIES.org, ({ services: { db }, body }) => changeOrg(db, body)),
  route('GET /api/space', 'admin', null, ({ services: { db, files } }) => spaceInfo(db, files)),

  route('GET /api/users', 'admin', null, ({ services: { db } }) => listMembers(db)),
  route('PATCH /api/users/:user', 'admin', BODIES.role, ({ services: { db }, params, body }) => changeRole(db, params.user, body.role)),
  route('DELETE /api/users/:user', 'admin', BODIES.removal, ({ services: { db, now }, user, params, body }) => {
    removeUser(db, params.user, body.erase, now());
    return params.user === user.id ? signedOut() : null;
  }),

  route('GET /api/boards', 'user', null, ({ services: { db }, user }) => boardsOf(db, user)),
  route('GET /api/boards/:board', 'user', null, ({ services: { db }, user, params }) => boardFor(db, user, params.board)),
  route('POST /api/boards', 'admin', BODIES.board, ({ services: { db, now }, user, body }) => createBoard(db, user, body, now())),
  route('DELETE /api/boards/:board', 'admin', BODIES.typedName, ({ services: { db }, user, params, body }) => deleteBoard(db, user, params.board, body.name)),
  route('PUT /api/boards/:board/people/:user', 'admin', BODIES.rights, ({ services: { db }, user, params, body }) =>
    giveBoard(db, user, params.board, params.user, body.rights)),
];
