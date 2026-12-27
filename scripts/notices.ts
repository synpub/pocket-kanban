import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Shipped with the extension and with the web app, directly or through another library. */
const BUNDLED = [
  '@atlaskit/pragmatic-drag-and-drop', 'bind-event-listener', 'raf-schd', '@babel/runtime', 'fractional-indexing', 'idb', 'valibot', 'fflate',
  'markdown-it', 'linkify-it', 'mdurl', 'uc.micro', 'entities', 'punycode.js',
  'prosemirror-commands', 'prosemirror-history', 'prosemirror-inputrules', 'prosemirror-keymap', 'prosemirror-markdown', 'prosemirror-model',
  'prosemirror-schema-list', 'prosemirror-state', 'prosemirror-transform', 'prosemirror-view', 'orderedmap', 'rope-sequence', 'w3c-keyname',
  '@fontsource-variable/instrument-sans',
];

/** The libraries and the font ask to keep their licenses with them. */
export function notices(): string {
  return BUNDLED.map((name) => {
    const root = fileURLToPath(new URL(`../node_modules/${name}`, import.meta.url));
    const file = readdirSync(root).find((f) => /^licen[cs]e/i.test(f));
    if (!file) throw new Error(`${name} comes without a license file`);
    return `${name}\n${'='.repeat(name.length)}\n\n${readFileSync(join(root, file), 'utf8').trim()}\n`;
  }).join('\n\n');
}
