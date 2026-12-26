import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newBoardId, newId } from '../src/model/ids';
import { OP_TYPES, parseOp } from '../src/model/schema';
import { id, SHA } from './helpers';

const card = (over: object) => ({ t: 'card.add', id: id('c'), col: id('todo'), pos: 'a0', title: 'T', ...over });

describe('parseOp', () => {
  it('knows exactly the ops in the specification', () => {
    const spec = readFileSync(new URL('../docs/SPEC.md', import.meta.url), 'utf8');
    const table = spec.slice(spec.indexOf('### 3.3'), spec.indexOf('### 3.4'));
    const documented = table.split('\n').filter((line) => line.startsWith('| `'))
      .flatMap((line) => [...line.split('|')[1]!.matchAll(/`([a-z]+\.[a-z]+)`/g)].map((m) => m[1]));
    expect(documented.toSorted()).toEqual([...OP_TYPES].toSorted());
  });
  it('accepts a complete op and gives it back unchanged', () => {
    const op = card({ desc: '', due: '2028-02-29' });
    expect(parseOp(op)).toEqual(op);
  });
  it.each([
    ['nothing', null], ['a string', 'card.add'], ['an array', []], ['an unknown type', { t: 'card.explode', id: id('c') }],
    ['an inherited name as type', { t: 'constructor' }],
    ['a missing field', { t: 'card.archive' }],
    ['an unknown field', card({ extra: 1 })],
    ['a short ID', card({ id: 'abc' })], ['an ID with symbols', card({ id: '__proto__000' })],
    ['the ID of a user for a card', card({ id: 'u:user00000001' })],
    ['a blank title', card({ title: ' \n' })], ['a long title', card({ title: 'x'.repeat(201) })],
    ['half a character', card({ title: '\uD83D' })],
    ['a long description', card({ desc: 'x'.repeat(10_001) })],
    ['a day that does not exist', card({ due: '2026-02-30' })], ['a date with time', card({ due: '2026-02-03T10:00' })],
    ['a bad position', card({ pos: '!!' })], ['a position with symbols', card({ pos: 'a0!' })],
    ['a position with half a character', card({ pos: 'a0\uD800' })], ['a position with an accent', card({ pos: 'a0é' })], ['a position with nothing before it', card({ pos: `A${'0'.repeat(26)}` })],
    ['an endless position', card({ pos: `a0${'V'.repeat(200)}` })],
    ['an unknown color', { t: 'label.add', id: id('l'), name: 'L', color: 'url(x)' }],
    ['a large file', { t: 'file.add', card: id('c'), id: id('f'), name: 'f', mime: 'text/plain', size: 20 * 1024 * 1024 + 1, sha: SHA }],
    ['a negative size', { t: 'file.add', card: id('c'), id: id('f'), name: 'f', mime: 'text/plain', size: -1, sha: SHA }],
    ['a bad hash', { t: 'file.add', card: id('c'), id: id('f'), name: 'f', mime: 'text/plain', size: 1, sha: 'xyz' }],
    ['an unknown board color', { t: 'board.set', color: '#ff0000' }],
    ['a long description of the board', { t: 'board.set', description: 'x'.repeat(1001) }], ['what 1.0.0 had for the notifications', { t: 'board.set', notify: {} }],
  ])('refuses %s', (_, input) => expect(parseOp(input)).toBeNull());
  it('accepts the limits themselves', () => {
    expect(parseOp(card({ title: 'x'.repeat(200), desc: 'x'.repeat(10_000) }))).not.toBeNull();
    expect(parseOp(card({ due: null }))).not.toBeNull();
    expect(parseOp({ t: 'person.add', id: 'u:user00000001', name: 'Anna' })).not.toBeNull();
  });
});

describe('IDs', () => {
  it('are random, alphanumeric and of the right length', () => {
    const ids = Array.from({ length: 500 }, newId);
    expect(new Set(ids).size).toBe(500);
    expect(ids.every((i) => /^[A-Za-z0-9]{12}$/.test(i))).toBe(true);
    expect(newBoardId()).toMatch(/^[A-Za-z0-9]{16}$/);
  });
});
