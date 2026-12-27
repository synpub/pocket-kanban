import { describe, expect, it } from 'vitest';
import type { Op } from '../src/model/schema';
import type { Lost } from '../src/sync/copies';
import { contentOf, groupLost } from '../src/sync/lost-words';
import { BOARD, id, SHA, USER } from './helpers';

const lost = (ops: readonly (Op | null)[], over: Partial<Lost> = {}): Lost =>
  ({ server: '', user: USER, board: BOARD, n: 1, at: 1, name: 'Work', batch: { id: id('batch'), kind: 'do', ops }, ...over });
const comment = (text: string): Op => ({ t: 'comment.add', card: id('card'), id: id('note'), text });
const file: Op = { t: 'file.add', card: id('card'), id: id('file'), name: 'plan.pdf', mime: 'application/pdf', size: 3, sha: SHA };

describe('what was lost', () => {
  it('is what the person wrote, once, and the files', () => {
    const { texts, files } = contentOf([
      lost([{ t: 'card.add', id: id('card'), col: id('todo'), pos: 'a0', title: 'New' }, { t: 'card.set', id: id('card'), desc: 'How' }, comment('New')]),
      lost([{ t: 'card.archive', id: id('card') }, null, file]),
    ]);
    expect(texts).toEqual(['New', 'How']);
    expect(files).toEqual([{ name: 'plan.pdf', sha: SHA, mime: 'application/pdf' }]);
  });

  it('is only what was refused, if the rest has arrived', () => {
    expect(contentOf([lost([comment('Arrived'), comment('Refused')], { refused: [{ n: 1, why: 'missing' }] })]).texts).toEqual(['Refused']);
  });

  it('is nothing for an undo, or for a text deleted', () => {
    expect(contentOf([lost([], { batch: { id: id('batch'), kind: 'undo', target: id('other') } }), lost([{ t: 'card.set', id: id('card'), desc: '' }])])).toEqual({ texts: [], files: [] });
  });

  it('is told together when the board and the reason are the same', () => {
    const [one, two, three, four] = [lost([], { why: 'ended' }), lost([], { why: 'ended' }), lost([], { why: 'full' }), lost([], { why: 'ended', board: 'another000000000' })];
    expect(groupLost([one, two, three, four])).toEqual([[one, two], [three], [four]]);
  });
});
