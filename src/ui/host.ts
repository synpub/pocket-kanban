import type { OpenBoard } from '../board/open-board';
import type { BoardState } from '../model/types';
import type { BoardDialogContent } from './board-dialog';
import type { HelpOptions } from './help-view';
import type { ToastAction } from './messages';
import type { SettingsOptions } from './settings-view';

/** What the page needs to know about the open board. */
export interface BoardEvents {
  readonly onChange: (state: BoardState) => void;
  readonly onError: (error: unknown) => void;
  /**
   * It is no longer there. `text` says so; `unsaved` too, before what was being typed on it.
   */
  readonly onGone: (text: string, unsaved: string) => void;
  /** What was done is in the history only now. */
  readonly onLogged: () => void;
}

/** What the page can do for its host. */
export interface PageTools {
  readonly events: BoardEvents;
  /** Tells the user if it fails. */
  readonly attempt: (work: () => Promise<void>) => Promise<void>;
  readonly show: (text: string, action?: ToastAction) => void;
  /** Words of the user that have no place any more: they stay until the user closes them, and then `onClose` is called. */
  readonly keep: (why: string, words: readonly string[], onClose: () => void, buttons?: readonly HTMLElement[]) => void;
  readonly open: (id: string) => Promise<void>;
  readonly openLatest: () => Promise<void>;
  /** Over the board. */
  readonly openOver: (title: string, content: BoardDialogContent) => void;
  /** Before the page is loaded again: what is being typed will be found there. */
  readonly setAside: () => void;
  /** How many texts are being typed that are not even among the drafts: those of the new cards and columns. */
  readonly typing: () => number;
}

/** Where the boards are, and what can be done with all of them: in this browser, or on a server. */
export interface BoardHost {
  readonly board: OpenBoard;
  /** Other people work on the same boards. */
  readonly shared: boolean;
  /** The name of the board, with its menu. */
  readonly menu: {
    readonly element: HTMLElement;
    /** Null if there are none, or if the one `opening` has not arrived yet. */
    update(state: BoardState | null, opening?: string): void;
  };
  /** At the top, before and after the settings and the help. */
  readonly tools: readonly HTMLElement[];
  readonly lastTools: readonly HTMLElement[];
  /** The first is the one to open, if no other is asked for. */
  list(): Promise<readonly { readonly id: string }[]>;
  /** The boards that this page does not open, but others of this browser do: what is being typed on them is not lost. */
  elsewhere?(): Promise<ReadonlySet<string>>;
  /** What to show without any board. */
  welcome(): readonly Node[];
  readonly settings: SettingsOptions;
  readonly help: HelpOptions;
  /** Once the first board is there, or the welcome. */
  started(): Promise<void>;
}

export type MakeHost = (page: PageTools) => BoardHost;
