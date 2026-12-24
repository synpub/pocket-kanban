import { defineConfig } from 'wxt';

export default defineConfig({
  imports: false,
  // Not a dot folder: Chrome's folder picker hides those.
  outDir: 'dist',
  webExt: { disabled: true },
  manifest: {
    name: 'Pocket Kanban',
    description: 'A kanban board that lives in Chrome. Everything stays on your computer.',
    homepage_url: 'https://github.com/synpub/pocket-kanban',
    permissions: ['storage', 'unlimitedStorage', 'activeTab'],
    content_security_policy: {
      // No connect-src: with default-src 'none', Chrome blocks every network request.
      extension_pages: "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; base-uri 'none'; form-action 'none'",
    },
  },
});
