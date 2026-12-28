import type { Language } from '../i18n/language';
import type { Me, Rights, SharedBoardInfo } from './answers';
import type { ServerIdentity } from './identity';

/** A local board that is being copied there, or was left halfway (F2-245). */
export interface CopyInProgress {
  /** Of the board that it will be. */
  readonly id: string;
  /** The last change of the local board when it was begun: if there are others, it begins again. */
  readonly seq: number;
  readonly access: readonly { readonly user: string; readonly rights: Rights }[];
}

/** A server that the extension is connected to, and what is known of it without asking again (F2-242, F2-259). */
export interface ConnectedServer extends ServerIdentity {
  /** Its address. It can change (F2-204). */
  readonly origin: string;
  /** The name of the Org. */
  readonly org: string;
  readonly user: Me;
  /** Null when it has ended: what was done here waits for the same person (F2-263). */
  readonly session: string | null;
  /** Those of the person, the last time that it was asked. */
  readonly boards: readonly SharedBoardInfo[];
  /** The last one opened. */
  readonly last: { readonly board: string; readonly at: number } | null;
  /** By local board. */
  readonly copies?: Readonly<Record<string, CopyInProgress>>;
  /** How many notices were not read yet, the last time that it was asked. */
  readonly unread?: number;
  /** Whether to show system notifications (F2-284). */
  readonly alerts?: boolean;
  /** The moment of the last notice that the extension knows: those before have already been shown. */
  readonly noticed?: number;
  /** The card of the system notification that is being shown, if it is about only one. */
  readonly shown?: { readonly board: string; readonly card: string } | null;
  /** In which to say it: the service worker cannot read the settings. */
  readonly language?: Language;
}
