import { isWhole } from '../../server/core/files/check';
import { BoardReader, type BoardBackup } from '../../server/core/backup/format';
import { filesOf } from '../../src/model/select';
import { ServerProblem, type ServerClient } from '../client';
import { Problem } from '../problem';
import { attachmentFile, boardFile, changesFile, logFile, rowsOf } from './format';

export type Add = (name: string, content: Uint8Array | string) => Promise<void>;
type NeededFile = BoardBackup['head']['files'][number];
/** An attachment that cannot be read any more. */
export interface Lost { readonly board: string; readonly card: string; readonly file: string }

const TIMES = 3;

/** Null if it is not there, or is no longer what it was. */
async function readFile(client: ServerClient, board: string, { sha, size }: NeededFile): Promise<Uint8Array | null> {
  for (let n = 1; ; n += 1) {
    const content = await client.backUpFile(board, sha);
    const bytes = content && await new Response(content as BodyInit).arrayBuffer().then((buffer) => new Uint8Array(buffer), () => null);
    if (!content || (bytes && await isWhole(new Response(bytes).body as ReadableStream<Uint8Array>, sha, size))) return bytes;
    if (n >= TIMES) return null;
  }
}

async function fileOrNull(client: ServerClient, board: string, file: NeededFile): Promise<Uint8Array | null> {
  try {
    return await readFile(client, board, file);
  } catch (error) {
    if (!(error instanceof ServerProblem) || error.code !== 'unavailable') throw error;
    // If the whole storage does not work, it is not about this one.
    await client.tryStorage().catch(() => { throw new Problem('The storage of the attachments does not answer.', 'Try again later. If it goes on, check it with "pocket-kanban storage".'); });
    return null;
  }
}

/** People go on working meanwhile: what has changed in the log while it was being read comes with the rest of the board. */
async function saveLog(client: ServerClient, board: string, add: Add): Promise<number> {
  let since: number | null = null;
  for (let [after, n] = [0, 1]; ; n += 1) {
    const { seq, rows } = await client.backUpLog(board, after);
    since ??= seq;
    if (!rows) return since;
    await add(logFile(board, n), rows);
    after = rowsOf(rows).at(-1)!.last;
  }
}

function read(lines: readonly string[]): BoardBackup {
  const reader = new BoardReader();
  lines.forEach((line) => reader.add(line));
  const board = reader.end();
  if (!board) throw new Problem('The server has given a board that this version does not understand.', 'Update the CLI, or the server.');
  return board;
}

/** `saved` are the attachments already in the backup, also from other boards. Gives back those that are lost. */
export async function saveBoard(client: ServerClient, id: string, saved: Set<string>, add: Add): Promise<readonly Lost[]> {
  const since = await saveLog(client, id, add);
  const lines = (await client.backUpBoard(id, since)).split('\n').filter(Boolean);
  const { head, state } = read(lines);
  for (const file of head.files) {
    if (saved.has(file.sha)) continue;
    const bytes = await fileOrNull(client, id, file);
    if (!bytes) continue;
    await add(attachmentFile(file.sha), bytes);
    saved.add(file.sha);
  }
  const lost = [...filesOf(state)].filter((sha) => !saved.has(sha));
  const isRow = (line: string): boolean => line.startsWith('{"row":');
  await add(changesFile(id), lines.filter(isRow).map((line) => `${line.slice('{"row":'.length, -1)}\n`).join(''));
  // With what could not be read, so that who restores it knows that nothing else is missing.
  const first = lost.length ? JSON.stringify({ ...head, lost }) : lines[0]!;
  await add(boardFile(id), [first, ...lines.slice(1).filter((line) => !isRow(line))].map((line) => `${line}\n`).join(''));
  const isLost = new Set(lost);
  return Object.values(state.cards).flatMap((card) => card.files.filter(({ sha }) => isLost.has(sha)).map(({ name }) => ({ board: state.name, card: card.title, file: name })));
}
