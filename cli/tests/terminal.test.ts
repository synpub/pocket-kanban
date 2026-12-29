import { mkdtemp, open, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readTar, TarWriter } from '../backup/tar';
import { Home } from '../home';
import { localAddress } from '../local-address';
import { plain, RealTerminal } from '../terminal';
import { countText, sizeText } from '../text';
import { ACCOUNT } from './fakes';

describe('the terminal', () => {
  const make = (isTTY = true) => {
    const [input, output] = [Object.assign(new PassThrough(), { isTTY, setRawMode: () => {} }), Object.assign(new PassThrough(), { isTTY, columns: 200 })];
    let shown = '';
    output.on('data', (text: Buffer) => { shown += text.toString(); });
    const terminal = new RealTerminal(input as never, output as never);
    const type = (...lines: string[]): void => { lines.forEach((line, n) => { setTimeout(() => input.write(line), 20 * (n + 1)); }); };
    return { terminal, type, shown: () => shown };
  };

  it('asks until the answer is good', async () => {
    const { terminal, type, shown } = make();
    type('\r', 'b\r', 'a\r');
    expect(await terminal.ask('Letter', { check: (text) => (text === 'a' ? null : 'Not this one') })).toBe('a');
    expect(shown()).toContain('Not this one');
    type('\r');
    expect(await terminal.ask('Letter', { initial: 'z' })).toBe('z');
  });

  it('asks to confirm and to choose', async () => {
    const { terminal, type } = make();
    type('what\r', 'YES\r');
    expect(await terminal.confirm('Sure?')).toBe(true);
    type('\r');
    expect(await terminal.confirm('Sure?', true)).toBe(true);
    type('n\r');
    expect(await terminal.confirm('Sure?', true)).toBe(false);
    type('9\r', '2\r');
    expect(await terminal.choose('Which?', [{ label: 'One', value: 1 }, { label: 'Two', value: 2 }])).toBe(2);
  });

  it('never shows a secret', async () => {
    const { terminal, type, shown } = make();
    type('\r', 'the-secret\r');
    expect(await terminal.askSecret('Key')).toBe('the-secret');
    expect(shown()).toContain('Key');
    expect(shown()).not.toMatch(/the-|secret/);
  });

  it('stops when whoever is there stops, or when nobody is there', async () => {
    const { terminal, type } = make();
    type('\u0003');
    await expect(terminal.ask('Letter')).rejects.toThrow('Stopped');
    await expect(make(false).terminal.confirm('Sure?')).rejects.toThrow('needs a terminal');
  });

  it('shows how far it is', async () => {
    for (const isTTY of [true, false]) {
      const { terminal, shown } = make(isTTY);
      const progress = terminal.progress('Saving');
      progress.to(1, 4);
      progress.to(4, 4);
      progress.end();
      terminal.step('Next');
      terminal.warn('Careful');
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      expect(shown()).toContain('Saving 100%');
      expect(shown().includes('25%')).toBe(isTTY);
      expect(shown()).toContain('! Careful');
    }
    make(false).terminal.open('https://example.com');
  });

  it('lets nothing from elsewhere control it', () => {
    expect(plain('a\u001b[2Jb\u202e')).toBe('a [2Jb ');
  });
});

describe('what is on this computer', () => {
  let folder: string;
  beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'pocket-kanban-home-')); });
  afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

  it('is said to be damaged, if it is', async () => {
    const home = new Home(folder);
    await writeFile(join(await home.folder('servers'), 'one.json'), '{"name":"one"}');
    await expect(home.servers()).rejects.toThrow('damaged');
    await expect(home.save({ name: '../x', account: ACCOUNT } as never)).rejects.toThrow();
  });

  it('never keeps a secret if the person stops the program', async () => {
    const home = new Home(folder);
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const before = process.listenerCount('SIGINT');
    try {
      await home.withFile('settings.json', '{}', () => home.withFile('secrets.json', 'a secret', async () => {
        expect(await readdir(join(folder, 'tmp'))).toHaveLength(2);
        process.emit('SIGINT');
        expect(await readdir(join(folder, 'tmp'))).toEqual([]);
      }));
      expect(exit).toHaveBeenCalledExactlyOnceWith(130);
      expect(process.listenerCount('SIGINT')).toBe(before);
    } finally {
      exit.mockRestore();
    }
  });

  it('is asked to somebody else only for the tests, on this computer', () => {
    for (const [value, address] of [['http://127.0.0.1:81/x', 'http://127.0.0.1:81/x'], ['https://example.com', null], ['http://127.0.0.1.example.com', null], ['no', null], ['', null]] as const) {
      vi.stubEnv('POCKET_KANBAN_ADDRESS', value);
      expect(localAddress('POCKET_KANBAN_ADDRESS')).toBe(address);
    }
    vi.unstubAllEnvs();
  });

  it('is read from an archive only if it is whole', async () => {
    const file = await open(join(folder, 'a.tar'), 'w+');
    const tar = new TarWriter(file, 0);
    await tar.add('one', Buffer.from('1'.repeat(513)));
    await tar.add('nothing', Buffer.alloc(0));
    await expect(tar.add('x'.repeat(101), Buffer.alloc(0))).rejects.toThrow('does not fit');
    await tar.end();
    const entries = [];
    for await (const { name, size } of readTar(file)) entries.push([name, size]);
    expect(entries).toEqual([['one', 513], ['nothing', 0]]);
    await file.write('2', 0);
    await expect(readTar(file).next()).rejects.toThrow('not an archive');
    await file.close();
  });
});

it('writes sizes as the storages do', () => {
  expect([0, 999, 1_000, 1_550_000, 10e9, 3 * 1024 ** 3, 2e12].map(sizeText)).toEqual(['0 bytes', '999 bytes', '1 KB', '1.6 MB', '10 GB', '3.2 GB', '2000 GB']);
  expect([countText(1, 'board'), countText(1_200, 'person', 'people')]).toEqual(['1 board', '1,200 people']);
});
