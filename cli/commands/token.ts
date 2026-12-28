import { pickServer, type Context } from '../context';
import type { ServerFile } from '../home';

export async function showToken({ clientOf, terminal }: Context, server: ServerFile): Promise<void> {
  const { token, expiresAt } = await clientOf(server).newToken();
  terminal.say(`\n  Address:      ${server.address}/setup`);
  terminal.say(`  Setup token:  ${token}\n`);
  terminal.say(`It works once, until ${new Date(expiresAt).toLocaleString('en')}. Give it to nobody: whoever has it becomes an admin.`);
}

/** For the first admin, or for one who cannot sign in any more (F2-213). */
export async function token(context: Context, name?: string): Promise<void> {
  const server = await pickServer(context, name);
  const { org } = await context.clientOf(server).status();
  await showToken(context, server);
  if (org !== null) context.terminal.say('With it you can give a new password to an admin, or create another one.');
}
