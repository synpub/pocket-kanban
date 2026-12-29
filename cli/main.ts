import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ReadStream, WriteStream } from 'node:tty';
import { fileURLToPath } from 'node:url';
import { ServerClient } from './client';
import { Cloudflare } from './cloudflare/cloud';
import { run } from './commands';
import type { Context } from './context';
import { Home } from './home';
import { Problem } from './problem';
import { Releases } from './release';
import { plain, RealTerminal } from './terminal';

/** Written when the program is built. */
declare const RELEASES: string;
declare const RELEASE_KEY: string;

/** When a script is piped to a shell, the input is the script: who is there answers from the terminal (F2-210). */
function openTerminal(): RealTerminal {
  if (process.stdin.isTTY) return new RealTerminal(process.stdin, process.stdout);
  try {
    const terminal = openSync('/dev/tty', 'r+');
    return new RealTerminal(new ReadStream(terminal), process.stdout.isTTY ? process.stdout : new WriteStream(terminal));
  } catch {
    return new RealTerminal(process.stdin, process.stdout);
  }
}

async function restart(folder: string, args: readonly string[]): Promise<void> {
  const child = spawn(process.execPath, [join(folder, 'cli.mjs'), ...args], { stdio: 'inherit' });
  process.exitCode = await new Promise<number>((resolve, reject) => { child.on('error', reject); child.on('close', (code) => resolve(code ?? 1)); });
}

const terminal = openTerminal();
const home = Home.default();
const program = dirname(fileURLToPath(import.meta.url));
const context: Context = {
  terminal, home, program, restart, cloud: new Cloudflare(home, program, (address) => terminal.open(address)), releases: new Releases(home, RELEASES, RELEASE_KEY),
  clientOf: ({ address, operatorKey }) => new ServerClient(address, operatorKey),
  now: Date.now, wait: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
};

try {
  await run(context, process.argv.slice(2));
} catch (error) {
  if (error instanceof Problem) terminal.say(`\n✗ ${error.message}${error.advice ? `\n  ${error.advice}` : ''}`);
  else terminal.say(`\n✗ Something unexpected has happened: ${(error instanceof Error ? error.stack ?? error.message : String(error)).split('\n').map(plain).join('\n')}\n  Please report it on https://github.com/synpub/pocket-kanban/issues, without the addresses and the names you do not want to show.`);
  process.exitCode = 1;
}
// The terminal, if it was opened here, would keep the program alive.
process.exit();
