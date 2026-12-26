const STATUS = {
  invalid: 400,
  'weak-password': 400,
  'password-too-long': 400,
  'common-password': 400,
  'password-has-nickname': 400,
  'signed-out': 401,
  'wrong-sign-in': 401,
  'wrong-password': 403,
  'not-allowed': 403,
  'wrong-origin': 403,
  'not-secure': 403,
  'not-found': 404,
  'no-such-link': 404,
  'wrong-method': 405,
  'nickname-taken': 409,
  'last-admin': 409,
  'admin-has-all': 409,
  'name-does-not-match': 409,
  limit: 409,
  'files-full': 409,
  'too-large': 413,
  'wrong-content': 422,
  'not-json': 415,
  'too-many-attempts': 429,
  unavailable: 503,
} as const;

export type RefusedCode = keyof typeof STATUS;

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
    this.status = STATUS[code];
  }
}
