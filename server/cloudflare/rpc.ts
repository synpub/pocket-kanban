import { Refused, type RefusedCode } from '../core/refused';

/** From one object to another an error arrives without its class: a refusal is an answer like the others. */
export type Reply<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: RefusedCode; readonly detail: Refused['detail'] };

export async function reply<T>(work: () => T | Promise<T>): Promise<Reply<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, code: error.code, detail: error.detail };
    throw error;
  }
}

export function dataOf<T>(answer: Reply<T>): T {
  if (answer.ok) return answer.data;
  throw new Refused(answer.code, answer.detail);
}

/** The free plan has limits for each day, until midnight UTC: beyond them, Cloudflare refuses to read or to write. */
export const isOverLimit = (error: unknown): boolean => error instanceof Error && /Exceeded allowed .* free tier/i.test(error.message);
