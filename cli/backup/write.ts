import { createHash, randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { ServerProblem, type ServerClient } from '../client';
import { Problem } from '../problem';
import { plain, type Terminal } from '../terminal';
import { countText } from '../text';
import { APP, FIRST, FORMAT, INDEX, ORG, type First } from './format';
import { saveBoard, type Add, type Lost } from './save-board';
import { TarWriter } from './tar';

interface Summary { readonly boards: number; readonly users: number; readonly files: number; readonly bytes: number }
const SHOWN = 20;

/** Only if the person agrees: usually an attachment is lost because somebody has deleted it from the storage. */
async function acceptLoss(terminal: Terminal, lost: readonly Lost[]): Promise<void> {
  if (!lost.length) return;
  terminal.warn(`${countText(lost.length, 'attachment')} cannot be read any more on the server, and cannot be saved:`);
  lost.slice(0, SHOWN).forEach(({ board, card, file }) => terminal.say(`  ${plain(file)}, on "${plain(card)}" (${plain(board)})`));
  if (lost.length > SHOWN) terminal.say(`  and ${lost.length - SHOWN} more`);
  if (!await terminal.confirm('Save all the rest anyway?')) throw new Problem('Nothing has been saved.', 'Without those files on their cards, the backup is complete.');
}

/** Null if somebody has deleted it in the meantime. */
async function saveIfThere(client: ServerClient, id: string, saved: Set<string>, add: Add): Promise<readonly Lost[] | null> {
  try {
    return await saveBoard(client, id, saved, add);
  } catch (error) {
    if (error instanceof ServerProblem && error.code === 'not-found' && !(await client.backUpOrg()).boards.some((board) => board.id === id)) return null;
    throw error;
  }
}

async function saveAll(client: ServerClient, add: Add, terminal: Terminal): Promise<Omit<Summary, 'bytes'>> {
  const { boards } = await client.backUpOrg();
  const [saved, here, lost] = [new Set<string>(), new Set<string>(), [] as Lost[]];
  const progress = terminal.progress('Saving the boards');
  try {
    for (const [n, { id }] of boards.entries()) {
      progress.to(n, boards.length);
      const missing = await saveIfThere(client, id, saved, add);
      if (missing) here.add(id);
      lost.push(...missing ?? []);
    }
    progress.to(1, 1);
  } finally {
    progress.end();
  }
  await acceptLoss(terminal, lost);
  // People at the end, so that everybody named on the boards is there; but only the boards that were saved.
  const org = await client.backUpOrg();
  const kept = { ...org, boards: org.boards.filter(({ id }) => here.has(id)), access: org.access.filter(({ board }) => here.has(board)) };
  await add(ORG, JSON.stringify(kept));
  return { boards: kept.boards.length, users: kept.users.filter(({ removedAt }) => removedAt === null).length, files: saved.size };
}

/** Everything in one file (F2-215). It has its name only when it is complete. */
export async function writeBackup(client: ServerClient, path: string, terminal: Terminal, now = Date.now()): Promise<Summary> {
  const { version } = await client.status();
  const partial = `${path}.partial`;
  await rm(partial, { force: true });
  const file = await open(partial, 'wx', 0o600);
  try {
    const tar = new TarWriter(file, now);
    const entries: { name: string; size: number; sha256: string }[] = [];
    const add: Add = async (name, content) => {
      const bytes = typeof content === 'string' ? Buffer.from(content) : content;
      entries.push({ name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
      await tar.add(name, bytes);
    };
    await add(FIRST, JSON.stringify({ app: APP, format: FORMAT, id: randomUUID(), createdAt: now, version } satisfies First));
    const summary = await saveAll(client, add, terminal);
    await tar.add(INDEX, Buffer.from(JSON.stringify({ entries })));
    const bytes = await tar.end();
    await file.sync();
    await file.close();
    await rename(partial, path);
    return { ...summary, bytes };
  } catch (error) {
    await file.close().catch(() => undefined);
    await rm(partial, { force: true });
    throw error;
  }
}
