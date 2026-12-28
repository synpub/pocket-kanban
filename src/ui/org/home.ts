import type { Me, SharedBoardInfo, Unread } from '../../org/answers';
import type { OrgApi } from '../../org/api';
import type { MenuItem } from '../menu';
import type { PageTools } from '../host';
import type { SettingsOptions } from '../settings-view';
import type { StatusHelp } from './status-button';

/** How the person goes away, in the words of where they are. */
export interface Farewell {
  /** In the menu of the person. */
  readonly label: string;
  readonly question: string;
  /** `left`: what would be lost. */
  readonly text: (left: number) => string;
  readonly confirm: string;
  /** Asks also when there is nothing to lose. */
  readonly always: boolean;
}

export type AlertState = 'on' | 'off' | 'denied' | 'impossible';

/** The notifications of the system, on this computer (F2-284). */
export interface Alerts {
  /** When they arrive. */
  readonly text: string;
  state(): Promise<AlertState>;
  /** To be called directly in a click. */
  turnOn(api: OrgApi): Promise<AlertState>;
  turnOff(api: OrgApi): Promise<AlertState>;
}

/** Where the shared boards are used: in the web app of their server, or in the extension. */
export interface Home {
  /** As in `Place`. */
  readonly server: string;
  readonly origin: string;
  /** Only in the extension. */
  readonly session?: string;
  readonly settings: SettingsOptions;
  readonly farewell: Farewell;
  /** What is known at the beginning was not asked just now. */
  readonly stale: boolean;
  /** Whether to tell about the extension. */
  readonly recommends: boolean;
  readonly alerts: Alerts;
  /** What the server has just said about the notices. `seen`: the person is looking at this page. */
  heard(unread: Unread, seen: boolean): Promise<void>;
  /** The last board that was open. */
  last(): string | null;
  opened(board: string): void;
  /** What the server has just said. */
  learned(me: Me, boards: readonly SharedBoardInfo[]): Promise<void>;
  /** Once the page is there. */
  started(api: OrgApi, page: PageTools): Promise<void>;
  /** What of this person never reached the server, and would be lost (F2-263). */
  left(): Promise<number>;
  signOut(api: OrgApi): Promise<void>;
  /** Nothing of theirs stays in this browser (F2-238, F2-243). */
  forget(): Promise<void>;
  /** Where to go after that. */
  goodbye(): void;
  /** The session is over: back to where another one can start. */
  comeBack(): Promise<void>;
  /** The menu of the boards, given those of this server. */
  menu(own: readonly MenuItem[], page: PageTools): Promise<readonly MenuItem[]>;
  elsewhere(): Promise<ReadonlySet<string>>;
  /** What to do if the server no longer understands this page (F2-268). */
  outdated(api: OrgApi): Promise<StatusHelp>;
}
