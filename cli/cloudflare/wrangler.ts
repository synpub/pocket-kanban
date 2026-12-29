import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Home } from '../home';
import { localAddress } from '../local-address';
import { Problem } from '../problem';
import { plain } from '../terminal';

export interface Run {
  readonly account?: string;
  /** What to write to it. */
  readonly input?: string;
  /** It talks to the person by itself. */
  readonly isShown?: boolean;
  /** Called with the first address that it writes for the person to open. */
  readonly onAddress?: (address: string) => void;
  readonly folder?: string;
}

/** The variables of the person that would change what it does, or which account it uses. */
const isOurs = (name: string): boolean => !/^(CLOUDFLARE_|CF_|WRANGLER_)/.test(name) || (name === 'CLOUDFLARE_API_BASE_URL' && localAddress(name) !== null);
const LINES = 15;
/** For who has no browser: a token made on the site of Cloudflare, in place of the sign-in. */
export const givenToken = (): string | null => process.env.POCKET_KANBAN_CLOUDFLARE_TOKEN || null;

/**
 * Cloudflare's own tool, of the version that comes with this one. It has a sign-in of its own, in the folder of the
 * CLI: whatever the person does with theirs is not touched.
 */
export class Wrangler {
  constructor(private readonly home: Home, private readonly program: string, private readonly open: (address: string) => void) {}

  /** It would open the browser with the variables below, and so without the profile of the person: it is opened from here. */
  async signIn(scopes: readonly string[], isRemote: boolean): Promise<void> {
    await this.run(['login', ...(isRemote ? ['--device'] : []), '--browser=false', '--scopes', ...scopes], { isShown: true, onAddress: isRemote ? undefined : this.open });
  }

  async run(args: readonly string[], { account, input, isShown = false, onAddress, folder }: Run = {}): Promise<string> {
    const config = await this.home.folder('cloudflare');
    const child = spawn(process.execPath, ['--no-warnings', join(this.program, 'node_modules/wrangler/wrangler-dist/cli.js'), ...args], {
      cwd: folder ?? config,
      stdio: isShown ? ['inherit', 'pipe', 'inherit'] : ['pipe', 'pipe', 'pipe'],
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => isOurs(name))),
        // An old folder in the home of the person would come before the other.
        HOME: config, XDG_CONFIG_HOME: config, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', WRANGLER_WRITE_LOGS: 'false', NO_COLOR: '1', ...(isShown ? {} : { CI: '1' }),
        ...(account ? { CLOUDFLARE_ACCOUNT_ID: account } : {}), ...(givenToken() ? { CLOUDFLARE_API_TOKEN: givenToken()! } : {}),
      },
    });
    const [out, all]: [string[], string[]] = [[], []];
    let isOpened = !onAddress;
    child.stdout?.on('data', (text: Buffer) => {
      out.push(text.toString());
      all.push(text.toString());
      if (isShown) process.stdout.write(text);
      const [address] = isOpened ? [] : /https:\/\/\S+\/oauth2\/\S+(?=\s)/.exec(out.join('')) ?? [];
      if (address) { isOpened = true; onAddress!(address); }
    });
    child.stderr?.on('data', (text: Buffer) => { all.push(text.toString()); });
    child.stdin?.on('error', () => {});
    child.stdin?.end(input ?? '');
    const code = await new Promise<number | null>((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
    if (code === 0) return out.join('');
    const said = all.join('').split('\n').map(plain).filter((line) => line.trim() && !/create an issue|Logs were written/.test(line)).slice(-LINES).join('\n');
    throw new Problem(`Cloudflare has refused: wrangler ${args[0]}.${said ? `\n\n${said}` : ''}`);
  }
}
