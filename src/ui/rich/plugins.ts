import { baseKeymap, chainCommands } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { MarkType } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import { Plugin } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { addressesIn, isWebAddress } from '../markdown';
import { ACTIONS, belowCode, hardBreak, leaveCode } from './commands';
import { schema } from './schema';

const { nodes, marks } = schema;

/** `**text**` becomes bold as its last character is typed, for those who write Markdown by habit. */
const markRule = (pattern: RegExp, type: MarkType): InputRule => new InputRule(pattern, (state, match, start, end) => {
  const [all, before = '', text = ''] = match;
  const from = start + before.length;
  if (state.doc.rangeHasMark(from, end, marks.code!)) return null;
  const edge = (all.length - before.length - text.length) / 2;
  // The character just typed is not in the document yet, unless it comes from an input method.
  return state.tr.delete(from + edge + text.length, end).delete(from, from + edge)
    .addMark(from, from + text.length, type.create()).removeStoredMark(type);
}, { inCodeMark: false });

/** `[text](https://…)`, in the same way. */
const linkRule = new InputRule(/\[([^[\]]+)\]\((https?:\/\/[^\s()]+)\)$/, (state, [, text = '', href = ''], start, end) => (isWebAddress(href)
  ? state.tr.delete(start + 1 + text.length, end).delete(start, start + 1).addMark(start, start + text.length, marks.link!.create({ href })).removeStoredMark(marks.link!)
  : null), { inCodeMark: false });

const rules = inputRules({
  rules: [
    textblockTypeInputRule(/^(#{1,6})\s$/, nodes.heading!, ([, hashes]) => ({ level: hashes!.length })),
    textblockTypeInputRule(/^```$/, nodes.code_block!),
    wrappingInputRule(/^\s*>\s$/, nodes.blockquote!),
    wrappingInputRule(/^\s*[-+*]\s$/, nodes.bullet_list!),
    wrappingInputRule(/^(\d{1,9})[.)]\s$/, nodes.ordered_list!, ([, order]) => ({ order: Number(order) }), ([, order], list) => list.childCount + list.attrs['order'] === Number(order)),
    markRule(/(^|[^*])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, marks.strong!),
    markRule(/(^|[^*])\*([^*\s](?:[^*]*[^*\s])?)\*$/, marks.em!),
    markRule(/(^|[^~])~~([^~\s](?:[^~]*[^~\s])?)~~$/, marks.strike!),
    markRule(/(^|[^`])`([^`]+)`$/, marks.code!),
    linkRule,
  ],
});

const keys = keymap({
  ...Object.fromEntries(ACTIONS.map(({ key, run }) => [key, run])),
  'Mod-z': undo, 'Mod-Shift-z': redo, 'Mod-y': redo,
  Backspace: undoInputRule,
  Enter: chainCommands(leaveCode, splitListItem(nodes.list_item!)),
  'Shift-Enter': hardBreak,
  ArrowDown: belowCode,
  // Elsewhere, Tab goes to the next field as usual.
  Tab: sinkListItem(nodes.list_item!),
  'Shift-Tab': liftListItem(nodes.list_item!),
});

/** Mod-Enter is for sending. */
const { 'Mod-Enter': _, ...base } = baseKeymap;

/** Addresses look like the links they will be. */
const addresses = new Plugin({
  props: {
    decorations({ doc }) {
      const found: Decoration[] = [];
      doc.descendants((node, pos) => {
        if (node.type.spec.code) return false;
        if (node.isText && !marks.link!.isInSet(node.marks) && !marks.code!.isInSet(node.marks)) {
          for (const { index, lastIndex } of addressesIn(node.text!)) found.push(Decoration.inline(pos + index, pos + lastIndex, { class: 'address' }));
        }
        return true;
      });
      return DecorationSet.create(doc, found);
    },
  },
});

export const plugins = [rules, keys, keymap(base), history(), addresses];
