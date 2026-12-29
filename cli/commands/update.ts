import { ServerProblem } from '../client';
import { accountOf, ownVersion, pickServer, signInFor, type Context } from '../context';
import type { ServerFile } from '../home';
import { Problem } from '../problem';
import { canGoBack, isNewer, type Version } from '../release';
import { saveBackup } from './backup';
import { deploy } from './deploy';

/** Updates this program first, since only the new one knows how to install itself. True if the rest is up to it. */
async function updateProgram({ releases, terminal, restart }: Context, own: Version, args: readonly string[]): Promise<boolean> {
  const latest = await releases.latest();
  if (!isNewer(latest.version, own.version)) return false;
  if (isNewer(latest.node, process.versions.node)) throw new Problem(`Version ${latest.version} needs a newer copy of Node.`, 'Run the installation script again: your servers stay as they are.');
  terminal.say(`Downloading version ${latest.version}…`);
  const folder = await releases.download(latest);
  await releases.use(latest.version);
  await restart(folder, args);
  return true;
}

async function sayWhatChanges({ terminal }: Context, now: string, own: Version, isReversible: boolean): Promise<void> {
  terminal.say(`The server goes from version ${now} to ${own.version}. Nobody has to do anything, and nothing is lost.`);
  if (isReversible) terminal.say('If something is wrong, "pocket-kanban update --undo" goes back, and loses nothing.');
  else terminal.warn('This version changes how the data is saved. To go back, you would have to restore the backup that is about to be made, and lose what is done after it.');
  if (!await terminal.confirm('Update the server?', true)) throw new Problem('The server has not been changed.');
}

export async function update(context: Context, name?: string): Promise<void> {
  const { clientOf, home, program, releases, terminal } = context;
  const own = await ownVersion(context);
  if (await updateProgram(context, own, ['update', ...(name === undefined ? [] : ['--server', name])])) return;
  const server = await pickServer(context, name);
  const { version: now, org } = await clientOf(server).status();
  if (!isNewer(own.version, now)) {
    if (server.version !== now) await home.save({ ...server, version: now, previous: null });
    return terminal.say(now === own.version ? `Everything is up to date (${now}).` : `The server has version ${now}, newer than this program.`);
  }
  accountOf(server);
  const before = await releases.find(now);
  const isReversible = before !== null && canGoBack(own, before.version);
  await sayWhatChanges(context, now, own, isReversible);
  const account = await signInFor(context, server);
  terminal.step('Backup');
  if (org !== null) await saveBackup(context, server);
  terminal.step('Update');
  // Before it is there: if it does not work, or if something stops here, it can still be undone.
  await home.save({ ...server, version: own.version, previous: isReversible ? now : null });
  await deploy(context, account, server, { folder: program, version: own });
  terminal.say(`Done: the server has version ${own.version}.`);
}

/** An update that has gone wrong may not even answer: then it is the last one installed from here. */
async function versionNow({ clientOf }: Context, server: ServerFile): Promise<string> {
  try {
    return (await clientOf(server).status()).version;
  } catch (error) {
    if (error instanceof ServerProblem && ['offline', 'failed'].includes(error.code)) return server.version!;
    throw error;
  }
}

/** Only where nothing is lost (F2-214). */
export async function undoUpdate(context: Context, name?: string): Promise<void> {
  const { home, releases, terminal } = context;
  const server = await pickServer(context, name);
  const [now, before] = [await versionNow(context, server), server.previous === null ? null : await releases.find(server.previous)];
  const current = await releases.find(now);
  if (!before || !current || now !== server.version || !canGoBack(current.version, before.version)) {
    throw new Problem('There is no update that can be undone.', 'To go back, restore the backup that was made before the update, on a new server.');
  }
  if (!await terminal.confirm(`Go back from version ${now} to ${before.version.version}?`, true)) throw new Problem('The server has not been changed.');
  const account = await signInFor(context, server);
  await deploy(context, account, server, before);
  await home.save({ ...server, version: before.version.version, previous: null } satisfies ServerFile);
  terminal.say(`Done: the server has version ${before.version.version}.`);
}
