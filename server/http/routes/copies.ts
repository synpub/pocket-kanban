import { LIMITS } from '../../../src/model/limits';
import { beginCopy, cancelCopy, copyProgress, endCopy, mustBeCopying, noteArriving } from '../../core/copies';
import { BODIES } from '../../core/input';
import { Refused } from '../../core/refused';
import { fitsFile, hasRoom } from '../../core/space';
import { route, type Route, type SignedCall } from '../route';

const lengthOf = ({ length }: Pick<SignedCall, 'length'>, max: number): number => {
  if (length === null) throw new Refused('invalid', { field: 'content-length' });
  if (length > max) throw new Refused('too-large');
  return length;
};

/** What is too long for them is refused by the boards, while it arrives. */
const mayArrive = (call: SignedCall<'board'>): { readonly user: string } => {
  const { services: { db, now }, user, params: { board } } = call;
  mustBeCopying(db, user, board, now());
  const length = lengthOf(call, Infinity);
  if (!hasRoom(db, length)) throw new Refused('full');
  noteArriving(db, board, length);
  return { user: user.id };
};

/** A local board that an admin copies here (F2-245): its history in parts, its files, then the board itself. */
export const COPIES: readonly Route[] = [
  route('POST /api/copies', 'admin', null, ({ services, user }) => beginCopy(services, user)),
  route('GET /api/copies/:board', 'admin', null, ({ services, user, params }) => copyProgress(services, user, params.board)),
  route('DELETE /api/copies/:board', 'admin', null, ({ services, user, params }) => cancelCopy(services, user, params.board)),

  // The contents do not pass through here. These only say whether they can: see copies.ts and files.ts.
  route('POST /api/copies/:board/log', 'admin', null, mayArrive),
  route('PUT /api/copies/:board', 'admin', null, mayArrive),
  route('PUT /api/copies/:board/files/:sha', 'admin', null, (call) => {
    const { services: { db, files, now }, user, params: { board } } = call;
    mustBeCopying(db, user, board, now());
    if (!fitsFile(db, files, lengthOf(call, LIMITS.fileSize))) throw new Refused('files-full');
    return { user: user.id };
  }),
  route('POST /api/copies/:board/files', 'admin', BODIES.contents, async ({ services: { db, boards, now }, user, params: { board }, body }) => {
    mustBeCopying(db, user, board, now());
    return { missing: await boards.needs(board, user.id, body.files) };
  }),
  route('POST /api/copies/:board/end', 'admin', BODIES.access, ({ services, user, params, body }) => endCopy(services, user, params.board, body)),
];
