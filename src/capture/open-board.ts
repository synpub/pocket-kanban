import { browser } from 'wxt/browser';
import { listBoards } from '../storage/boards';
import { listServers } from '../storage/servers';
import { localAddress, sharedAddress } from '../ui/places';

/** The last board used, local or shared. */
async function lastAddress(): Promise<string> {
  const [[local], servers] = await Promise.all([listBoards(), listServers()]);
  const [shared] = servers.flatMap(({ id, last, session }) => (last && session !== null ? [{ id, ...last }] : [])).toSorted((a, b) => b.at - a.at);
  return shared && shared.at > (local?.openedAt ?? 0) ? sharedAddress(shared.id, shared.board) : localAddress(local?.id);
}

/** Goes to the tab where the last board used is open, or opens it in a new one. */
export async function openLastBoard(): Promise<void> {
  const url = browser.runtime.getURL(await lastAddress() as '/board.html');
  const pages = await browser.runtime.getContexts({ contextTypes: ['TAB'] });
  const open = pages.find(({ documentUrl }) => documentUrl === url);
  if (!open) {
    await browser.tabs.create({ url });
    return;
  }
  await browser.tabs.update(open.tabId, { active: true });
  await browser.windows.update(open.windowId, { focused: true });
}
