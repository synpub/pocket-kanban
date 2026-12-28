import { mustFindOwn, pickServer, signInFor, waitFor, type Context } from '../context';
import { Problem } from '../problem';

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Who types the address without "https" must not send anything in clear (F2-290). */
export async function sendsToHttps(domain: string, get: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await get(`http://${domain}/`, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    return response.status >= 300 && response.status < 400 && new URL(response.headers.get('location') ?? '').origin === `https://${domain}`;
  } catch {
    return false;
  }
}

/** An address of their own, in place of the free one, which goes on working. */
export async function domain(context: Context, given: string | undefined, name?: string, get?: typeof fetch): Promise<void> {
  const { clientOf, cloud, home, terminal } = context;
  const server = await pickServer(context, name);
  const check = (text: string): string | null => (DOMAIN.test(text.toLowerCase()) ? null : 'Write it like this: kanban.example.com');
  const hostname = (given ?? await terminal.ask('Address, such as kanban.example.com', { check })).toLowerCase();
  if (check(hostname)) throw new Problem(check(hostname)!);
  terminal.say('The domain has to be already on the same account of Cloudflare.');
  const account = await signInFor(context, server, 'domains');
  await mustFindOwn(context, account, server);
  const { version } = await clientOf(server).status();
  await cloud.addDomain(account, server.name, hostname);
  const moved = { ...server, address: `https://${hostname}`, domain: hostname };
  await waitFor(context, moved, version);
  await home.save(moved);
  terminal.say(`Done: the server also answers at ${moved.address}`);
  terminal.say('Invitations and links already sent go on working at the address they were made with.');
  if (!await sendsToHttps(hostname, get)) {
    terminal.warn(`Who opens http://${hostname} is not sent to the secure address.`);
    terminal.say(`Turn on "Always Use HTTPS" here: ${cloud.httpsPage(account, hostname)}`);
  }
}
