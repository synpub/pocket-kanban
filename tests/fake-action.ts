import { fakeBrowser } from 'wxt/testing/fake-browser';

/** The icon of the extension, and the changes to the permissions: they are not in the fake browser. Gives back what is written on the icon. */
export function fakeAction(): () => string {
  let text = '';
  Object.assign(fakeBrowser, { action: {
    setBadgeText: async (badge: { text: string }) => { text = badge.text; },
    setBadgeBackgroundColor: async () => {}, setBadgeTextColor: async () => {},
  } });
  Object.assign(fakeBrowser.permissions, { onAdded: { addListener: () => {} } });
  return () => text;
}
