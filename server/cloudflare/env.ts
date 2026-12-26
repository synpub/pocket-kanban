import type { Hash } from './hash';
import type { Org } from './org';

export interface Env {
  readonly ORG: DurableObjectNamespace<Org>;
  readonly HASH: DurableObjectNamespace<Hash>;
  /** A secret, made by the CLI when it installs the server (F2-217). */
  readonly OPERATOR_KEY?: string;
}
