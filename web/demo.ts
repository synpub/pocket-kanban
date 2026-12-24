import { generateNKeysBetween } from 'fractional-indexing';
import { dayOf } from '../src/board/dates';
import { newId } from '../src/model/ids';
import type { Op } from '../src/model/schema';
import { columnsOf } from '../src/model/select';
import type { BoardState } from '../src/model/types';

const TITLES = ['Fix the login on slow networks', 'Write the release notes', 'Call the printer', 'Choose photos for the home page',
  'Review the contract with the new supplier before the meeting on Friday', 'Renew the domain', 'Test on a small screen', 'Backup'];
const LABELS = [['Bug', 'red'], ['Idea', 'yellow'], ['Office', 'blue'], ['Waiting for an answer', 'purple']] as const;
const PEOPLE = ['Anna Bianchi', 'Luca', 'Eva Maria Rossi'];

/** Fills a new board with cards of every kind, as the next steps will be able to create them. */
export function demoOps(state: BoardState, count: number): readonly Op[] {
  const day = (offset: number): string => dayOf(new Date(Date.now() + offset * 86_400_000));
  const labels = LABELS.map(([name, color]) => ({ id: newId(), name, color }));
  const people = PEOPLE.map((name) => ({ id: newId(), name }));
  const columns = columnsOf(state);
  const positions = generateNKeysBetween(null, null, count);
  const cards = positions.flatMap((pos, n): Op[] => {
    const id = newId();
    return [
      { t: 'card.add', id, col: columns[n % columns.length]!.id, pos, title: TITLES[n % TITLES.length]!, ...(n % 4 !== 1 ? { due: day((n % 7) - 3) } : {}) },
      ...(n % 4 === 0 ? [{ t: 'card.set', id, desc: 'Some notes about this.\nSee https://example.com/help (the second part).' } as const] : []),
      ...(n % 2 === 0 ? [{ t: 'card.label', id, label: labels[n % labels.length]!.id, on: true } as const] : []),
      ...(n % 4 === 0 ? [{ t: 'card.label', id, label: labels[1]!.id, on: true } as const] : []),
      ...(n % 3 !== 1 ? [{ t: 'card.assign', id, person: people[n % people.length]!.id, on: true } as const] : []),
      ...(n % 5 === 0 ? [{ t: 'list.add', card: id, id, name: 'Before the release', pos: 'a0' } as const, ...[0, 1, 2].flatMap((k): Op[] => {
        const item = newId();
        return [{ t: 'check.add', card: id, list: id, id: item, text: `Step ${k + 1}`, pos: `a${k}` }, ...(k ? [] : [{ t: 'check.set', card: id, id: item, done: true } as const])];
      })] : []),
      ...(n % 4 === 1 ? [{ t: 'comment.add', card: id, id: newId(), text: 'What do you think?' } as const] : []),
    ];
  });
  return [
    ...labels.map((label): Op => ({ t: 'label.add', ...label })),
    ...people.map((person): Op => ({ t: 'person.add', ...person })), ...cards,
  ];
}
