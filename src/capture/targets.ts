import type { BoardState } from '../model/types';
import type { ConnectedServer } from '../org/server-record';
import { listBoards, loadBoard } from '../storage/boards';
import { listServers } from '../storage/servers';
import { loadShared } from '../storage/shared';
import type { Place } from '../sync/copies';
import { replicaOf } from '../sync/replica';

/** A board that a card can be added to from the popup (F2-244). */
export interface Target {
  /** Null for the boards of this browser. */
  readonly place: Place | null;
  readonly board: string;
  readonly name: string;
  /** The name of the Org, for the shared ones. */
  readonly org: string | null;
}

const sharedOn = ({ id, org, user, session, boards }: ConnectedServer): readonly Target[] => (session === null ? [] : boards.filter(({ rights }) => rights === 'edit')
  .map(({ id: board, name }) => ({ place: { server: id, user: user.id, board }, board, name, org })));

/** The local ones first, then those of each server that the person can change. */
export async function listTargets(): Promise<readonly Target[]> {
  const [local, servers] = await Promise.all([listBoards(), listServers()]);
  return [...local.map(({ id, name }): Target => ({ place: null, board: id, name, org: null })), ...servers.flatMap(sharedOn)];
}

/** As it is here, with what has not been sent yet. Null if a shared board has never been here. */
export async function stateOf({ place, board }: Pick<Target, 'place' | 'board'>): Promise<BoardState | null> {
  if (!place) return (await loadBoard(board)).state;
  const { copy, pending } = await loadShared(place);
  return copy && replicaOf(copy, pending).shown.state;
}
