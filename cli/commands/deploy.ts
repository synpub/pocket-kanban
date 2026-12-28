import { NO_SETUP, SERVER_ID, type Account, type Setup } from '../cloud';
import { findOwn, mustFindOwn, waitFor, type Context } from '../context';
import type { ServerFile } from '../home';
import { Problem } from '../problem';
import type { Version } from '../release';

interface Deploying { readonly folder: string; readonly version: Version; readonly setup?: Setup; readonly secrets?: Readonly<Record<string, string>>; readonly isNew?: boolean }

/** Puts a version on the server, with what had been chosen about it. `isNew`: it may not be there yet. */
export async function deploy(context: Context, account: Account, server: ServerFile, { folder, version: { version }, setup, secrets = {}, isNew = false }: Deploying): Promise<void> {
  const now = (isNew ? await findOwn(context, account, server) : await mustFindOwn(context, account, server)) ?? NO_SETUP;
  const { settings, bucket } = setup ?? now;
  await context.cloud.deploy(account, { name: server.name, folder, version, secrets, setup: { settings: { ...settings, [SERVER_ID]: server.id }, bucket } });
  await waitFor(context, server, version);
}

/** The version that is on the server now, from this computer: to change only how it is set up. */
export async function deployedVersion({ releases, clientOf }: Context, server: ServerFile): Promise<{ readonly folder: string; readonly version: Version }> {
  const { version } = await clientOf(server).status();
  const found = await releases.find(version);
  if (!found) throw new Problem(`The server has version ${version}, which is not on this computer.`, 'Run "pocket-kanban update" first.');
  return found;
}
