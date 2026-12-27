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
