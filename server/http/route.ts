import type * as v from 'valibot';
import type { IDS } from '../core/input';
import type { Services } from '../core/ports';
import type { OpenSession } from '../core/sessions';
import type { Client } from '../core/throttle';
import type { User } from '../core/users';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type ParamName = keyof typeof IDS;
type ParamsIn<Path extends string> = Path extends `${string}:${infer Name}/${infer Rest}` ? Name | ParamsIn<`/${Rest}`> : Path extends `${string}:${infer Name}` ? Name : never;

/**
 * Who can make a request. The operator is the CLI, with its key. A visitor is anyone, but only from the pages of the
 * server: an extension never asks for a password.
 */
export type Who = 'anyone' | 'visitor' | 'operator' | 'user' | 'admin';

export interface Call<Params extends string = string, Body = unknown> {
  readonly services: Services;
  /** The address of the server, as the client knows it. */
  readonly origin: string;
  readonly client: Client;
  readonly browser: string;
  readonly query: Readonly<Record<string, string>>;
  /** How long the content is, according to who sends it. */
  readonly length: number | null;
  readonly params: Readonly<Record<Params, string>>;
  readonly body: Body;
  /** The session of who makes the request, if it is good now: it may have ended since the beginning. */
  readonly open: () => OpenSession | null;
  /** Of the extension that makes the request, if it is one. */
  readonly extension: string | null;
}

export interface SignedCall<Params extends string = string, Body = unknown> extends Call<Params, Body> {
  readonly user: User;
  /** The ID of the session. */
  readonly session: string;
}

type CallFor<W extends Who, Params extends string, Body> = W extends 'user' | 'admin' ? SignedCall<Params, Body> : Call<Params, Body>;

/** An answer that also changes the cookies. */
export class WithCookies {
  constructor(readonly data: unknown, readonly cookies: readonly string[]) {}
}

export interface Route {
  readonly method: Method;
  readonly path: string;
  readonly who: Who;
  readonly body: v.GenericSchema | null;
  readonly run: (call: SignedCall) => unknown;
}

/**
 * Everything up to the first wait happens in the same instant as the check of the rights. Whoever waits, for example
 * for a password to be hashed, must check again what may have changed.
 */
export function route<const Path extends string, W extends Who, S extends v.GenericSchema | null>(
  request: `${Method} ${Path}`, who: W, body: S,
  run: (call: CallFor<W, ParamsIn<Path> & ParamName, S extends v.GenericSchema ? v.InferOutput<S> : undefined>) => unknown,
): Route {
  const [method, path] = request.split(' ') as [Method, string];
  return { method, path, who, body, run: run as Route['run'] };
}
