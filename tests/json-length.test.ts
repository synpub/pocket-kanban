import { expect, it, vi } from 'vitest';
import { jsonLength } from '../src/model/json-length';

it('is the length of the JSON', () => {
  const one = { a: 'è "quoted"\n\u2028\ud800', b: [1, -2.5, true, null, undefined, []], c: {}, d: undefined, 'e"': { f: [{ g: '' }] }, h: null };
  for (const value of [one, [], {}, [one, one], 'text', 12, null, true]) expect(jsonLength(value)).toBe(JSON.stringify(value).length);
});

it('is not counted again where nothing has changed', () => {
  const comments = Array.from({ length: 50 }, (_, n) => ({ id: `${n}`, text: 'x'.repeat(100) }));
  const card = { title: 'One', comments };
  expect(jsonLength(card)).toBe(JSON.stringify(card).length);
  const next = { ...card, title: 'Two' };
  const stringify = vi.spyOn(JSON, 'stringify');
  const length = jsonLength(next);
  expect(stringify.mock.calls.length).toBeLessThan(5);
  stringify.mockRestore();
  expect(length).toBe(JSON.stringify(next).length);
});
