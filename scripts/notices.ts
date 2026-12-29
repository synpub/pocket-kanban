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

/** Part of the server and of the CLI. The rest of what comes with the CLI has its license in its own folder. */
const IN_SERVER = ['valibot', 'aws4fetch', 'argon2-wasm-edge'];

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const notice = (name: string, text: string): string => `${name}\n${'='.repeat(name.length)}\n\n${text.trim()}\n`;

function noticeOf(name: string): string {
  const root = here(`../node_modules/${name}`);
  const file = readdirSync(root).find((f) => /^licen[cs]e/i.test(f));
  if (!file) throw new Error(`${name} comes without a license file`);
  return notice(name, readFileSync(join(root, file), 'utf8'));
}

/** The libraries and the font ask to keep their licenses with them. */
export const notices = (): string => BUNDLED.map(noticeOf).join('\n\n');

/** Wrangler and its parts are published without the text of their license, which is in their repository. */
export const cliNotices = (): string => [
  ...IN_SERVER.map(noticeOf),
  notice('wrangler, miniflare, @cloudflare/kv-asset-handler, @cloudflare/unenv-preset, @cloudflare/workers-utils', readFileSync(here('licenses/workers-sdk.txt'), 'utf8')),
].join('\n\n');

/** Those of the web app are next to it. */
export const containerNotices = (): string => [
  ...IN_SERVER.map(noticeOf),
  notice('workerd', readFileSync(here('licenses/workerd.txt'), 'utf8')),
].join('\n\n');
