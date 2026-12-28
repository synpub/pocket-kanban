import { mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { writeBackup } from '../backup/write';
import { pickServer, type Context } from '../context';
import type { ServerFile } from '../home';
import { Problem } from '../problem';
import { countText, sizeText } from '../text';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);
const defaultPath = ({ name }: ServerFile, now: number): string =>
  join(homedir(), `pocket-kanban-${name}-${new Date(now).toISOString().slice(0, 19).replace(/:/g, '').replace('T', '-')}.tar`);

export async function saveBackup({ terminal, clientOf, now }: Context, server: ServerFile, given?: string): Promise<string> {
  const path = resolve(given ?? defaultPath(server, now()));
  if (await exists(path)) throw new Problem(`${path} already exists.`, 'Choose another name.');
  await mkdir(dirname(path), { recursive: true });
  const { boards, users, files, bytes } = await writeBackup(clientOf(server), path, terminal, now());
  terminal.say(`Saved: ${countText(boards, 'board')}, ${countText(users, 'person', 'people')}, ${countText(files, 'attachment')}, ${sizeText(bytes)}`);
  terminal.say(`  ${path}`);
  return path;
}

export async function backup(context: Context, name?: string, path?: string): Promise<void> {
  const server = await pickServer(context, name);
  if ((await context.clientOf(server).status()).org === null) throw new Problem('There is nothing to save: nobody has used the server yet.');
  await saveBackup(context, server, path);
  context.terminal.say('\nKeep this file safe. It is not encrypted: whoever has it can read every board, and pretend to be your server.');
}
