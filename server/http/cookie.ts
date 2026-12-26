import { LASTS } from '../core/limits';

/** With this prefix, browsers accept it only over HTTPS, and never from or for another address, not even a subdomain. */
const SESSION = '__Host-pocket-kanban';
/** It stays after signing out. It says nothing to who finds it: see core/devices.ts. */
const DEVICE = '__Host-pocket-kanban-device';

const cookie = (name: string, value: string, lasts: number): string =>
  `${name}=${value}; Path=/; Max-Age=${lasts / 1_000}; HttpOnly; Secure; SameSite=Strict`;

export const sessionCookie = (secret: string): string => cookie(SESSION, secret, LASTS.session);
export const deviceCookie = (secret: string): string => cookie(DEVICE, secret, LASTS.device);
export const isForSession = (cookie: string): boolean => cookie.startsWith(`${SESSION}=`);
export const NO_SESSION = cookie(SESSION, '', 0);

function read(request: Request, name: string): string | null {
  const cookies = request.headers.get('cookie')?.split(';') ?? [];
  return cookies.map((each) => each.trim()).find((each) => each.startsWith(`${name}=`))?.slice(name.length + 1) || null;
}

export const sessionIn = (request: Request): string | null => read(request, SESSION);
export const deviceIn = (request: Request): string | null => read(request, DEVICE);
