import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(path, 'utf8');

/** All the modules of ours that a page loads, apart from those of which it only uses the types. */
function reachedFrom(entry: string, found = new Set<string>()): ReadonlySet<string> {
  if (found.has(entry)) return found;
  found.add(entry);
  for (const [, clause, path] of read(entry).matchAll(/^(?:import|export)\s+((?:type\s)?[^'";]*?from\s+)?'(\.[^']+)';/gm)) {
    if (clause?.startsWith('type ')) continue;
    const target = normalize(join(dirname(entry), path!));
    const file = [`${target}.ts`, target, `${target}/index.ts`].find((name) => name.endsWith('.ts') && existsSync(name));
    if (file) reachedFrom(file, found);
  }
  return found;
}

/** Whatever could send something out, or put the hands on a page that can (F2-293). WebRTC does not follow the policy of the page. */
const WAYS_OUT = /\bfetch\(|WebSocket|WebTransport|EventSource|XMLHttpRequest|sendBeacon|RTCPeerConnection|\bopen\(\s*['"`]|window\.open|globalThis\.open|iframe|<frame|getViews|getBackgroundPage|(?<!#)\bopener\b|new Worker|SharedWorker|serviceWorker|(?<!#)\bimport\(/;
/** The modules that talk with a server. */
const TALKING = /^src\/(org\/(api|connect|credentials)|sync\/(http-remote|courier|link|errands|shared-session|shared-boards)|ui\/org\/)/;

describe('the pages of the local boards', () => {
  const PAGES = ['board', 'popup'];

  it.each(PAGES)('%s has a policy of its own, that forbids every connection', (page) => {
    const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(read(`entrypoints/${page}/index.html`))![1]!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    // Before anything that could run.
    expect(read(`entrypoints/${page}/index.html`).indexOf('Content-Security-Policy')).toBeLessThan(read(`entrypoints/${page}/index.html`).indexOf('<script'));
  });

  it.each(PAGES)('%s has no code to talk with a server, nor to use a page that has it', (page) => {
    const modules = [...reachedFrom(`entrypoints/${page}/main.ts`)];
    expect(modules.length).toBeGreaterThan(20);
    expect(modules.filter((name) => TALKING.test(name))).toEqual([]);
    const code = (name: string): string => read(name).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    expect(modules.filter((name) => WAYS_OUT.test(code(name)))).toEqual([]);
  });

  it('the check finds what it looks for', () => {
    const shared = [...reachedFrom('entrypoints/shared/main.ts')];
    expect(shared.filter((name) => TALKING.test(name)).length).toBeGreaterThan(10);
    expect(shared.filter((name) => WAYS_OUT.test(read(name))).length).toBeGreaterThan(1);
  });

  it('no page of the extension can be put inside another one', () => { expect(read('wxt.config.ts')).toContain("frame-ancestors 'none'"); });
});
