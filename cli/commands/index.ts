import { parseArgs } from 'node:util';
import { ownVersion, type Context } from '../context';
import { Problem } from '../problem';
import { backup } from './backup';
import { connect } from './connect';
import { connectTo } from './connect-to';
import { domain } from './domain';
import { install } from './install';
import { remove } from './remove';
import { restore } from './restore';
import { status } from './status';
import { storage } from './storage';
import { token } from './token';
import { undoUpdate, update } from './update';

const HELP = `Pocket Kanban: a server for your shared boards, on your own account of Cloudflare.

  pocket-kanban install            Make a server, or go on with an installation that stopped
  pocket-kanban status             Version, address, people, boards, space
  pocket-kanban token              A new setup token: for the first admin, or for one who cannot sign in
  pocket-kanban update             Install the new version, after a backup
  pocket-kanban update --undo      Go back to the version before, when nothing would be lost
  pocket-kanban backup [file]      Save everything in one file
  pocket-kanban restore <file>     Put a backup on an empty server
  pocket-kanban storage            Where the attachments are kept
  pocket-kanban domain [address]   Use an address of your own
  pocket-kanban connect            Manage from here a server installed from another computer
  pocket-kanban connect <address>  Back up and restore from here a server that runs in Docker
  pocket-kanban remove             Delete the server
  pocket-kanban version

If you have more than one server, add --server <name>.
Guide: https://github.com/synpub/pocket-kanban/blob/main/docs/SERVER.md`;

interface Asked { readonly server: string | undefined; readonly what: string | undefined; readonly undo: boolean }
const COMMANDS: Readonly<Record<string, (context: Context, asked: Asked) => Promise<unknown>>> = {
  install, status: (context, { server }) => status(context, server), token: (context, { server }) => token(context, server),
  update: (context, { server, undo }) => (undo ? undoUpdate : update)(context, server),
  backup: (context, { server, what }) => backup(context, server, what), restore: (context, { server, what }) => restore(context, what, server),
  storage: (context, { server }) => storage(context, server), domain: (context, { server, what }) => domain(context, what, server),
  connect: (context, { server, what }) => (what === undefined ? connect(context, server) : connectTo(context, what, server)), remove: (context, { server }) => remove(context, server),
  version: async (context) => context.terminal.say((await ownVersion(context)).version),
};
/** Those that need to know which file or address. */
const WITH_MORE = ['backup', 'restore', 'domain', 'connect'];

function parse(args: readonly string[]): { readonly values: { readonly server?: string; readonly undo?: boolean; readonly help?: boolean; readonly version?: boolean }; readonly positionals: readonly string[] } {
  try {
    return parseArgs({ args: [...args], allowPositionals: true, options: { server: { type: 'string' }, undo: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  } catch {
    throw new Problem('This is not a command.', 'Run "pocket-kanban help" to see them all.');
  }
}

export async function run(context: Context, args: readonly string[]): Promise<void> {
  const { values, positionals: [given = 'help', what, ...more] } = parse(args);
  const name = values.version ? 'version' : given;
  if (values.help || name === 'help') return context.terminal.say(HELP);
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command || more.length || (what !== undefined && !WITH_MORE.includes(name)) || (values.undo && name !== 'update')) throw new Problem('This is not a command.', 'Run "pocket-kanban help" to see them all.');
  await command(context, { server: values.server, what, undo: values.undo ?? false });
}
