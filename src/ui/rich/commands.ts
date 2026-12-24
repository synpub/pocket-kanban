import { chainCommands, exitCode, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import type { MarkType, Node, NodeType } from 'prosemirror-model';
import { liftListItem, wrapInList } from 'prosemirror-schema-list';
import { TextSelection, type Command, type EditorState } from 'prosemirror-state';
import { liftTarget } from 'prosemirror-transform';
import { schema } from './schema';

const { nodes, marks } = schema;
type ListType = typeof nodes.bullet_list;

/** The closest block of one of these types around the cursor. */
function around({ selection: { $from } }: EditorState, ...types: readonly (NodeType | undefined)[]): { readonly node: Node; readonly pos: number } | null {
  for (let depth = $from.depth; depth > 0; depth--) {
    if (types.includes($from.node(depth).type)) return { node: $from.node(depth), pos: $from.before(depth) };
  }
  return null;
}

/** Takes the list off, turns it into one of the other kind, or makes one. */
export const toggleList = (type: ListType): Command => (state, dispatch) => {
  const list = around(state, nodes.bullet_list, nodes.ordered_list);
  if (list?.node.type === type) return liftListItem(nodes.list_item!)(state, dispatch);
  if (list) {
    dispatch?.(state.tr.setNodeMarkup(list.pos, type, { tight: list.node.attrs['tight'] }));
    return true;
  }
  return wrapInList(type!)(state, dispatch);
};

export const toggleQuote: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  const range = $from.blockRange($to, (node) => node.type === nodes.blockquote);
  const depth = range && liftTarget(range);
  if (!range || depth === null) return wrapIn(nodes.blockquote!)(state, dispatch);
  dispatch?.(state.tr.lift(range, depth).scrollIntoView());
  return true;
};

const isIn = (type: NodeType | undefined, state: EditorState): boolean => state.selection.$from.parent.type === type;

export const toggleBlock = (type: NodeType | undefined, attrs = {}): Command => (state, dispatch) =>
  setBlockType(isIn(type, state) ? nodes.paragraph! : type!, isIn(type, state) ? null : attrs)(state, dispatch);

/** The link that the cursor is in, or at the edge of. */
function linkAround({ selection: { $from } }: EditorState): { readonly from: number; readonly to: number; readonly href: string } | null {
  const { parent, parentOffset } = $from;
  const near = [parent.childAfter(parentOffset), parent.childBefore(parentOffset)].find(({ node }) => node && marks.link!.isInSet(node.marks));
  const mark = near?.node && marks.link!.isInSet(near.node.marks);
  if (!near || !mark) return null;
  let first = near.index;
  let last = near.index;
  while (first > 0 && mark.isInSet(parent.child(first - 1).marks)) first--;
  while (last < parent.childCount - 1 && mark.isInSet(parent.child(last + 1).marks)) last++;
  const sizes = parent.children.map(({ nodeSize }) => nodeSize);
  const upTo = (n: number): number => $from.start() + sizes.slice(0, n).reduce((sum, size) => sum + size, 0);
  return { from: upTo(first), to: upTo(last + 1), href: mark.attrs['href'] };
}

export const linkAt = (state: EditorState): string | null => linkAround(state)?.href ?? null;

/** On the selected text, on the whole link where the cursor is, or as new text. An empty address takes the link off. */
export const setLink = (href: string): Command => (state, dispatch) => {
  const { from, to, empty } = state.selection;
  const place = empty ? linkAround(state) ?? { from, to } : { from, to };
  const { tr } = state;
  const mark = marks.link!.create({ href });
  if (place.from === place.to) {
    if (!href || !state.selection.$from.parent.inlineContent || state.selection.$from.parent.type.spec.code) return false;
    tr.replaceSelectionWith(schema.text(href, mark.addToSet(state.storedMarks ?? state.selection.$from.marks())), false);
  } else {
    tr.removeMark(place.from, place.to, marks.link);
    if (href) tr.addMark(place.from, place.to, mark);
  }
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** Two new lines at the end of a block of code leave it. */
export const leaveCode: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  const { parent } = $from;
  if (!empty || !parent.type.spec.code || $from.parentOffset !== parent.content.size || !parent.textContent.endsWith('\n')) return false;
  if (!dispatch) return true;
  const without = state.apply(state.tr.delete($from.pos - 1, $from.pos));
  return exitCode(without, (tr) => {
    const all = state.tr.delete($from.pos - 1, $from.pos);
    for (const step of tr.steps) all.step(step);
    dispatch(all.setSelection(TextSelection.create(all.doc, tr.selection.from)).scrollIntoView());
  }, view);
};

/** Out of a block of code with nothing below it, where otherwise no key would lead. */
export const belowCode: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  const last = $from.depth === 1 && $from.index(0) === state.doc.childCount - 1;
  return empty && last && $from.parent.type.spec.code === true && $from.parentOffset === $from.parent.content.size && exitCode(state, dispatch, view);
};

export const hardBreak: Command = chainCommands(exitCode, (state, dispatch) => {
  dispatch?.(state.tr.replaceSelectionWith(nodes.hard_break!.create()).scrollIntoView());
  return true;
});

export interface Action {
  readonly name: string;
  readonly icon: 'bold' | 'italic' | 'strike' | 'code' | 'heading' | 'bullets' | 'numbers' | 'quote' | 'codeBlock';
  /** For prosemirror-keymap. */
  readonly key: string;
  readonly run: Command;
  readonly isOn: (state: EditorState) => boolean;
}

function markAction(name: string, icon: Action['icon'], key: string, type: MarkType | undefined): Action {
  const isOn = (state: EditorState): boolean => {
    const { from, to, empty, $from } = state.selection;
    return empty ? !!type!.isInSet(state.storedMarks ?? $from.marks()) : state.doc.rangeHasMark(from, to, type!);
  };
  return { name, icon, key, run: toggleMark(type!), isOn };
}

/** What the buttons do, in order. */
export const ACTIONS: readonly Action[] = [
  markAction('Bold', 'bold', 'Mod-b', marks.strong),
  markAction('Italic', 'italic', 'Mod-i', marks.em),
  markAction('Strikethrough', 'strike', 'Mod-Shift-x', marks.strike),
  markAction('Code', 'code', 'Mod-e', marks.code),
  { name: 'Heading', icon: 'heading', key: 'Mod-Alt-2', run: toggleBlock(nodes.heading, { level: 2 }), isOn: (state) => isIn(nodes.heading, state) },
  { name: 'Bulleted list', icon: 'bullets', key: 'Mod-Shift-8', run: toggleList(nodes.bullet_list), isOn: (state) => around(state, nodes.bullet_list, nodes.ordered_list)?.node.type === nodes.bullet_list },
  { name: 'Numbered list', icon: 'numbers', key: 'Mod-Shift-7', run: toggleList(nodes.ordered_list), isOn: (state) => around(state, nodes.bullet_list, nodes.ordered_list)?.node.type === nodes.ordered_list },
  { name: 'Quote', icon: 'quote', key: 'Mod-Shift-9', run: toggleQuote, isOn: (state) => around(state, nodes.blockquote) !== null },
  { name: 'Code block', icon: 'codeBlock', key: 'Mod-Alt-c', run: toggleBlock(nodes.code_block), isOn: (state) => isIn(nodes.code_block, state) },
];
