import * as v from 'valibot';
import { localAddress } from '../local-address';
import { Problem } from '../problem';
import { plain } from '../terminal';

const Answer = v.object({
  success: v.boolean(), result: v.unknown(),
  errors: v.optional(v.array(v.object({ code: v.optional(v.number()), message: v.string() })), []),
  result_info: v.nullish(v.object({ total_pages: v.optional(v.number()) })),
});

export class CloudflareProblem extends Problem {
  constructor(readonly status: number, readonly codes: readonly number[], message: string) { super(message); }
}

const BASE = 'https://api.cloudflare.com/client/v4';
const MINUTE = 60_000;

/** The few things that Wrangler does not do, or only by asking questions. */
export class CloudflareApi {
  constructor(private readonly token: () => Promise<string>, private readonly base = localAddress('CLOUDFLARE_API_BASE_URL') ?? BASE) {}

  async #ask(method: string, path: string, body?: object): Promise<v.InferOutput<typeof Answer>> {
    let response: Response;
    try {
      response = await fetch(`${this.base}${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(MINUTE),
        headers: { authorization: `Bearer ${await this.token()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (error) {
      if (error instanceof Problem) throw error;
      throw new Problem('Cloudflare does not answer.', 'Check your connection, and try again.');
    }
    const parsed = v.safeParse(Answer, await response.json().catch(() => null));
    if (parsed.success && parsed.output.success) return parsed.output;
    const errors = parsed.success ? parsed.output.errors : [];
    throw new CloudflareProblem(response.status, errors.flatMap(({ code }) => code ?? []), `Cloudflare has refused (${response.status})${errors.length ? `: ${errors.map(({ message }) => plain(message)).join('; ')}` : ''}.`);
  }

  async get<S extends v.GenericSchema>(schema: S, path: string): Promise<v.InferOutput<S>> { return v.parse(schema, (await this.#ask('GET', path)).result); }
  async send(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: object): Promise<void> { await this.#ask(method, path, body); }

  /** Null if there is no such thing. */
  async find<S extends v.GenericSchema>(schema: S, path: string): Promise<v.InferOutput<S> | null> {
    try {
      return await this.get(schema, path);
    } catch (error) {
      if (error instanceof CloudflareProblem && error.status === 404) return null;
      throw error;
    }
  }

  async all<S extends v.GenericSchema>(schema: S, path: string): Promise<readonly v.InferOutput<S>[]> {
    const items: v.InferOutput<S>[] = [];
    for (let page = 1; ; page += 1) {
      const { result, result_info: info } = await this.#ask('GET', `${path}?per_page=50&page=${page}`);
      items.push(...v.parse(v.array(schema), result));
      if (page >= (info?.total_pages ?? 1)) return items;
    }
  }
}
