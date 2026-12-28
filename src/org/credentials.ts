/**
 * How a request says who makes it. The web app has a cookie, that its scripts cannot read. The extension sends the
 * secret of its session: never together with a cookie, nor to where a server would like to send it on.
 */
export const waysOf = (session: string | undefined): Pick<RequestInit, 'credentials' | 'redirect'> =>
  (session === undefined ? { credentials: 'same-origin' } : { credentials: 'omit', redirect: 'error' });

export const bearerOf = (session: string | undefined): Readonly<Record<string, string>> => (session ? { authorization: ['Bearer', session].join(' ') } : {});
