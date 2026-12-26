import { MarkdownSerializer, type MarkdownSerializerState } from 'prosemirror-markdown';
import { Fragment, type Mark, type MarkType, type Node } from 'prosemirror-model';
import { addressesIn, normalized } from '../markdown';
import { fromMarkdown } from './parse';
import { isEmpty, schema } from './schema';

type State = MarkdownSerializerState;

const isWord = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);
const isSpace = (char: string | undefined): boolean => char !== undefined && /\s/.test(char);

interface Place {
  readonly inLink: boolean;
  readonly lineStart: boolean;
  readonly lineEnd: boolean;
  /** Something that ends a format follows, even if there is no more text. */
  readonly closed: boolean;
}

/** Whether a character could be read as formatting, given those around it. At the ends of a text, anything may follow. */
function isSpecial(text: string, at: number, { inLink, lineEnd, closed }: Place): boolean {
  const before = text[at - 1];
  const after = text[at + 1] ?? (lineEnd && !closed ? '\n' : undefined);
  switch (text[at]) {
    case '`': case '\\': return true;
    case '*': return !(isSpace(before) && isSpace(after));
    case '_': return !(isWord(before) && isWord(after)) && !(isSpace(before) && isSpace(after));
    case '~': return before === undefined || after === undefined || before === '~' || after === '~';
    case '[': return inLink;
    case ']': return inLink || after === undefined || after === '(';
    case '!': return after === undefined;
    case '<': return after === undefined || /^<[a-z][a-z0-9+.-]*[:@]|^<[^\s<>]*@/i.test(text.slice(at));
    case '&': return /^&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/i.test(text.slice(at));
    // Not an address by itself, but it could become one with what follows, or with a \ inside.
    case ':': return !inLink && /https?$/i.test(text.slice(0, at)) && (/^:\/\/\S*[^\s\w/.:-]/.test(text.slice(at)) || ((closed || !lineEnd) && /^:\/\/\S*$/.test(text.slice(at))));
    default: return false;
  }
}

/** What means something only at the start of a line. */
const atLineStart = (text: string): string => text
  .replace(/^(#{1,6}(\s|$)|>|[-+*_](\s|$)|[-_*=|:][-_*=|:\s]*$|=+)/, '\\$&')
  .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2');

/** In the text of a link: an address would go on past its end, looking for what closes these, or taking a \ as its own. */
const GOES_ON = /[\\"']|\([^)]*$|\{[^}]*$/;

function escaped(text: string, place: Place): string {
  const { inLink, lineStart, lineEnd } = place;
  const addresses = inLink ? [] : addressesIn(text);
  let out = '';
  for (let at = 0; at < text.length; at++) {
    const address = addresses.find(({ index }) => index === at);
    if (address) {
      const { url, lastIndex } = address;
      // Alone it is a link already. Next to something else, that could be taken for a part of it.
      // With a ` inside, the parser could take it for the start of code, and miss the code around it.
      const alone = !url.includes('`') && !(place.closed && text.endsWith('!')) && (at === 0 || /[\s(]/.test(text[at - 1]!)) && (lineEnd ? /^[.,;:!?)]*(\s|$)/ : /^[.,;:!?)]*\s/).test(text.slice(lastIndex));
      out += alone ? url : /[<>]/.test(url) ? `[${escaped(url, { inLink: true, lineStart: false, lineEnd: false, closed: true })}]${target(url, '')}` : `<${url}>`;
      at = lastIndex - 1;
    } else out += isSpecial(text, at, place) || (text[at] === '!' && addresses.some(({ index }) => index === at + 1)) ? `\\${text[at]}` : text[at]!;
  }
  // An address there is not a link of its own, but it would hide what follows it.
  if (inLink && GOES_ON.test(out)) out = out.replaceAll('://', '\\://');
  if (!lineStart) return out;
  const line = out.trimStart();
  return line.startsWith('\\') ? line : atLineStart(line);
}

const isBreak = (node: Node | null | undefined): boolean => node?.type === schema.nodes.hard_break;
const isBlank = (node: Node): boolean => node.isTextblock && !node.type.spec.code && !node.textContent.trim();
const linkOf = (node: Node): Mark | undefined => schema.marks.link.isInSet(node.marks);

function fence(text: string, params: string): string {
  // The language of a fence made of ` cannot have any.
  const char = params.includes('`') ? '~' : '`';
  const longest = Math.max(2, ...[...text.matchAll(char === '`' ? /`+/g : /~+/g)].map(([run]) => run.length));
  return char.repeat(longest + 1);
}

function codeTicks(text: string): readonly [string, string] {
  const ticks = '`'.repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length)) + 1);
  const pad = /^`|`$/.test(text) || (/^ .* $/.test(text) && text.trim()) ? ' ' : '';
  return [ticks + pad, pad + ticks];
}

const quoted = (title: string): string => (title ? ` "${title.replace(/\s*\n\s*/g, ' ').replace(/["\\]/g, '\\$&')}"` : '');
const target = (address: string, title: string): string =>
  `(${address ? address.replace(/[\s<>"]/g, encodeURIComponent).replace(/[()\\]|&(?=#?\w+;)/g, '\\$&') : title ? '<>' : ''}${quoted(title)})`;

const isList = ({ type }: Node): boolean => type === schema.nodes.bullet_list || type === schema.nodes.ordered_list;

/** Not one that would end the text above, or become a part of it. */
function canBeTight(list: Node): boolean {
  return list.children.every((item) => item.children.every((child, n) => {
    if (n === 0 || !isList(child)) {
      const only = child.type === schema.nodes.blockquote && child.childCount === 1 && child.firstChild!.isTextblock;
      return n === 0 && (child.isTextblock || only || (isList(child) && canBeTight(child)));
    }
    const first = child.firstChild!.firstChild!;
    return canBeTight(child) && !isBlank(first) && (child.attrs['order'] ?? 1) === 1;
  }));
}

/** What the items of a list looked like, for the list after it. */
const looks = new WeakMap<Node, string>();

/**
 * Two lists one after the other would be read as one if their items looked the same, and `- - -`
 * is not three lists, one inside the other, but a line.
 */
function lookOf(state: State, node: Node, parent: Node, index: number, [usual, other]: readonly [string, string]): string {
  const before = parent.children.slice(0, index).reverse().find((sibling) => !isBlank(sibling));
  const taken = before ? before.type === node.type && looks.get(before) === usual : /(^|\s)- $/.test((state as unknown as { readonly out: string }).out);
  const look = taken && (before || usual === '-') ? other : usual;
  looks.set(node, look);
  return look;
}

function list(state: State, node: Node, width: number, marker: (n: number) => string): void {
  const tight = node.attrs['tight'] && canBeTight(node);
  state.renderList(node.type.create({ ...node.attrs, tight }, node.content), ' '.repeat(width), marker);
}

/** Only the two highest headings can have more than one line. */
const hasLines = (heading: Node): boolean => heading.attrs['level'] <= 2 && !isBlank(heading) && heading.children.some(isBreak);
const isOneLine = (parent: Node): boolean => parent.type === schema.nodes.heading && !hasLines(parent);

function underlined(state: State, heading: Node): void {
  state.renderInline(heading);
  state.ensureNewLine();
  // Only one: more could make a table with the line above.
  state.write(heading.attrs['level'] === 1 ? '=' : '-');
  state.closeBlock(heading);
}

function paragraph(state: State, node: Node): void {
  // Nothing to say in Markdown, and it would confuse what comes next.
  if (isBlank(node)) return;
  state.renderInline(node);
  state.closeBlock(node);
}

const source = (state: State, node: Node): void => {
  state.text(node.textContent, false);
  state.closeBlock(node);
};

/** `italic` is what goes around a text in italics. */
const makeWriter = (italic: '*' | '_'): MarkdownSerializer => new MarkdownSerializer({
  paragraph,
  table: source,
  heading(state, node) {
    if (hasLines(node)) return underlined(state, node);
    state.write(`${'#'.repeat(node.attrs['level'])} `);
    state.renderInline(node, false);
    state.closeBlock(node);
  },
  blockquote(state, node) {
    state.wrapBlock('> ', null, node, () => state.renderContent(node));
  },
  code_block(state, node) {
    const params: string = node.attrs['params'];
    const edge = fence(node.textContent, params);
    state.write(`${edge}${params.startsWith(edge[0]!) ? ' ' : ''}${params}\n`);
    state.text(node.textContent, false);
    state.write('\n');
    state.write(edge);
    state.closeBlock(node);
  },
  horizontal_rule(state, node) {
    // With - or * it could be an item of a list, or underline the text above.
    state.write('___');
    state.closeBlock(node);
  },
  bullet_list(state, node, parent, index) {
    const bullet = lookOf(state, node, parent, index, ['-', '*']);
    list(state, node, 2, () => `${bullet} `);
  },
  ordered_list(state, node, parent, index) {
    const order: number = node.attrs['order'];
    const dot = lookOf(state, node, parent, index, ['.', ')']);
    const digits = String(order + node.childCount - 1).length;
    list(state, node, digits + 2, (n) => `${order + n}${dot} `.padEnd(digits + 2));
  },
  list_item: (state, node) => state.renderContent(node),
  image(state, { attrs }) {
    state.text(`![${attrs['alt']}]${target(attrs['src'], attrs['title'])}`, false);
  },
  hard_break(state, _, parent, index) {
    const rest = parent.children.slice(index + 1);
    const before = parent.children.slice(0, index);
    // Two in a row would end the paragraph.
    const useful = before.some((node) => !isBreak(node) && node.textContent.trim()) && !isBreak(rest[0]) && rest.some((node) => !isBreak(node) && node.textContent.trim());
    if (useful) state.text(isOneLine(parent) ? ' ' : '\n', false);
  },
  text(state, node, parent, index) {
    const heading = isOneLine(parent);
    const lineStart = !heading && (index === 0 || parent.children.slice(0, index).reverse().find((other) => isBreak(other) || other.textContent.trim()) === undefined || isBreak(parent.child(index - 1)));
    const text = escaped(node.text!, { inLink: linkOf(node) !== undefined, lineStart, lineEnd: !schema.marks.strike.isInSet(node.marks) && (index === parent.childCount - 1 || isBreak(parent.child(index + 1))), closed: node.marks.length > 0 });
    // The # at the end of a heading would be left out.
    state.text(heading ? text.replace(/(^|\s)#(?=#*\s*$)/, '$1\\#') : text, false);
  },
}, {
  em: { open: italic, close: italic, mixable: true, expelEnclosingWhitespace: true },
  strong: { open: '**', close: '**', mixable: true, expelEnclosingWhitespace: true },
  strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
  link: { mixable: true, open: '[', close: (_, { attrs }) => `]${target(attrs['href'], attrs['title'])}` },
  code: {
    open: (_, __, parent, index) => codeTicks(parent.child(index).text!)[0],
    close: (_, __, parent, index) => codeTicks(parent.child(index - 1).text!)[1],
    escape: false,
  },
});

/** How many of the texts from here on have the same format, one after the other. */
function lasting(texts: readonly Node[], from: number, mark: Mark): number {
  const end = texts.findIndex((node, n) => n > from && !mark.isInSet(node.marks));
  return (end < 0 ? texts.length : end) - from;
}

const EMPHASIS = [schema.marks.em, schema.marks.strong, schema.marks.strike];
const isEmphasis = ({ type }: Mark): boolean => EMPHASIS.includes(type);

/** Spaces at the ends of a format go outside it, where Markdown wants them: before anything else, as what is next to them changes. */
function trimmed(texts: readonly Node[]): readonly Node[] {
  return texts.flatMap((node, n) => {
    if (!node.isText || !node.marks.some(isEmphasis) || schema.marks.code.isInSet(node.marks)) return [node];
    const [, lead = '', text = '', trail = ''] = /^(\s*)(.*?)(\s*)$/s.exec(node.text!)!;
    const around = (...others: readonly (Node | undefined)[]): Mark[] => node.marks.filter((mark) => !isEmphasis(mark) || others.every((other) => other && mark.isInSet(other.marks)));
    const pieces: readonly (readonly [string, readonly Mark[]])[] = text
      ? [[lead, around(texts[n - 1])], [text, node.marks], [trail, around(texts[n + 1])]] : [[lead, around(texts[n - 1], texts[n + 1])]];
    return pieces.filter(([piece]) => piece).map(([piece, marks]) => schema.text(piece, marks));
  });
}

/** One format ends where another begins: next to a symbol, their marks would be read as one. A space keeps them apart. */
function spaced(texts: readonly Node[], always: boolean): readonly Node[] {
  return texts.flatMap((node, n) => {
    const before = texts[n - 1];
    if (!before?.isText || !node.isText) return [node];
    const only = (one: Node, other: Node): boolean => one.marks.some((mark) => isEmphasis(mark) && !mark.isInSet(other.marks));
    const common = node.marks.filter((mark) => mark.isInSet(before.marks) && isEmphasis(mark));
    const symbol = /([\p{P}\p{S}]|https?:\S*)$/u.test(before.text!) || /^([\p{P}\p{S}]|https?:)/u.test(node.text!)
      // The marks of a second format are symbols, too.
      || [before, node].some(({ marks }) => marks.length > 1 || marks.some((mark) => !isEmphasis(mark)));
    const changes = always ? only(before, node) || only(node, before) : only(before, node) && only(node, before);
    return changes && symbol ? [schema.text(' ', common), node] : [node];
  });
}

/** The formats that last longer go outside the others: closing and opening them again could be misread. */
function nested(node: Node, always: boolean): Node {
  if (!node.inlineContent) return node.copy(Fragment.from(node.children.map((child) => nested(child, always))));
  const texts = spaced(trimmed(node.children), always);
  return node.copy(Fragment.from(texts.map((text, n) => text.mark([...text.marks].sort((a, b) =>
    Number(a.type === schema.marks.code) - Number(b.type === schema.marks.code) || lasting(texts, n, b) - lasting(texts, n, a))))));
}

const plainAddress = (href: string): string => {
  try {
    // As the parser does first: URL alone would turn a \ into a /, and read some names of sites in another way.
    return decodeURI(new URL(normalized(href)).href);
  } catch {
    return href;
  }
};

const isItself = (text: string, address: string): boolean =>
  plainAddress(text) === address || !text.replaceAll(address.replace(/\/$/, ''), '').replaceAll('/', '');

/** What the text says, apart from the spaces: its words and, with `all`, also their formats and blocks. */
function signature(doc: Node, all: boolean): string {
  let out = '';
  let last = '';
  doc.descendants((node) => {
    if (node.isBlock) {
      last = '';
      if (isBlank(node)) return false;
      if (all && node.type !== schema.nodes.list_item) out += `<${node.type.name}${node.attrs['level'] ?? node.attrs['order'] ?? node.attrs['params'] ?? ''}>`;
      return true;
    }
    if (node.type === schema.nodes.image) out += `!${node.attrs['alt']}!${plainAddress(node.attrs['src'])}`;
    const text = node.isText ? node.text!.replace(/\s/g, '') : '';
    if (!text) return true;
    const href = linkOf(node)?.attrs['href'];
    // An address that is a link to itself is just an address, also when it is there twice.
    const link = href === undefined || isItself(text, plainAddress(href)) ? [] : [`link ${plainAddress(href)}`];
    const formats = [...node.marks.map(({ type }) => type.name).filter((name) => all && name !== 'link').sort(), ...link].join();
    if (formats !== last) out += `{${last = formats}}`;
    out += text;
    return true;
  });
  return out;
}

const without = (node: Node, types: readonly MarkType[]): Node => (node.isText ? node.mark(node.marks.filter(({ type }) => !types.includes(type)))
  : node.isLeaf ? node : node.copy(Fragment.from(node.children.map((child) => without(child, types)))));
const loose = (node: Node): Node => (node.isTextblock || node.isLeaf ? node
  : node.type.create('tight' in node.attrs ? { ...node.attrs, tight: false } : node.attrs, node.children.map(loose)));

const star = makeWriter('*');
const under = makeWriter('_');
const write = (writer: MarkdownSerializer, doc: Node, always = false): string => writer.serialize(nested(doc, always)).trimEnd();

/** From the most faithful. The last ones give up the formats, to save at least the words. */
const WAYS: readonly ((doc: Node) => string)[] = [
  (doc) => write(star, doc),
  (doc) => write(under, doc),
  (doc) => write(star, doc, true),
  (doc) => write(star, loose(doc), true),
  (doc) => write(star, without(doc, EMPHASIS)),
  (doc) => write(star, loose(without(doc, Object.values(schema.marks)))),
];

/**
 * Markdown has no way to say some combinations of formats, and which ones depends on the text around
 * them. So the result is read again: if it says something else, another way is tried.
 */
export function toMarkdown(doc: Node): string {
  if (isEmpty(doc)) return '';
  const wanted = signature(doc, true);
  const tried: { readonly text: string; readonly read: Node }[] = [];
  for (const way of WAYS) {
    const text = way(doc);
    const read = fromMarkdown(text);
    if (signature(read, true) === wanted) return text;
    tried.push({ text, read });
  }
  const words = signature(doc, false);
  return (tried.find(({ read }) => signature(read, false) === words) ?? tried.at(-1)!).text;
}
