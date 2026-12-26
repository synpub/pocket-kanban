import MarkdownIt from 'markdown-it';
import { t } from '../i18n';
import { el } from './dom';

export type Token = ReturnType<MarkdownIt['parse']>[number];

export const isWebAddress = (address: string): boolean => /^https?:\/\//i.test(address) && URL.canParse(address);

/** More than this, and a table is shown as it was written: a few characters can ask for tens of thousands. */
const MAX_CELLS = 1000;

/** Past this depth, which is the default of the parser, it leaves things out. */
export const MAX_NESTING = 100;

function makeParser(): MarkdownIt {
  // HTML stays text.
  const parser = new MarkdownIt({ html: false, linkify: true });
  parser.validateLink = isWebAddress;
  // An address is shown as it was written, not made to look nicer: that could hide where it goes.
  parser.normalizeLinkText = (address) => address;
  parser.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false }).add('ftp:', null).add('mailto:', null).add('//', null);
  // `[name]: address` would not be shown at all, and a note may well look like that.
  return parser.disable('reference');
}

const parser = makeParser();
const parserWithoutTables = makeParser().disable('table');

/** More cells than allowed: the tables stay text. */
export function parseMarkdown(text: string): Token[] {
  const tokens = parser.parse(text, {});
  const cells = tokens.filter(({ type }) => type === 'th_open' || type === 'td_open').length;
  return cells > MAX_CELLS ? parserWithoutTables.parse(text, {}) : tokens;
}

/** An address as the parser writes it in a link. */
export const normalized = (address: string): string => parser.normalizeLink(address);

interface Address { readonly index: number; readonly lastIndex: number; readonly url: string }

/** The addresses that become links by themselves, found as the parser does. */
export function addressesIn(text: string): readonly Address[] {
  const found: Address[] = [];
  for (const { index } of text.matchAll(/(?<![a-z0-9.+-])https?:\/\//gi)) {
    if (index < (found.at(-1)?.lastIndex ?? 0)) continue;
    const url = parser.linkify.matchAtStart(text.slice(index))?.url.replace(/\*+$/, '');
    if (url && isWebAddress(parser.normalizeLink(url))) found.push({ index, lastIndex: index + url.length, url });
  }
  return found;
}

const CONTAINERS = new Set(['p', 'ul', 'ol', 'li', 'blockquote', 'em', 'strong', 's', 'table', 'thead', 'tbody', 'tr', 'th', 'td']);

/** `[text]()` is allowed, but goes nowhere. */
const linkTo = (address: string | null): HTMLElement => (address && isWebAddress(address)
  ? el('a', { attrs: { href: address, target: '_blank', rel: 'noopener noreferrer' } }) : el('span'));

function container(token: Token): HTMLElement {
  const { tag } = token;
  if (tag === 'a') return linkTo(token.attrGet('href'));
  // The panel already has headings of the first two levels.
  if (/^h[1-6]$/.test(tag)) return el(`h${Math.min(6, Number(tag[1]) + 2)}` as 'h3', { attrs: { 'data-level': tag[1]! } });
  const element = document.createElement(CONTAINERS.has(tag) ? tag : 'p');
  const start = token.attrGet('start');
  if (tag === 'ol' && start !== null) element.setAttribute('start', String(start));
  return element;
}

function leaf(token: Token, inLink: boolean): Node | string {
  switch (token.type) {
    case 'inline': return build(token.children ?? []);
    case 'softbreak': case 'hardbreak': return el('br');
    case 'hr': return el('hr');
    case 'code_inline': return el('code', { text: token.content });
    case 'code_block': case 'fence': return el('pre', {}, el('code', { text: token.content }));
    // Showing it would tell its site who is reading, and when.
    case 'image': return inLink ? token.content : image(token);
    default: return token.content;
  }
}

function image(token: Token): HTMLElement {
  const link = linkTo(token.attrGet('src'));
  link.textContent = token.content || (token.attrGet('src') ?? '');
  return explained(link);
}

/** Says where a link goes, if its text does not. */
function explained(link: HTMLElement): HTMLElement {
  const address = link.getAttribute('href');
  // It would be there, but nobody could see it.
  if (!link.textContent?.trim()) link.textContent = address;
  if (address && link.textContent !== address) link.title = address;
  return link;
}

/** A wide table scrolls, also from the keyboard, instead of widening everything. */
const scrolling = (table: HTMLElement): HTMLElement => el('div', { class: 'table', attrs: { role: 'region', 'aria-label': t.detail.table, tabindex: 0 } }, table);

function build(tokens: readonly Token[]): DocumentFragment {
  const root = document.createDocumentFragment();
  const open: (DocumentFragment | HTMLElement)[] = [root];
  for (const token of tokens) {
    // The paragraphs of a list without blank lines.
    if (token.hidden) continue;
    if (token.nesting < 0) {
      const closed = open.pop()!;
      if (token.tag === 'a') explained(closed as HTMLElement);
    } else {
      const node = token.nesting > 0 ? container(token) : leaf(token, open.some((element) => element instanceof HTMLAnchorElement));
      open.at(-1)!.append(token.tag === 'table' ? scrolling(node as HTMLElement) : node);
      if (token.nesting > 0) open.push(node as HTMLElement);
    }
  }
  return root;
}

/** The lines of each paragraph, with nothing read as formatting. */
export const linesOf = (text: string): readonly (readonly string[])[] => text.trim().split(/(?:\r?\n[ \t]*){2,}/).map((part) => part.split(/\r?\n/));

/** Elements made one by one: no text of the user is ever read as HTML. */
export function markdown(text: string): DocumentFragment {
  const shown = build(parseMarkdown(text));
  // For example, too many quotes one inside the other.
  if (text.trim() && !shown.textContent?.trim() && !shown.querySelector('hr')) shown.replaceChildren(...linesOf(text).map((lines) => el('p', {}, ...lines.flatMap((line, n) => (n ? [el('br'), line] : [line])))));
  return shown;
}
