import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it as test } from 'vitest';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { es } from '../src/i18n/es';
import { fr } from '../src/i18n/fr';
import { it } from '../src/i18n/it';
import { LIMITS } from '../src/model/limits';

const file = (path: string): URL => new URL(`../${path}`, import.meta.url);
const read = (path: string): string => readFileSync(file(path), 'utf8');
/** Width and height are always in the same place of a PNG. */
const sizeOf = (path: string): readonly number[] => {
  const png = readFileSync(file(path));
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
};
const PICTURES = ['1-board', '2-card', '3-whiteboard', '4-forecast', '5-popup'];
const paragraphs = (text: string): number => text.split('\n').length;

describe('what the Chrome Web Store asks', () => {
  test.each(Object.entries({ en, it, de, fr, es }))('is ready in %s', (language, words) => {
    expect(words.chrome.description.length).toBeLessThanOrEqual(132);
    const description = read(`store/descriptions/${language}.txt`);
    expect(paragraphs(description)).toBe(paragraphs(read('store/descriptions/en.txt')));
    expect(description).toContain(String(LIMITS.fileSize / 1024 / 1024));
    // Other products must not be named, nor what is not there yet.
    expect(description).not.toMatch(/trello|telegram|asana|notion|jira/i);
    if (language === 'fr') expect(description).not.toMatch(/\S [:;!?»]|« /);
    for (const picture of PICTURES) expect(sizeOf(`store/${language}/${picture}.png`)).toEqual([1280, 800]);
  });

  test('has the icons and the small tile', () => {
    for (const size of [16, 32, 48, 128]) expect(sizeOf(`public/icon/${size}.png`)).toEqual([size, size]);
    expect(sizeOf('store/promo-440x280.png')).toEqual([440, 280]);
  });

  test('names the package of this version, and files that exist', () => {
    const { version } = JSON.parse(read('package.json')) as { version: string };
    const listing = read('store/LISTING.md');
    expect(listing).toContain(`pocket-kanban-${version}-chrome.zip`);
    for (const [, path] of listing.matchAll(/\]\((descriptions\/[^)]+)\)/g)) expect(existsSync(file(`store/${path}`)), path).toBe(true);
  });

  test('explains every permission, and no other', () => {
    const { permissions } = /permissions: (?<permissions>\[[^\]]+\])/.exec(read('wxt.config.ts'))!.groups!;
    const asked = JSON.parse(permissions!.replaceAll("'", '"')) as string[];
    const explained = [...read('store/LISTING.md').matchAll(/^\| `(\w+)` \|/gm)].map(([, name]) => name);
    expect(explained.toSorted()).toEqual(asked.toSorted());
    for (const name of asked) expect(read('README.md')).toContain(`\`${name}\``);
  });
});
