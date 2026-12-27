import { describe, expect, it, vi } from 'vitest';
import { RecentFiles } from '../src/sync/recent-files';

const blob = (size: number): Blob => new Blob(['x'.repeat(size)]);
const giving = (size: number) => vi.fn(async (): Promise<Blob | null> => blob(size));

describe('the files seen a moment ago', () => {
  it('are downloaded once, also if asked for twice at the same time', async () => {
    const files = new RecentFiles();
    const download = giving(1);
    const [one, two] = await Promise.all([files.get('a', download), files.get('a', download)]);
    expect(one).toBe(two);
    expect(await files.get('a', download)).toBe(one);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('leave their place, from the one used least recently', async () => {
    const files = new RecentFiles(10);
    await files.get('a', giving(4));
    await files.get('b', giving(4));
    await files.get('a', giving(4));
    await files.get('c', giving(4));
    const [a, b] = [giving(4), giving(4)];
    await files.get('a', a);
    await files.get('b', b);
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('are asked for again if they were gone, or if something went wrong', async () => {
    const files = new RecentFiles();
    expect(await files.get('a', async () => null)).toBeNull();
    await expect(files.get('a', () => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
    expect(await files.get('a', giving(3))).toMatchObject({ size: 3 });
  });
});
