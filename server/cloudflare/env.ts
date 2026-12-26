import type { Board } from './board';
import type { Files } from './files';
import type { Hash } from './hash';
import type { Org } from './org';

export interface Env {
  readonly ORG: DurableObjectNamespace<Org>;
  readonly BOARD: DurableObjectNamespace<Board>;
  readonly FILES: DurableObjectNamespace<Files>;
  readonly HASH: DurableObjectNamespace<Hash>;
  /** A secret, made by the CLI when it installs the server (F2-217). */
  readonly OPERATOR_KEY?: string;
}

/** There is only one. */
export const orgOf = ({ ORG }: Env): DurableObjectStub<Org> => ORG.get(ORG.idFromName('org'));
