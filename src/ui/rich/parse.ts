import type MarkdownIt from 'markdown-it';
import { MarkdownParser } from 'prosemirror-markdown';
import type { Node } from 'prosemirror-model';
import { addressesIn, linesOf, MAX_NESTING, parseMarkdown, type Token } from '../markdown';
import { isEmpty, schema } from './schema';

const cell = (token: Token): string => token.content.replace(/\|/g, '\\|');
const ruleFor = (token: Token): string => ({ left: ':--', right: '--:', center: ':-:' }[/text-align:(\w+)/.exec(String(token.attrGet('style')))?.[1] ?? ''] ?? '---');
const rowOf = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;

/** The source of a table, from its tokens: its lines may have been inside a quote or a list. */
function tableSource(tokens: readonly Token[]): string {
  const rows: string[][] = [];
  const rules: string[] = [];
  for (const [n, token] of tokens.entries()) {
    if (token.type === 'tr_open') rows.push([]);
    if (token.type === 'th_open') rules.push(ruleFor(token));
    if (token.type === 'th_open' || token.type === 'td_open') rows.at(-1)!.push(cell(tokens[n + 1]!));
  }
  const [head = [], ...body] = rows.map(rowOf);
  return [head, rowOf(rules), ...body].join('\n');
}

function withText(token: Token, type: string, content: string): Token {
  return Object.assign(Object.create(Object.getPrototypeOf(token)) as Token, token, { type, tag: '', nesting: 0, children: null, content });
}

/** Written as <address>, but it would be a link also without. */
function isBare(tokens: readonly Token[], open: number): boolean {
  const { content = '' } = tokens[open + 1] ?? {};
  const [address] = addressesIn(content);
  const before = tokens[open - 1];
  const after = tokens[open + 3];
  return address?.url === content && (!before || /\s$/.test(before.content)) && (!after || /^\s/.test(after.content));
}

/** Bare addresses are plain text, and links always have something to click. */
function inline(tokens: readonly Token[]): Token[] {
  const links: { readonly token: Token; readonly auto: boolean }[] = [];
  // Bold inside bold ends with the outer one, but here the first end would be the only one.
  const depth: Record<string, number> = {};
  return tokens.flatMap((token, n) => {
    if (token.type === 'link_open') {
      const auto = token.markup === 'linkify' || (token.markup === 'autolink' && isBare(tokens, n));
      links.push({ token, auto });
      if (!auto && tokens[n + 1]?.type === 'link_close') return [token, withText(token, 'text', String(token.attrGet('href')))];
    }
    if (token.type === 'link_open') return links.at(-1)!.auto ? [] : [token];
    if (token.type === 'link_close') {
      const closed = links.pop();
      const outer = links.at(-1);
      // The parser allows a link inside another, in some cases: the outer one goes on after it.
      return closed?.auto ? [] : [token, ...(outer && !outer.auto ? [outer.token] : [])];
    }
    if (token.nesting === 0) return [token];
    const now = (depth[token.tag] ?? 0) + token.nesting;
    depth[token.tag] = now;
    return now === (token.nesting > 0 ? 1 : 0) ? [token] : [];
  });
}

function prepare(tokens: readonly Token[]): Token[] {
  const out: Token[] = [];
  for (let n = 0; n < tokens.length; n++) {
    const token = tokens[n]!;
    if (token.type === 'table_open') {
      const end = tokens.findIndex((other, at) => at > n && other.type === 'table_close');
      out.push(withText(token, 'table', tableSource(tokens.slice(n, end))));
      n = end;
    } else out.push(token.children ? Object.assign(withText(token, token.type, token.content), { children: inline(token.children) }) : token);
  }
  return out;
}

function isTight(tokens: readonly Token[], from: number): boolean {
  const first = tokens.slice(from + 1, from + 4).find(({ type }) => type !== 'list_item_open');
  return first?.type !== 'paragraph_open' || first.hidden;
}

const reader = new MarkdownParser(schema, { parse: (text: string) => prepare(parseMarkdown(text)) } as unknown as MarkdownIt, {
  paragraph: { block: 'paragraph' },
  heading: { block: 'heading', getAttrs: (token) => ({ level: Number(token.tag.slice(1)) }) },
  blockquote: { block: 'blockquote' },
  bullet_list: { block: 'bullet_list', getAttrs: (_, tokens, n) => ({ tight: isTight(tokens, n) }) },
  ordered_list: { block: 'ordered_list', getAttrs: (token, tokens, n) => ({ order: Number(token.attrGet('start') ?? 1), tight: isTight(tokens, n) }) },
  list_item: { block: 'list_item' },
  code_block: { block: 'code_block', noCloseToken: true },
  fence: { block: 'code_block', getAttrs: (token) => ({ params: token.info.trim() }), noCloseToken: true },
  table: { block: 'table', noCloseToken: true },
  hr: { node: 'horizontal_rule' },
  softbreak: { node: 'hard_break' },
  hardbreak: { node: 'hard_break' },
  image: { node: 'image', getAttrs: (token) => ({ src: token.attrGet('src') ?? '', alt: token.content, title: token.attrGet('title') ?? '' }) },
  link: { mark: 'link', getAttrs: (token) => ({ href: token.attrGet('href') ?? '', title: token.attrGet('title') ?? '' }) },
  em: { mark: 'em' },
  strong: { mark: 'strong' },
  s: { mark: 'strike' },
  code_inline: { mark: 'code', noCloseToken: true },
});

/** The text as it was typed, with nothing read as formatting. */
export function plainDoc(text: string): Node {
  const paragraphs = linesOf(text).map((lines) => schema.node('paragraph', null,
    lines.flatMap((line, n) => [...(n ? [schema.node('hard_break')] : []), ...(line ? [schema.text(line)] : [])])));
  return schema.node('doc', null, paragraphs);
}

export function fromMarkdown(text: string): Node {
  // Past this depth the parser leaves things out.
  if (parseMarkdown(text).some(({ level }) => level >= MAX_NESTING - 1)) return plainDoc(text);
  const doc = reader.parse(text);
  // Shown as it was written, too: for example, only the start of a block of code.
  return isEmpty(doc) ? plainDoc(text) : doc;
}
