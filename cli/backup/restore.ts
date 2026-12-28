import { ServerProblem, type ServerClient } from '../client';
import type { Terminal } from '../terminal';
import type { Backup } from './read';

/** How many attachments travel at the same time: the server takes as many from each person. */
const TOGETHER = 4;
const TIMES = 5;
/** In bytes: a page of the log, or a part of an attachment, takes a row for each of these. */
const ROW = 1_900_000;
/** Written besides the content, for each attachment and for each page, counting the indexes too. */
const ROWS_FOR_FILE = 10;
const ROWS_FOR_PAGE = 4;

/** With room to spare: it only serves to say how long it will take. */
export function rowsToWrite({ attachments: { count }, size, pages, org }: Pick<Backup, 'attachments' | 'size' | 'pages' | 'org'>): number {
  return Math.ceil(size / ROW) * 2 + count * ROWS_FOR_FILE + pages * ROWS_FOR_PAGE + (org.users.length + org.boards.length + org.access.length) * 3;
}

async function restoreLog(client: ServerClient, backup: Backup, board: string, start: number): Promise<void> {
  const { id } = backup.first;
  let last = start;
  for (let failures = 0; ;) {
    try {
      for await (const page of backup.log(board, last)) ({ last } = await client.restoreLog(board, id, page));
      return;
    } catch (error) {
      if (!(error instanceof ServerProblem) || !['offline', 'failed', 'unavailable'].includes(error.code) || (failures += 1) >= TIMES) throw error;
      // The page may have arrived anyway.
      ({ last } = await client.restored(board, id));
    }
  }
}

async function restoreFiles(client: ServerClient, backup: Backup, board: string, shas: readonly string[], onFile: () => void): Promise<void> {
  const left = [...shas];
  await Promise.all(Array.from({ length: TOGETHER }, async () => {
    for (let sha = left.pop(); sha; sha = left.pop()) {
      await client.restoreFile(board, backup.first.id, sha, await backup.attachment(sha));
      onFile();
    }
  }));
}

/** Goes on from where it was (F2-209). The people come last: until then nobody can sign in. */
export async function restoreBackup(client: ServerClient, backup: Backup, terminal: Terminal): Promise<void> {
  const { first: { id }, org: { boards }, orgText, attachments } = backup;
  const here = new Set(await client.restoredFiles());
  const progress = terminal.progress('Restoring');
  const total = boards.length + attachments.count;
  let done = here.size;
  const step = (): void => progress.to(done += 1, total);
  try {
    for (const { id: board } of boards) {
      const { last, done: isDone } = await client.restored(board, id);
      if (!isDone) {
        const { text, files } = await backup.board(board);
        const missing = files.map(({ sha }) => sha).filter((sha) => !here.has(sha));
        await restoreFiles(client, backup, board, missing, step);
        missing.forEach((sha) => here.add(sha));
        await restoreLog(client, backup, board, last);
        await client.restoreBoard(board, id, text);
      }
      step();
    }
  } finally {
    progress.end();
  }
  try {
    await client.restoreOrg(id, orgText);
  } catch (error) {
    // Only the answer may have been lost.
    if (!(error instanceof ServerProblem) || !await hasOrgOf(client, backup).catch(() => false)) throw error;
  }
}

/** Whether the server has the identity that is in the backup. */
export async function hasOrgOf(client: ServerClient, { org }: Pick<Backup, 'org'>): Promise<boolean> {
  return (await client.status()).org !== null && (await client.backUpOrg()).publicKey === org.publicKey;
}
