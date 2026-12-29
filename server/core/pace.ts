import { Refused } from './refused';

/**
 * What a person may ask for in one go, and how much of it comes back each second. A person who works never notices. It
 * is there because the free plan gives so many rows for each day to the whole server, and a program could use them all.
 */
export const PACE = { burst: 20_000, perSecond: 100 } as const;
/** How much each thing costs. An op costs 1, besides its batch: however small, each batch writes several rows. */
export const COSTS = { batch: 20, hello: 400, history: 100, nickname: 100, profile: 1_000, notices: 200, wishes: 1_000, line: 200, push: 1_000, password: 400 } as const;
const REMEMBERED = 1_000;

/** Kept in memory: it only counts while somebody is in a hurry. */
export class Pace {
  readonly #now: () => number;
  readonly #used = new Map<string, { readonly left: number; readonly at: number }>();

  constructor(now: () => number) { this.#now = now; }

  #leftFor(key: string, now: number): number {
    const used = this.#used.get(key);
    return used ? Math.min(PACE.burst, used.left + (Math.max(0, now - used.at) / 1_000) * PACE.perSecond) : PACE.burst;
  }

  /** False if it is too much for now. */
  allows(key: string, cost: number): boolean {
    const now = this.#now();
    const left = this.#leftFor(key, now) - cost;
    if (left < 0) return false;
    this.#used.set(key, { left, at: now });
    if (this.#used.size > REMEMBERED) for (const each of this.#used.keys()) if (this.#leftFor(each, now) === PACE.burst) this.#used.delete(each);
    return true;
  }

  take(key: string, cost: number): void {
    if (!this.allows(key, cost)) throw new Refused('too-many-attempts', { retryAfter: Math.ceil(cost / PACE.perSecond) });
  }
}
