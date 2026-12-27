import { REFUSALS, type RefusedCode } from '../../src/org/codes';

export type { RefusedCode };

export interface RefusedDetail {
  /** Which field is not valid. */
  readonly field?: string;
  /** In seconds. */
  readonly retryAfter?: number;
}

/** A request that the server understands and refuses. The code is for the client, which shows it in the language of the user. */
export class Refused extends Error {
  readonly status: number;

  constructor(readonly code: RefusedCode, readonly detail: RefusedDetail = {}) {
    super(code);
    this.name = 'Refused';
    this.status = REFUSALS[code];
  }
}
