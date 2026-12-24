import { cleanLine, cut } from '../board/text';
import { LIMITS } from '../model/limits';

export interface Page {
  readonly title: string;
  readonly link: string;
}

export const NO_PAGE: Page = { title: '', link: '' };
/** In the description it goes between angle brackets. */
const MAX_LINK = LIMITS.description - 2;

/** What the user wrote as an address, complete. Null if it is not one of the web. */
export function webAddress(text: string): string | null {
  const written = text.trim();
  // `localhost:5199` has no scheme either, although it looks like one.
  const complete = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(written) ? written : `https://${written}`;
  const url = URL.canParse(complete) ? new URL(complete) : null;
  return url && /^https?:$/.test(url.protocol) && url.hostname && url.href.length <= MAX_LINK ? url.href : null;
}

/** What to say of the page in a tab: nothing if it is not of the web. */
export function pageOf(tab: { readonly title?: string | undefined; readonly url?: string | undefined } | undefined): Page {
  const link = /^https?:/i.test(tab?.url ?? '') ? webAddress(tab!.url!) : null;
  return link ? { title: cut(cleanLine(tab!.title ?? ''), LIMITS.title), link } : NO_PAGE;
}

/** Markdown for a link, whatever characters the address has: they are all encoded by now. */
export const linkText = (link: string): string => (link ? `<${link}>` : '');
