import { OrgError, orgApi } from './api';
import type { Server } from './answers';
import { ConnectError } from './error';
import { proves } from './identity';
import type { ConnectedServer } from './server-record';
import { PROTOCOL } from '../sync/protocol';

export interface Code {
  readonly origin: string;
  readonly secret: string;
}

/** Only on this computer, for who tries a server on their own. */
const LOCAL = new Set(['localhost', '127.0.0.1']);

/** What the web app shows to connect an extension (F2-241). Null if it is not one, or its address is not safe (F2-290). */
export function readCode(text: string): Code | null {
  const url = URL.parse(text.trim());
  const secret = url?.hash.slice(1) ?? '';
  // With a star, Chrome would be asked for the access to every site.
  if (!url || url.hostname.includes('*') || url.pathname !== '/connect' || url.search || url.username || url.password || !/^[\w-]{43}$/.test(secret)) return null;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL.has(url.hostname)) ? { origin: url.origin, secret } : null;
}

const newChallenge = (): string =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

/**
 * Asks the server to prove who it is, before giving it anything (F2-204). One that is already known has to have the
 * key that it had the first time, wherever it is now.
 */
export async function recognize(origin: string, servers: readonly ConnectedServer[], request?: typeof fetch): Promise<Server> {
  const api = orgApi({ origin, session: '', ...(request ? { fetch: request } : {}) });
  const said = await api.server();
  const publicKey = servers.find(({ id }) => id === said.id)?.publicKey ?? said.publicKey;
  const challenge = newChallenge();
  if (!await proves({ id: said.id, publicKey, origin, challenge, signature: await api.prove(challenge) })) throw new ConnectError('impostor');
  return { ...said, publicKey };
}

export const isSpoken = (protocol: number): boolean => protocol === PROTOCOL;

/** No common version of the protocol: which of the two has to be updated (F2-268). */
export const tooFar = (protocol: number): ConnectError => new ConnectError(protocol > PROTOCOL ? 'newer' : 'older');

/** Takes the code to its server, and comes back with what there is to remember. Chrome must already allow the address. */
export async function connect({ origin, secret }: Code, servers: readonly ConnectedServer[], request?: typeof fetch): Promise<ConnectedServer> {
  const { id, publicKey, protocol } = await recognize(origin, servers, request);
  if (!isSpoken(protocol)) throw tooFar(protocol);
  const options = { origin, ...(request ? { fetch: request } : {}) };
  const { user, session } = await orgApi({ ...options, session: '' }).connect(secret).catch((error: unknown) => {
    throw error instanceof OrgError && error.code === 'no-such-link' ? new ConnectError('used-code') : error;
  });
  const api = orgApi({ ...options, session, user: user.id });
  const known = servers.find((server) => server.id === id);
  try {
    // What the other one has not sent yet is still here (F2-263).
    if (known && known.user.id !== user.id) throw new ConnectError('other-person', known.org, `${known.user.firstName} ${known.user.lastName}`);
    const [{ name }, boards] = await Promise.all([api.org(), api.boards()]);
    // The copies left halfway go on from where they were.
    return {
      id, publicKey, origin, org: name, user, session, boards, last: known?.last ?? null, ...(known?.copies ? { copies: known.copies } : {}),
      ...(known?.alerts ? { alerts: true } : {}), ...(known?.noticed ? { noticed: known.noticed } : {}), ...(known?.language ? { language: known.language } : {}),
    };
  } catch (error) {
    // It would stay open for nothing.
    await api.signOut().catch(() => undefined);
    throw error;
  }
}
