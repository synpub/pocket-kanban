import { KEPT_FOR } from '../model/limits';
import { filesOf } from '../model/select';
import type { BoardState } from '../model/types';
import { readBlob } from '../storage/blobs';
import type { Remote } from '../sync/remote';
import type { LogRow } from '../sync/rows';
import { zipBoard, type Exported } from '../transfer/export';
import { toLocal } from './to-local';

/** The most that the server gives at a time. */
const PAGE = 50;

/** What the server had confirmed at some moment. */
export interface Confirmed {
  readonly state: BoardState;
  readonly seq: number;
}

/** From the beginning, up to `seq`. */
async function wholeHistory(remote: Pick<Remote, 'history'>, seq: number): Promise<readonly LogRow[]> {
  const pages: (readonly LogRow[])[] = [];
  for (let before: number | null = seq + 1; before !== null;) {
    const { rows, next }: Awaited<ReturnType<Remote['history']>> = await remote.history(before, PAGE);
    pages.push(rows);
    before = next;
  }
  return pages.flat().toSorted((a, b) => a.first - b.first);
}

/** A shared board in a file, to be imported as a local one (F2-249): with its history, and the files that can still come back. */
export async function exportShared({ state, seq }: Confirmed, remote: Pick<Remote, 'history' | 'download'>, now = Date.now()): Promise<Exported> {
  const rows = await wholeHistory(remote, seq);
  const used = filesOf(state);
  const removed = rows.filter(({ at }) => now - at < KEPT_FOR).flatMap(({ entries }) => entries.flatMap(({ sha }) => sha ?? []));
  const files: [string, Blob][] = [];
  // One at a time, so as not to take the whole connection from the others.
  for (const sha of new Set([...used, ...removed])) {
    const content = await readBlob(sha) ?? await remote.download(sha);
    if (content) files.push([sha, content]);
  }
  const local = toLocal(state, rows);
  return zipBoard({ createdAt: rows[0]?.at ?? now, saved: { id: state.id, seq, state: local.state, undo: null, redo: null }, log: local.log, files, used }, now);
}
