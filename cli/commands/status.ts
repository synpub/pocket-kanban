import { ownVersion, pickServer, type Context } from '../context';
import { isNewer } from '../release';
import { plain } from '../terminal';
import { sizeText } from '../text';

const ALMOST = 0.8;
const room = ({ used, limit }: { readonly used: number; readonly limit: number }): string => `${sizeText(used)} of ${sizeText(limit)}${used >= limit * ALMOST ? '  ! almost full' : ''}`;

/** Null if it cannot be known now: the rest can be shown anyway. */
export const latestVersion = ({ releases }: Context): Promise<string | null> => releases.latest().then(({ version }) => version, () => null);

export async function status(context: Context, name?: string): Promise<void> {
  const { terminal, clientOf } = context;
  const server = await pickServer(context, name);
  const [now, latest, own] = await Promise.all([clientOf(server).status(), latestVersion(context), ownVersion(context)]);
  const newest = latest && isNewer(latest, own.version) ? latest : own.version;
  const lines: readonly (readonly [string, string])[] = [
    ['Server', server.name], ['Address', server.address], ['Runs on', server.account ? `Cloudflare, account ${plain(server.account.name)}` : 'a computer of yours'],
    ['Version', `${now.version}${isNewer(newest, now.version) ? `  (${newest} is available: ${server.account ? 'run "pocket-kanban update"' : 'get the new image with "docker compose pull"'})` : ''}`],
    ['Org', now.org === null ? 'not created yet: run "pocket-kanban token" for a new setup token' : plain(now.org)],
    ['People', String(now.users)], ['Boards', String(now.boards)], ['Database', room(now.space.server)], ['Attachments', room(now.space.files)],
  ];
  terminal.say();
  lines.forEach(([label, text]) => terminal.say(`  ${label.padEnd(13)}${text}`));
  if (latest === null) terminal.say('\nWhether there is a new version could not be checked.');
}
