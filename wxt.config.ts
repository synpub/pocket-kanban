import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';

/** Shipped with the extension, directly or through another library. */
const BUNDLED = [
  '@atlaskit/pragmatic-drag-and-drop', 'bind-event-listener', 'raf-schd', '@babel/runtime', 'fractional-indexing', 'idb', 'valibot', 'fflate',
  'markdown-it', 'linkify-it', 'mdurl', 'uc.micro', 'entities', 'punycode.js',
  'prosemirror-commands', 'prosemirror-history', 'prosemirror-inputrules', 'prosemirror-keymap', 'prosemirror-markdown', 'prosemirror-model',
  'prosemirror-schema-list', 'prosemirror-state', 'prosemirror-transform', 'prosemirror-view', 'orderedmap', 'rope-sequence', 'w3c-keyname',
  '@fontsource-variable/instrument-sans',
];

/** The libraries and the font ask to keep their licenses with them. */
function notices(): string {
  return BUNDLED.map((name) => {
    const root = fileURLToPath(new URL(`node_modules/${name}`, import.meta.url));
    const file = readdirSync(root).find((f) => /^licen[cs]e/i.test(f));
    if (!file) throw new Error(`${name} comes without a license file`);
    return `${name}\n${'='.repeat(name.length)}\n\n${readFileSync(join(root, file), 'utf8').trim()}\n`;
  }).join('\n\n');
}

export default defineConfig({
  imports: false,
  // Not a dot folder: Chrome's folder picker hides those.
  outDir: 'dist',
  webExt: { disabled: true },
  hooks: {
    'build:publicAssets': (_, assets) => { assets.push({ contents: notices(), relativeDest: 'THIRD-PARTY-NOTICES.txt' }); },
  },
  manifest: {
    name: 'Pocket Kanban',
    description: 'A kanban board that lives in Chrome. Everything stays on your computer.',
    homepage_url: 'https://github.com/synpub/pocket-kanban',
    // For moveBefore, which moves an element without closing what is open in it.
    minimum_chrome_version: '133',
    action: { default_title: 'Add a card to Pocket Kanban' },
    commands: {
      _execute_action: { suggested_key: { default: 'Ctrl+Shift+K', mac: 'Command+Shift+K' } },
    },
    permissions: ['storage', 'unlimitedStorage', 'activeTab'],
    content_security_policy: {
      // No connect-src: with default-src 'none', Chrome blocks every network request.
      extension_pages: "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; base-uri 'none'; form-action 'none'",
    },
  },
});
