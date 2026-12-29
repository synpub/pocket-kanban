import { resolve } from 'node:path';
import { SERVER_LIMITS } from '../../server/core/limits';
import { Backup } from '../backup/read';
import { hasOrgOf, restoreBackup, rowsToWrite } from '../backup/restore';
import { ServerProblem } from '../client';
import { DAILY_ROWS } from '../cloud';
import { pickServer, signInFor, type Context } from '../context';
import type { ServerFile } from '../home';
import { Problem } from '../problem';
import { countText, sizeText } from '../text';
import { chooseOutside } from './storage';

function describe({ terminal }: Context, server: ServerFile, backup: Backup): void {
  const { first: { createdAt, version }, org: { boards, users }, attachments: { count, bytes } } = backup;
  terminal.say(`Backup of ${new Date(createdAt).toLocaleString('en')}, made with version ${version}:`);
  terminal.say(`  ${countText(boards.length, 'board')}, ${countText(users.filter(({ removedAt }) => removedAt === null).length, 'person', 'people')}, ${countText(count, 'attachment')} (${sizeText(bytes)})`);
  const days = Math.ceil(rowsToWrite(backup) / DAILY_ROWS);
  if (server.account && days > 1) terminal.say(`It is more than the free plan can write in one day: it will take about ${days} days. Each day, run the same command again.`);
}

async function ensureRoom(context: Context, server: ServerFile, bytes: number): Promise<void> {
  const { clientOf, terminal } = context;
  const { limit } = (await clientOf(server).status()).space.files;
  if (bytes <= limit) return;
  if (limit > SERVER_LIMITS.filesSpace) throw new Problem(`The attachments take ${sizeText(bytes)}, and the limit is ${sizeText(limit)}.`, 'Raise it with "pocket-kanban storage", and then run this command again.');
  if (!server.account) throw new Problem(`The attachments take ${sizeText(bytes)}, and on this server only ${sizeText(limit)} fit.`, 'A server with more attachments has to be on Cloudflare, with an external storage. Nothing has been changed.');
  terminal.warn(`The attachments take ${sizeText(bytes)}, and in the database of the server only ${sizeText(limit)} fit. They need an external storage.`);
  await chooseOutside(context, server, await signInFor(context, server));
  await ensureRoom(context, server, bytes);
}

/** On a server that nobody uses yet (F2-209). */
export async function restore(context: Context, path: string | undefined, name?: string): Promise<void> {
  const { clientOf, terminal } = context;
  if (!path) throw new Problem('Which backup?', 'pocket-kanban restore <file>');
  terminal.say('Checking the file…');
  let isOnCloudflare = true;
  const backup = await Backup.open(resolve(path));
  try {
    const server = await pickServer(context, name);
    isOnCloudflare = server.account !== null;
    const client = clientOf(server);
    if ((await client.status()).org !== null) {
      throw new Problem(`The server ${server.address} is already in use.`, await hasOrgOf(client, backup)
        ? 'It has the same Org as this backup: if you were restoring it there, it is complete, and people can sign in.'
        : `A backup can only be restored on an empty one: ${server.account ? 'run "pocket-kanban install" to make it' : 'make another one with Docker'}.`);
    }
    describe(context, server, backup);
    if (!await terminal.confirm(`Restore it on ${server.address}?`, true)) throw new Problem('Nothing has been changed.');
    await ensureRoom(context, server, backup.attachments.bytes);
    await restoreBackup(client, backup, terminal);
    terminal.say(`Done: people can sign in on ${server.address} with the same password as before.`);
    terminal.say('Those who wanted system notifications have to turn them on again. If the address has changed, give them the new one.');
  } catch (error) {
    if (error instanceof ServerProblem && error.code === 'not-allowed') throw new Problem('This server already has a part of another backup.', isOnCloudflare
      ? 'Delete it with "pocket-kanban remove", make it again with "pocket-kanban install", and then restore this one.'
      : 'Delete it with "docker compose down --volumes", start it again with "docker compose up -d", and then restore this one.');
    if (error instanceof ServerProblem && error.code === 'daily-limit') throw new Problem('The server has written as much as it can for today.', `${error.advice} Then run the same command again: it goes on from here. Nobody can sign in before the end.`);
    if (error instanceof ServerProblem && error.code === 'offline') throw new Problem(error.message, `${error.advice} Then run the same command again: it goes on from here.`);
    throw error;
  } finally {
    await backup.close();
  }
}
