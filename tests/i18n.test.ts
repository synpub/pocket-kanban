import { readdirSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { LoggedOp } from '../src/history/entry';
import type { Names } from '../src/history/names';
import { LANGUAGES, languageOf, localeFor, type Language } from '../src/i18n/language';
import type { Op } from '../src/model/schema';
import { emptyState } from '../src/model/state';
import { fakeStorage } from './helpers';

const store = fakeStorage();

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('localStorage', store);
  store.clear();
  chrome('en-US');
});

const chrome = (tag: string): void => { fakeBrowser.i18n.getUILanguage = () => tag; };
const choose = (language: string): void => store.setItem('pocket-kanban:settings', JSON.stringify({ language }));
const load = () => import('../src/i18n');

describe('the language', () => {
  it.each([['it', 'it'], ['it-CH', 'it'], ['DE_at', 'de'], ['pt-BR', 'en'], ['', 'en'], ['ita', 'en'], ['en-GB', 'en']])('of %j is %s', (tag, language) => expect(languageOf(tag)).toBe(language));
  it.each<[Language, string, string]>([
    ['de', 'de-AT', 'de-AT'], ['en', 'en-GB', 'en-GB'], ['en', 'it-IT', 'en-US'], ['it', 'en-GB', 'it'], ['fr', 'fr', 'fr'], ['en', 'en', 'en-US'], ['en', 'en_US@posix', 'en-US'], ['en', '', 'en-US'],
  ])('of the dates in %s, with Chrome in %j, is %s', (language, tag, locale) => expect(localeFor(language, tag)).toBe(locale));

  it('follows Chrome, until another one is chosen', async () => {
    chrome('de-CH');
    expect(await load()).toMatchObject({ LANGUAGE: 'de', LOCALE: 'de-CH', CHROME_LANGUAGE: 'de' });
    vi.resetModules();
    choose('es');
    const { languageFor, t, ...now } = await load();
    expect(now).toMatchObject({ LANGUAGE: 'es', LOCALE: 'es', CHROME_LANGUAGE: 'de' });
    expect(t.buttons.close).toBe('Cerrar');
    expect(languageFor({ language: 'chrome' })).toBe('de');
  });
  it('is the one of Chrome if the choice cannot be read', async () => {
    chrome('fr');
    choose('klingon');
    expect((await load()).LANGUAGE).toBe('fr');
  });
  it('decides the names in a new board, unless the user has chosen them', async () => {
    choose('it');
    const { newColumns } = await import('../src/settings/new-columns');
    expect(newColumns()).toEqual([{ name: 'Da fare', done: false }, { name: 'In corso', done: false }, { name: 'Fatto', done: true }]);
    expect(newColumns({ columns: [{ name: 'Mine', done: false }] })).toEqual([{ name: 'Mine', done: false }]);
  });
  it.each([
    ['en', '1/2/2027', 'Jan 2, 2027', '02/01', 0, '1.5 KB'], ['it', '', '2 gen 2027', '02/01', 1, '1,5 KB'], ['de', '', '2. Jan. 2027', '02.01.', 1, '1,5 KB'],
    ['fr', '', '2 janv. 2027', '02/01', 1, '1,5 Ko'], ['es', '', '2 ene 2027', '02/01', 1, '1,5 KB'],
  ])('decides dates and sizes in %s', async (language, _, long, short, first, size) => {
    choose(language);
    const { firstWeekday, formatDay, formatDue } = await import('../src/board/dates');
    expect([formatDay('2027-01-02'), formatDue('2027-01-02', '2027-05-05', 'day-first'), firstWeekday()]).toEqual([long, short, first]);
    expect((await import('../src/board/files')).formatSize(1536)).toBe(size);
  });
});

type Tree = { readonly [name: string]: unknown };
const texts = (tree: Tree, path = ''): readonly (readonly [string, string])[] => Object.entries(tree).flatMap(([name, value]) => {
  const here = path ? `${path}.${name}` : name;
  if (typeof value === 'string') return [[here, value] as const];
  return typeof value === 'object' && value !== null ? texts(value as Tree, here) : [];
});

/** Only names, numbers and signs. */
const SAME_SAID = /^(quote|forecast\.group|card\.files|column\.cards|editor\.toolbar|files\.failed|settings\.columnMoved|help\.version|org\.admin\.percent)$/;
/** French punctuation after a space where a line could end. */
const BREAKS = /\S [:;!?»]|« /;
type Say = (...args: readonly unknown[]) => string;
/** Those of the history have their own test. */
const functions = (tree: Tree, path = ''): readonly (readonly [string, Say])[] => Object.entries(tree).flatMap(([name, value]) => {
  if (/^did|^(list|quoteAll|number)$/.test(name)) return [];
  if (typeof value === 'function') return [[path + name, value as Say] as const];
  return typeof value === 'object' && value !== null ? functions(value as Tree, `${path}${name}.`) : [];
});
/** What to call a function with, from the names of what it wants. */
const samples = (say: Say, flag: boolean, n: number): readonly unknown[] => /^\(?([^)=]*(?:=(?!>)[^)=]*)*)\)?\s*=>/.exec(say.toString())![1]!.split(',').map((part) => part.trim().split(/\W/)[0]!).filter(Boolean)
  .map((name) => (/^(n|shown|done|place|limit|x|y)$/.test(name) ? n : name === 'total' ? 7 : /^(archived|inOtherTab|unsaved|overdue)$/.test(name) ? flag : name.toUpperCase()));
/** The names and the numbers in a text. */
const facts = (text: string): readonly string[] => [...new Set(text.match(/\b(?:[A-Z]{3,}|2|7)\b/g)?.filter((word) => word !== 'ZIP'))].sort();

/** Right in more than one language. */
const SAME = /^(dateSeparator|fileSize\.units\.\d|colors\.orange|boards\.name|people\.name|editor\.(code|link|keys\.(Mod|Alt))|page\.messages|shortcuts\.keys\.\d\.0|column\.cards|card\.role|settings\.(cards|normal|dates|format|color|parts\.labels)|labels\.(title|color)|filter\.(labels|state)|popup\.(link|board)|checklists\.(title|initial)|detail\.(description|color)|archive\.cards|whiteboards\.backgrounds\.(business-model|value-proposition)|boards\.menu|org\.(form\.(password|description)|profile\.password|status\.offline|notices\.(board|title)|admin\.roles\.admin))$/;

describe('the translations', () => {
  it.each(LANGUAGES.filter((language) => language !== 'en'))('leave nothing in English: %s', async (language) => {
    const { DICTIONARIES: { en, [language]: words } } = await load();
    const english = new Map(texts(en));
    const translated = texts(words);
    expect(translated.map(([path]) => path)).toEqual([...english.keys()]);
    expect(translated.filter(([path, text]) => !text.trim() || (text === english.get(path) && !SAME.test(path)))).toEqual([]);
  });
  it.each(LANGUAGES)('say in %s everything that the English says', async (language) => {
    const { DICTIONARIES: { en, [language]: words } } = await load();
    const english = new Map(functions(en));
    for (const [path, say] of functions(words)) {
      const original = english.get(path)!;
      for (const [flag, n] of [[true, 2], [false, 2], [true, 1], [false, 0]] as const) {
        const [wanted, said] = [original, say].map((one) => one(...samples(original, flag, n)));
        expect(said, path).not.toMatch(/undefined|\bnull\b|NaN|\$|\s{2}/);
        expect(said!.trim(), path).not.toBe('');
        if (language !== 'en' && !SAME_SAID.test(path)) expect(said, `${path} is in English`).not.toBe(wanted);
        if (language === 'fr') expect(said, path).not.toMatch(BREAKS);
        if (n === 2) expect(facts(said!), `${path}: ${said}`).toEqual(facts(wanted!));
      }
    }
  });
  it('count as each language does', async () => {
    const { DICTIONARIES } = await load();
    const counts = LANGUAGES.map((language) => [0, 1, 2, 12_345].map((n) => DICTIONARIES[language].column.cards(n)));
    expect(counts).toEqual([
      ['0 cards', '1 card', '2 cards', '12,345 cards'], ['0 card', '1 card', '2 card', '12.345 card'], ['0 Karten', '1 Karte', '2 Karten', '12.345 Karten'],
      ['0 carte', '1 carte', '2 cartes', '12\u202F345 cartes'], ['0 tarjetas', '1 tarjeta', '2 tarjetas', '12.345 tarjetas'],
    ]);
  });
  it('agree with one and with many, and end with a single period', async () => {
    const { DICTIONARIES: { it: italian, fr, es, de } } = await load();
    expect([italian, fr, es].map((words) => [words.checklists.done(1, 1), words.checklists.done(1, 3), words.filter.on(1), words.filter.on(2)])).toEqual([
      ['1 di 1 fatta', '1 di 3 fatte', ' attivo', ' attivi'], ['1 sur 1 terminé', '1 sur 3 terminés', ' actif', ' actifs'], ['1 de 1 hecho', '1 de 3 hechos', ' activo', ' activos'],
    ]);
    expect(de.step.undone('Fälligkeit festgelegt: 2. Jan.')).toBe('Rückgängig gemacht: Fälligkeit festgelegt: 2. Jan.');
    expect(de.step.undone('Archiviert')).toBe('Rückgängig gemacht: Archiviert.');
  });
  it('do not let French punctuation go to a new line', () => {
    const source = ['src/i18n/fr.ts', 'src/i18n/org/fr.ts', 'src/i18n/notices/fr.ts'].map((file) => readFileSync(file, 'utf8')).join('\n');
    const strings = [...source.matchAll(/'([^'\n]*)'/g)].map(([, text]) => text!);
    expect(strings.filter((text) => BREAKS.test(text))).toEqual([]);
  });
});

const NAMES: Names = { card: 'CARD', col: 'COL', from: 'FROM', label: 'LABEL', person: 'PERSON', list: 'LIST', item: 'ITEM', file: 'FILE', other: 'OTHER', whiteboard: 'WALL' };
const PLACE = { card: 'c', id: 'x' };
/** With the names that each sentence must have. */
const OPS: readonly (readonly [Op, string, Partial<Op>?])[] = [
  [{ t: 'card.add', id: 'c', col: 'x', title: 'New', pos: 'a0' }, 'CARD COL'],
  [{ t: 'card.move', id: 'c', col: 'x', pos: 'a0' }, 'CARD FROM COL', { col: 'y' }], [{ t: 'card.move', id: 'c', col: 'x', pos: 'a0' }, 'CARD COL', { col: 'x', pos: 'a1' }],
  [{ t: 'card.move', id: 'c', col: 'x', pos: 'a1' }, 'CARD COL', { col: 'x', pos: 'a0' }],
  [{ t: 'card.archive', id: 'c' }, 'CARD'], [{ t: 'card.restore', id: 'c' }, 'CARD'], [{ t: 'card.purge', id: 'c' }, ''],
  [{ t: 'card.label', id: 'c', label: 'l', on: true }, 'LABEL CARD'], [{ t: 'card.label', id: 'c', label: 'l', on: false }, 'LABEL CARD'],
  [{ t: 'card.assign', id: 'c', person: 'p', on: true }, 'CARD PERSON'], [{ t: 'card.assign', id: 'c', person: 'p', on: false }, 'CARD PERSON'],
  [{ t: 'card.order', id: 'c', person: 'p', at: 0 }, 'CARD PERSON'],
  [{ t: 'card.need', id: 'c', other: 'o', on: true }, 'CARD OTHER'], [{ t: 'card.need', id: 'c', other: 'o', on: false }, 'CARD OTHER'],
  [{ t: 'card.place', id: 'c', whiteboard: 'w', at: { x: 1, y: 1 } }, 'CARD WALL', { at: null }], [{ t: 'card.place', id: 'c', whiteboard: 'w', at: { x: 1, y: 1 } }, 'CARD WALL', { at: { x: 2, y: 2 } }],
  [{ t: 'card.place', id: 'c', whiteboard: 'w', at: null }, 'CARD WALL', { at: { x: 2, y: 2 } }],
  [{ t: 'whiteboard.add', id: 'w', name: 'NEW', background: 'blank' }, 'NEW'], [{ t: 'whiteboard.set', id: 'w', name: 'NEW' }, 'NEW WALL'], [{ t: 'whiteboard.remove', id: 'w' }, 'WALL'],
  [{ t: 'card.set', id: 'c', title: 'NEW' }, 'CARD NEW'], [{ t: 'card.set', id: 'c', due: '2027-01-02' }, 'CARD'], [{ t: 'card.set', id: 'c', due: null }, 'CARD'],
  [{ t: 'card.set', id: 'c', color: 'red' }, 'CARD'], [{ t: 'card.set', id: 'c', color: null }, 'CARD'],
  [{ t: 'card.set', id: 'c', desc: 'a' }, 'CARD', { desc: '' }], [{ t: 'card.set', id: 'c', desc: '' }, 'CARD', { desc: 'a' }], [{ t: 'card.set', id: 'c', desc: 'b' }, 'CARD', { desc: 'a' }],
  [{ t: 'list.add', ...PLACE, name: 'NEW', pos: 'a0' }, 'NEW CARD'], [{ t: 'list.set', ...PLACE, name: 'NEW' }, 'LIST NEW CARD'], [{ t: 'list.set', ...PLACE, pos: 'a0' }, 'LIST CARD'], [{ t: 'list.remove', ...PLACE }, 'LIST CARD'],
  [{ t: 'check.add', ...PLACE, list: 'l', text: 'NEW', pos: 'a0' }, 'NEW LIST CARD'], [{ t: 'check.remove', ...PLACE }, 'ITEM LIST CARD'], [{ t: 'check.set', ...PLACE, text: 'NEW' }, 'ITEM NEW CARD'],
  [{ t: 'check.set', ...PLACE, done: true }, 'ITEM CARD'], [{ t: 'check.set', ...PLACE, done: false }, 'ITEM CARD'], [{ t: 'check.set', ...PLACE, pos: 'a0' }, 'ITEM LIST CARD', { pos: 'a1' } as Partial<Op>], [{ t: 'check.set', ...PLACE, list: 'l', pos: 'a0' }, 'ITEM LIST CARD'],
  [{ t: 'comment.add', ...PLACE, text: 'a' }, 'CARD'], [{ t: 'comment.set', ...PLACE, text: 'a' }, 'CARD'], [{ t: 'comment.remove', ...PLACE }, 'CARD'], [{ t: 'comment.restore', ...PLACE }, 'CARD'],
  [{ t: 'file.add', ...PLACE, name: 'NEW', mime: '', size: 1, sha: 'a' }, 'NEW CARD'], [{ t: 'file.remove', ...PLACE }, 'FILE CARD'],
  [{ t: 'board.set', name: 'NEW' }, 'NEW'], [{ t: 'board.set', name: 'NEW' }, 'OLD NEW', { name: 'OLD' } as Partial<Op>], [{ t: 'board.set', color: 'red' }, ''], [{ t: 'board.set', color: null }, ''],
  [{ t: 'col.add', id: 'x', name: 'NEW', pos: 'a0' }, 'NEW'], [{ t: 'col.set', id: 'x', name: 'NEW' }, 'COL NEW'], [{ t: 'col.set', id: 'x', done: true }, 'COL'], [{ t: 'col.set', id: 'x', done: false }, 'COL'], [{ t: 'col.set', id: 'x', pos: 'a0' }, 'COL'],
  [{ t: 'col.archive', id: 'x' }, 'COL'], [{ t: 'col.restore', id: 'x' }, 'COL'], [{ t: 'col.purge', id: 'x' }, ''],
  [{ t: 'label.add', id: 'l', name: 'NEW', color: 'red' }, 'NEW'], [{ t: 'label.set', id: 'l', name: 'NEW' }, 'LABEL NEW'], [{ t: 'label.set', id: 'l', color: 'red' }, 'LABEL'], [{ t: 'label.remove', id: 'l' }, 'LABEL'],
  [{ t: 'person.add', id: 'p', name: 'NEW' }, 'NEW'], [{ t: 'person.set', id: 'p', name: 'NEW' }, 'PERSON NEW'], [{ t: 'person.merge', from: 'p', to: 'q' }, 'PERSON'], [{ t: 'person.remove', id: 'p' }, 'PERSON'],
];

describe('the history', () => {
  it.each(LANGUAGES)('is told in %s, with every name and also without', async (language) => {
    choose(language);
    const { describe: tell } = await import('../src/history/describe');
    const said: string[] = [];
    for (const [op, wanted, back] of OPS) {
      const entry = (names: Names) => ({ op, undo: back ? [{ ...op, ...back }] : [], names }) as unknown as LoggedOp;
      const [known, inCard, unknown, unknownInCard] = [tell(entry(NAMES), emptyState('b')), tell(entry(NAMES), emptyState('b'), true), tell(entry({}), emptyState('b')), tell(entry({}), emptyState('b'), true)].map(({ text }) => text);
      said.push(known!, inCard!, unknown!, unknownInCard!);
      expect(known!.match(/[A-Z]{3,}/g)?.sort() ?? [], `${op.t}: ${known}`).toEqual(wanted.split(' ').filter(Boolean).sort());
    }
    expect(said.filter((text) => /undefined|null|NaN|\s{2}|\$|^\s|\s$/.test(text) || !/^[\p{Lu}“„«]/u.test(text))).toEqual([]);
    if (language !== 'en') expect(said.filter((text) => /\b(the|Added|Moved|Removed|Changed|Renamed|Deleted|to|of)\b/.test(text))).toEqual([]);
    if (language === 'fr') expect(said.filter((text) => BREAKS.test(text))).toEqual([]);
    if (process.env.SHOW) process.stdout.write(`${[...new Set(said)].join('\n')}\n`);
  });
});

/** Words in the code that nobody sees. */
const HIDDEN = /console\.|\.name = |^\s*(\/\/|\*|\/\*)|import |'Pocket Kanban'|· Pocket Kanban|v\.check|wrong place|name: 'Checklist'|'Bearer'/;

it('no text of the interface is outside of the dictionaries', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts') && !/i18n|icons\.ts/.test(name));
  const found = files.flatMap((name) => readFileSync(`src/${name}`, 'utf8').split('\n').filter((line) => !HIDDEN.test(line)).flatMap((line) =>
    [...line.matchAll(/'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)].map(([, a, b]) => (a ?? b!).replace(/\$\{[^}]*\}/g, '')).filter((text) =>
      /^[A-Z][a-z]+( |$|…|:|\.)|\b(the|of|to|in|is|and|was|with) |[“”]/.test(text) && !/^(Arrow|Page|Enter|Escape|Home|End|Delete|Backspace|Tab|Files|Shift|Mod|Alt)/.test(text)).map((text) => `${name}: ${text}`)));
  expect(files.length).toBeGreaterThan(60);
  expect(found).toEqual([]);
});
