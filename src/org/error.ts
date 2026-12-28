import type { RefusedCode } from './codes';

/**
 * `offline`: no answer at all. `daily-limit`: the free plan of Cloudflare has a limit for each day. `failed`: the
 * server has a problem, or it is not one of ours.
 */
export type OrgProblem = RefusedCode | 'offline' | 'daily-limit' | 'failed';

export class OrgError extends Error {
  constructor(readonly code: OrgProblem, readonly field?: string, readonly retryAfter?: number) {
    super(code);
    this.name = 'OrgError';
  }
}

/**
 * Why the extension does not connect to a server. `impostor`: it cannot prove to be the one it says (F2-204).
 * `newer` and `older`: the two have no version of the protocol in common (F2-268).
 */
export type ConnectProblem = 'wrong-code' | 'used-code' | 'no-access' | 'impostor' | 'other-person' | 'newer' | 'older';

export class ConnectError extends Error {
  /** `org` and `name` say who is already connected. */
  constructor(readonly code: ConnectProblem, readonly org = '', readonly person = '') {
    super(code);
    this.name = 'ConnectError';
  }
}
