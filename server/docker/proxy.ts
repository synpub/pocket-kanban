const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const KEY = /^[\w-]{40,200}$/;

function isAddress(text: string): boolean {
  if (!URL.canParse(text)) return false;
  const { protocol, hostname, origin } = new URL(text);
  return origin === text && (protocol === 'https:' || (protocol === 'http:' && LOCAL.has(hostname)));
}

/** What is wrong with the settings of the container, for who reads its log. The key is not repeated. */
export function settingsProblem(address: string | undefined, key: string | undefined): string | null {
  if (!isAddress(address ?? '')) return 'ADDRESS must be the address that people open, such as https://kanban.example.com, with nothing after it. Only localhost can be without https.';
  if (!KEY.test(key ?? '')) return 'OPERATOR_KEY must have at least 40 letters and digits. Make one with: openssl rand -hex 32';
  return null;
}

/**
 * The request as the rest of the server expects it. Its address is the one of the settings and never the one that the
 * request says, since anybody could write another one (F2-229). Null if it travelled without HTTPS.
 */
export function fromProxy(request: Request, address: string): Request | null {
  const { pathname, search } = new URL(request.url);
  const { protocol } = new URL(address);
  if (protocol === 'https:' && request.headers.get('x-forwarded-proto') === 'http') return null;
  const seen = new Request(address + pathname + search, request);
  // Each proxy adds at the end who it has received the request from: what comes before was written by the client.
  // Some write an IPv4 address as an IPv6 one: all together, they would seem the same network.
  const client = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim().replace(/^::ffff:(?=\d+\.)/i, '');
  seen.headers.delete('cf-connecting-ip');
  if (client) seen.headers.set('cf-connecting-ip', client);
  return seen;
}
