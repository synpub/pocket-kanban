import { visitInBackground } from '../background/messages';
import { addCard } from '../board/actions';
import { KanbanError } from '../errors';
import { newId } from '../model/ids';
import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';
import { settings } from '../settings/settings';
import { commit, loadBoard } from '../storage/boards';
import { loadShared, queue, readLost } from '../storage/shared';
import type { Place } from '../sync/copies';
import { mustBePossible } from '../sync/possible';
import { replicaOf } from '../sync/replica';
import { linkText, type Page } from './page';
import { rememberPlace } from './place';
import type { Target } from './targets';

/** `waiting`: the server has not received it yet. `refused`: it could not accept it, for example because the column is gone. */
export type Captured = 'added' | 'waiting' | 'refused';

/** The person is looking at the popup, and waiting to go on. */
const PATIENCE = 4_000;

const opsFor = (state: BoardState, col: string, { title, link }: Page): readonly Op[] =>
  addCard(state, col, title, settings().newCards === 'top' ? 0 : Infinity, linkText(link)).ops;

/** The card goes to the outbox, where it is safe, and the service worker sends it. */
async function captureShared(place: Place, col: string, page: Page, patience: number): Promise<Captured> {
  const { copy, pending } = await loadShared(place);
  if (!copy) throw new KanbanError('not-found');
  const replica = replicaOf(copy, pending);
  const change = { batch: { id: newId(), kind: 'do', ops: opsFor(replica.shown.state, col, page) }, at: Date.now() } as const;
  mustBePossible(replica, change);
  await queue(place, change);
  await rememberPlace({ server: place.server, board: place.board, col });
  const sent = await visitInBackground(place.server, place.board, patience);
  if ((await readLost(place)).some(({ batch }) => batch.id === change.batch.id)) return 'refused';
  return sent ? 'added' : 'waiting';
}

/** Adds a card to a column, at the end unless the user wants new ones at the top. The boards open in the tabs show it at once. */
export async function capture({ place, board }: Pick<Target, 'place' | 'board'>, col: string, page: Page, patience = PATIENCE): Promise<Captured> {
  if (place) return captureShared(place, col, page, patience);
  await commit(board, opsFor((await loadBoard(board)).state, col, page));
  await rememberPlace({ board, col });
  return 'added';
}
