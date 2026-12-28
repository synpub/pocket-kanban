import { describe, expect, it } from 'vitest';
import { readAtMost, readJson } from '../src/org/read';

/** A server that never stops. */
function endless(): { readonly response: Response; readonly sent: () => number; readonly stopped: () => boolean } {
  let [sent, stopped] = [0, false];
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => { sent += 1_000; controller.enqueue(new Uint8Array(1_000)); },
    cancel: () => { stopped = true; },
  });
  return { response: new Response(body), sent: () => sent, stopped: () => stopped };
}

describe('what a server answers', () => {
  it('is read up to its limit, and no further', async () => {
    const { response, sent, stopped } = endless();
    expect(await readAtMost(response, 10_000)).toBeNull();
    expect(stopped()).toBe(true);
    expect(sent()).toBeLessThan(15_000);
    await expect(readJson(endless().response, 10_000)).rejects.toThrow('too long');
  });

  it('is what was sent, if it fits', async () => {
    expect(await readJson(new Response('{"name":"Però 😀"}'), 100)).toEqual({ name: 'Però 😀' });
    expect(await readAtMost(new Response(null), 0)).toEqual(new Uint8Array());
    await expect(readJson(new Response('<html>'), 100)).rejects.toThrow(SyntaxError);
  });
});
