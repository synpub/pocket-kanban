import { Fragment, Slice, type Node, type NodeType } from 'prosemirror-model';
import { fromMarkdown, plainDoc } from './parse';
import { safeHtml, schema } from './schema';

type From = 'here' | 'text' | 'page';

const CODE = [schema.nodes.code_block!, schema.nodes.table!];
/** These stay what they are wherever they are pasted. The title of a page is more often wanted as plain words. */
const WHOLE: Readonly<Record<From, readonly NodeType[]>> = { here: [], text: [schema.nodes.heading!, ...CODE], page: CODE };

function openDepth({ content }: Slice, depth: number, whole: readonly NodeType[], next: (parent: Fragment | Node) => Node | null): number {
  let open = 0;
  for (let node = next(content); node && open < depth && !whole.includes(node.type); node = next(node)) open++;
  return open;
}

/** Pasted text may be Markdown, unless it is asked to be `plain`. */
export function pastedText(text: string, plain: boolean): Slice {
  const read = (part: string): Fragment => (plain ? plainDoc(part) : fromMarkdown(part)).content;
  if (/[\r\n]/.test(text)) return Slice.maxOpen(read(text));
  const [, before = '', line = '', after = ''] = /^(\s*)(.*?)(\s*)$/s.exec(text)!;
  const content = read(line);
  const only = content.childCount === 1 && content.firstChild!.type === schema.nodes.paragraph ? content.firstChild! : null;
  if (!only) return Slice.maxOpen(content);
  // A piece of a line: the spaces around it matter.
  const space = (spaces: string): Node[] => (spaces ? [schema.text(spaces)] : []);
  return new Slice(Fragment.from([...space(before), ...only.children, ...space(after)]), 0, 0);
}

/** The first and the last block continue the text around them, apart from those that stay whole. */
export function closed(slice: Slice, from: From): Slice {
  const start = openDepth(slice, slice.openStart, WHOLE[from], (parent) => parent.firstChild);
  return new Slice(slice.content, start, openDepth(slice, slice.openEnd, WHOLE[from], (parent) => parent.lastChild));
}

interface PasteProps {
  readonly transformPastedHTML: (html: string) => string;
  readonly clipboardTextParser: (text: string, context: unknown, plain: boolean) => Slice;
  readonly transformPasted: (slice: Slice) => Slice;
}

/** How an editor reads what is pasted: first from HTML or from text, then what comes out of either. */
export function pasteProps(): PasteProps {
  let from: From = 'text';
  return {
    transformPastedHTML: (html) => {
      from = html.includes('data-pm-slice') ? 'here' : 'page';
      return safeHtml(html);
    },
    clipboardTextParser: (text, _, plain) => {
      from = 'text';
      return pastedText(text, plain);
    },
    transformPasted: (slice) => closed(slice, from),
  };
}
