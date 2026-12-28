import type { Refused } from '../core/refused';

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  // Browsers ignore it without HTTPS, so it does not get in the way of a server on this computer.
  'strict-transport-security': 'max-age=31536000',
};

function json(content: unknown, status = 200, cookies: readonly string[] = [], more: Readonly<Record<string, string>> = {}): Response {
  const headers = new Headers({ ...HEADERS, ...more });
  cookies.forEach((cookie) => headers.append('set-cookie', cookie));
  return new Response(JSON.stringify(content), { status, headers });
}

export const answer = (data: unknown, cookies?: readonly string[]): Response => json({ ok: true, data: data ?? null }, 200, cookies);

export const refusal = ({ code, status, detail }: Refused): Response =>
  json({ ok: false, error: { code, ...detail } }, status, [], detail.retryAfter ? { 'retry-after': String(detail.retryAfter) } : {});

/** The platform has a limit for each day, which has been reached: clients know it from the status, whoever sends it. */
export const overLimit = (): Response => json({ ok: false }, 429);
export const failure = (): Response => json({ ok: false, error: { code: 'failed' } }, 500);
