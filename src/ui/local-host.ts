import { browser } from 'wxt/browser';
import { BoardSession } from '../board/session';
import { t } from '../i18n';
import { collectBlobs, requestPersistence } from '../storage/blobs';
import { listBoards } from '../storage/boards';
import { listServers } from '../storage/servers';
import { boardsOnServers, connectItem, copyItems, groupBoards, type Go } from './board-groups';
import { BoardsMenu } from './boards-menu';
import { el } from './dom';
import type { BoardHost, PageTools } from './host';
import { textButton } from './parts';
import { CONNECT_ADDRESS, sharedAddress } from './places';

/** The boards of this browser, that nobody else sees. */
export function localHost({ events, attempt, show, open, setAside, typing }: PageTools): BoardHost {
  const board = new BoardSession({
    onChange: events.onChange, onError: events.onError, onDeleted: () => events.onGone(t.said.boardDeleted, t.said.boardDeletedUnsaved),
  });
  // As a plain web page there is no version to tell, and no server to connect to.
  const version = browser?.runtime?.getManifest().version;
  const go: Go = (address) => {
    if (typing()) setAside();
    location.assign(address);
  };
  const menu = new BoardsMenu({
    attempt, show, open, refresh: () => board.refresh(), arrange: (own) => groupBoards('', own, go), others: version ? [connectItem(go)] : [],
    copies: (id) => copyItems(id, go),
  });
  return {
    board, menu, shared: false, tools: [], lastTools: [],
    list: listBoards,
    elsewhere: async () => new Set(await boardsOnServers()),
    welcome: () => {
      const others = el('div', { class: 'row' });
      void attempt(async () => {
        others.replaceChildren(...(await listServers()).map(({ id, org }) => textButton(t.org.servers.boardsOf(org), () => go(sharedAddress(id)))));
      });
      return [
        el('h1', { text: t.page.welcome }),
        el('p', { text: t.page.welcomeText }),
        textButton(t.page.createBoard, () => void menu.create(), 'primary'), textButton(t.page.importBoard, menu.chooseFile),
        ...(version ? [textButton(t.org.servers.connect, () => go(CONNECT_ADDRESS))] : []), others,
      ];
    },
    settings: { asBrowser: t.settings.languageOfChrome, boards: { export: menu.exportBoard, import: menu.chooseFile } },
    help: { sections: t.help.sections, ...(version ? { version } : {}) },
    started: async () => {
      await requestPersistence();
      await collectBlobs();
    },
  };
}
