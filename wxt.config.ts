import { readFileSync } from 'node:fs';
import { defineConfig } from 'wxt';
import { notices } from './scripts/notices';
import { de } from './src/i18n/de';
import { en } from './src/i18n/en';
import { es } from './src/i18n/es';
import { fr } from './src/i18n/fr';
import { it } from './src/i18n/it';

/** What Chrome itself shows about the extension, from the same words as the interface. */
const locales = Object.entries({ en, it, de, fr, es }).map(([language, { chrome }]) => ({
  contents: JSON.stringify(Object.fromEntries(Object.entries(chrome).map(([name, message]) => [name, { message }]))),
  relativeDest: `_locales/${language}/messages.json`,
}));

/** For who tries a server on their own computer. */
const LOCAL = ['localhost', '127.0.0.1'];

export default defineConfig({
  imports: false,
  // Not a dot folder: Chrome's folder picker hides those.
  outDir: 'dist',
  webExt: { disabled: true },
  hooks: {
    'build:publicAssets': (_, assets) => { assets.push({ contents: notices(), relativeDest: 'THIRD-PARTY-NOTICES.txt' }, { contents: readFileSync(new URL('LICENSE', import.meta.url), 'utf8'), relativeDest: 'LICENSE.txt' }, ...locales); },
  },
  manifest: {
    name: 'Pocket Kanban',
    description: '__MSG_description__',
    default_locale: 'en',
    homepage_url: 'https://github.com/synpub/pocket-kanban',
    // For moveBefore, which moves an element without closing what is open in it.
    minimum_chrome_version: '133',
    commands: {
      _execute_action: { suggested_key: { default: 'Ctrl+Shift+K', mac: 'Command+Shift+K' } },
    },
    permissions: ['storage', 'unlimitedStorage', 'activeTab', 'alarms'],
    // Only when the user turns on the system notifications (F2-294).
    optional_permissions: ['notifications'],
    // Nothing until the user connects a server: then Chrome asks for its address only (F2-241). Without https, only this computer.
    optional_host_permissions: ['https://*/*', ...LOCAL.map((host) => `http://${host}/*`)],
    content_security_policy: {
      // Only for the shared boards. The pages of the local ones have a stricter policy of their own, that forbids every connection.
      extension_pages: `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src https: wss: ${LOCAL.flatMap((host) => [`http://${host}:*`, `ws://${host}:*`]).join(' ')}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  },
});
