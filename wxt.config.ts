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

export default defineConfig({
  imports: false,
  // Not a dot folder: Chrome's folder picker hides those.
  outDir: 'dist',
  webExt: { disabled: true },
  hooks: {
    'build:publicAssets': (_, assets) => { assets.push({ contents: notices(), relativeDest: 'THIRD-PARTY-NOTICES.txt' }, ...locales); },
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
    permissions: ['storage', 'unlimitedStorage', 'activeTab'],
    content_security_policy: {
      // No connect-src: with default-src 'none', Chrome blocks every network request.
      extension_pages: "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; base-uri 'none'; form-action 'none'",
    },
  },
});
