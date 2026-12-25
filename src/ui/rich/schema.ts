import { Schema, type DOMOutputSpec, type Node, type TagParseRule } from 'prosemirror-model';
import { t } from '../../i18n';
import { isWebAddress } from '../markdown';

const block = (tag: string, content: string) => ({ content, group: 'block', defining: true, parseDOM: [{ tag }], toDOM: (): DOMOutputSpec => [tag, 0] });
const mark = (tag: string, ...others: readonly string[]) => ({ parseDOM: [tag, ...others].map((name) => ({ tag: name })), toDOM: (): DOMOutputSpec => [tag, 0] });

/** Some programs, such as Google Docs, put the formats in the style. See `safeHtml`. */
const styled = (tag: string, pattern: RegExp, wanted: boolean): TagParseRule => ({
  tag, consuming: false, getAttrs: (element) => (pattern.test(element.dataset['style'] ?? '') === wanted ? null : false),
});

const LEVELS = [1, 2, 3, 4, 5, 6] as const;

/** What the elements alone do not say goes with them as data, so that nothing is lost by cutting and pasting. */
const levelOf = ({ dataset, localName }: HTMLElement): number => {
  const level = Number(dataset['level']);
  return LEVELS.some((known) => known === level) ? level : Number(localName[1]);
};
const looseData = ({ attrs }: Node): Record<string, string> => (attrs['tight'] ? {} : { 'data-loose': '' });
const isTight = ({ dataset }: HTMLElement): boolean => dataset['loose'] === undefined;
/** Like the parser: a link to nowhere is allowed. */
const isAllowed = (address: string): boolean => !address || isWebAddress(address);

/**
 * What the editor can hold: everything that Markdown can say here, also what has no button. The
 * elements are the same as those of the text once saved, so that nothing changes look.
 */
export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    // First: it is what fills an empty place.
    paragraph: { content: 'inline*', group: 'block', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
    heading: {
      attrs: { level: { default: 2 } }, content: 'inline*', group: 'block', defining: true,
      parseDOM: LEVELS.map((level) => ({ tag: `h${level}`, getAttrs: (element) => ({ level: levelOf(element) }) })),
      toDOM: ({ attrs }) => [`h${Math.min(6, attrs['level'] + 2)}`, { 'data-level': attrs['level'] }, 0],
    },
    blockquote: block('blockquote', 'block+'),
    bullet_list: {
      content: 'list_item+', group: 'block', defining: true, attrs: { tight: { default: true } },
      parseDOM: [{ tag: 'ul', getAttrs: (list) => ({ tight: isTight(list) }) }], toDOM: (node) => ['ul', looseData(node), 0],
    },
    ordered_list: {
      content: 'list_item+', group: 'block', attrs: { order: { default: 1 }, tight: { default: true } },
      parseDOM: [{ tag: 'ol', getAttrs: (list) => ({ order: Math.min(999_999_999, Math.max(0, (list as HTMLOListElement).start)), tight: isTight(list) }) }],
      toDOM: (node) => ['ol', { ...looseData(node), ...(node.attrs['order'] === 1 ? {} : { start: node.attrs['order'] }) }, 0],
    },
    list_item: { content: 'block+', defining: true, parseDOM: [{ tag: 'li' }], toDOM: () => ['li', 0] },
    code_block: {
      attrs: { params: { default: '' } }, content: 'text*', marks: '', group: 'block', code: true, defining: true,
      parseDOM: [{ tag: 'pre', preserveWhitespace: 'full', getAttrs: ({ dataset }) => ({ params: (dataset['params'] ?? '').replace(/\s+/g, ' ').trim() }) }],
      toDOM: ({ attrs }) => ['pre', attrs['params'] ? { 'data-params': attrs['params'] } : {}, ['code', 0]],
    },
    /** Its source: rare enough not to deserve an editor, but it must not be lost. */
    table: {
      content: 'text*', marks: '', group: 'block', code: true, defining: true,
      // Before the blocks of code.
      parseDOM: [{ tag: 'pre.table-source', preserveWhitespace: 'full', priority: 60 }],
      toDOM: () => ['pre', { class: 'table-source', title: t.detail.table }, ['code', 0]],
    },
    horizontal_rule: { group: 'block', parseDOM: [{ tag: 'hr' }], toDOM: () => ['hr'] },
    text: { group: 'inline' },
    hard_break: { inline: true, group: 'inline', selectable: false, leafText: () => '\n', parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
    /** Shown as its description: loading it would tell its site who is writing. */
    image: {
      attrs: { src: {}, alt: { default: '' }, title: { default: '' } }, inline: true, group: 'inline',
      leafText: ({ attrs }) => attrs['alt'] || attrs['src'],
      parseDOM: [{
        tag: 'span.picture[data-src]', priority: 60,
        getAttrs: ({ dataset }) => isAllowed(dataset['src']!) && { src: dataset['src'], alt: dataset['alt'] ?? '', title: dataset['title'] ?? '' },
      }],
      toDOM: ({ attrs }) => ['span', { class: 'picture', title: attrs['src'], 'data-src': attrs['src'], 'data-alt': attrs['alt'], 'data-title': attrs['title'] }, attrs['alt'] || attrs['src']],
    },
  },
  marks: {
    link: {
      attrs: { href: {}, title: { default: '' } }, inclusive: false,
      parseDOM: [
        { tag: 'a[href]', getAttrs: (link) => { const href = link.getAttribute('href')!; return isWebAddress(href) && { href: new URL(href).href }; } },
        { tag: 'span.address[data-href]', getAttrs: ({ dataset }) => isAllowed(dataset['href']!) && { href: dataset['href'], title: dataset['title'] ?? '' } },
      ],
      // Not a real address: it would open while editing.
      toDOM: ({ attrs }) => ['span', { class: 'address', title: attrs['href'], 'data-href': attrs['href'], 'data-title': attrs['title'] }, 0],
    },
    em: { ...mark('em'), parseDOM: [{ tag: 'em' }, styled('i', /font-style:\s*normal/i, false), styled('span[data-style]', /font-style:\s*italic/i, true)] },
    strong: { ...mark('strong'), parseDOM: [{ tag: 'strong' }, styled('b', /font-weight:\s*(normal|400)/i, false), styled('span[data-style]', /font-weight:\s*(bold|[6-9]00)/i, true)] },
    strike: mark('s', 'del', 'strike'),
    // Last: nothing can be formatted inside it.
    code: { ...mark('code'), code: true },
  },
});

/** Nothing to read in it, whatever its blocks. */
export function isEmpty(doc: Node): boolean {
  let empty = true;
  doc.descendants((node) => {
    if (node.type === schema.nodes.horizontal_rule || node.type === schema.nodes.image || node.text?.trim()) empty = false;
    return empty;
  });
  return empty;
}

/**
 * Pasted HTML is only read, never shown, but the security policy of the page would still complain of
 * the styles in it. They become plain data, from which only bold and italic are taken.
 */
export const safeHtml = (html: string): string => html
  .replace(/<style\b[\s\S]*?<\/style>/gi, '')
  .replace(/<[a-z][^>]*>/gi, (tag) => tag.replace(/\sstyle(?=\s*=)/gi, ' data-style'));
