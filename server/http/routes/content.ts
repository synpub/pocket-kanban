import { LIMITS } from '../../../src/model/limits';
import { boardFor, copyBoard } from '../../core/boards';
import { BODIES, parseInput, QUERIES } from '../../core/input';
import { SERVER_LIMITS } from '../../core/limits';
import { COSTS } from '../../core/pace';
import { Refused } from '../../core/refused';
import { isOpen } from '../../core/sessions';
import { filesSpace } from '../../core/space';
import { tellBoard } from '../../core/telling';
import { route, type Route } from '../route';

/** What is inside the boards, which each of them keeps for itself. The Org says who can have it. */
export const CONTENT: readonly Route[] = [
  route('PATCH /api/boards/:board', 'admin', BODIES.boardChange, async ({ services, user, params: { board }, body }) => {
    const { db, boards } = services;
    boardFor(db, user, board);
    await tellBoard(services, board);
    copyBoard(db, board, await boards.change(board, user.id, body));
    return boardFor(db, user, board);
  }),

  // With the ticket the browser opens a connection to the board, where a session could not be sent (F2-264).
  route('POST /api/boards/:board/ticket', 'user', null, async ({ services, user, session, params: { board } }) => {
    const { db, boards } = services;
    boardFor(db, user, board);
    db.all('INSERT OR IGNORE INTO connections (session, board) VALUES (?, ?)', session, board);
    await tellBoard(services, board);
    // From here on the board is told if the session ends: until now it may not have been.
    if (!isOpen(db, session)) throw new Refused('signed-out');
    return { ticket: await boards.ticket(board, { user: user.id, session }) };
  }),
  route('GET /api/boards/:board/history', 'user', null, async ({ services: { db, boards, pace }, user, params: { board }, query }) => {
    boardFor(db, user, board);
    const wanted = parseInput(QUERIES.history, query);
    pace.take(user.id, COSTS.history);
    return await boards.history(board, wanted);
  }),

  // The files do not pass through here. This only says whether they can: see files.ts.
  route('GET /api/boards/:board/files/:sha', 'user', null, ({ services: { db }, user, params: { board } }) => {
    boardFor(db, user, board);
    return { user: user.id };
  }),
  route('PUT /api/boards/:board/files/:sha', 'user', null, ({ services: { db }, user, params: { board }, length }) => {
    if (boardFor(db, user, board).rights !== 'edit') throw new Refused('not-allowed');
    if (length === null) throw new Refused('invalid', { field: 'content-length' });
    if (length > LIMITS.fileSize) throw new Refused('too-large');
    if (filesSpace(db) + length > SERVER_LIMITS.filesSpace) throw new Refused('files-full');
    return { user: user.id };
  }),
];
