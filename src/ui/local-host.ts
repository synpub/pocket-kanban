import { browser } from 'wxt/browser';
import { BoardSession } from '../board/session';
import { t } from '../i18n';
import { collectBlobs, requestPersistence } from '../storage/blobs';
import { listBoards } from '../storage/boards';
import { BoardsMenu } from './boards-menu';
import { el } from './dom';
import type { BoardHost, PageTools } from './host';
import { textButton } from './parts';

/** The boards of this browser, that nobody else sees. */
export function localHost({ events, attempt, show, open }: PageTools): BoardHost {
  const board = new BoardSession({
    onChange: events.onChange, onError: events.onError, onDeleted: () => events.onGone(t.said.boardDeleted, t.said.boardDeletedUnsaved),
  });
  const menu = new BoardsMenu({ attempt, show, open, refresh: () => board.refresh() });
  // As a plain web page there is no version to tell.
  const version = browser?.runtime?.getManifest().version;
  return {
    board, menu, shared: false, tools: [], lastTools: [],
    list: listBoards,
    welcome: () => [
      el('h1', { text: t.page.welcome }),
      el('p', { text: t.page.welcomeText }),
      textButton(t.page.createBoard, () => void menu.create(), 'primary'), textButton(t.page.importBoard, menu.chooseFile),
    ],
    settings: { asBrowser: t.settings.languageOfChrome, boards: { export: menu.exportBoard, import: menu.chooseFile } },
    help: { sections: t.help.sections, ...(version ? { version } : {}) },
    started: async () => {
      await requestPersistence();
      await collectBlobs();
    },
  };
}
