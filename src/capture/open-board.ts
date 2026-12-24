import { browser } from 'wxt/browser';
import { listBoards } from '../storage/boards';

/** Goes to the tab where the last board used is open, or opens it in a new one. */
export async function openLastBoard(): Promise<void> {
  const [last] = await listBoards();
  const address = browser.runtime.getURL('/board.html');
  const hash = last ? `#${last.id}` : '';
  const pages = await browser.runtime.getContexts({ contextTypes: ['TAB'] });
  const open = pages.find(({ documentUrl }) => documentUrl === address + hash);
  if (!open) {
    await browser.tabs.create({ url: address + hash });
    return;
  }
  await browser.tabs.update(open.tabId, { active: true });
  await browser.windows.update(open.windowId, { focused: true });
}
