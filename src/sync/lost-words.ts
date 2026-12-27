import type { Op } from '../model/schema';
import type { Lost } from './copies';

/** The texts written by the person in an op. The rest is easy to do again. */
function textsIn(op: Op): readonly string[] {
  const texts = (['title', 'name', 'text', 'desc', 'description'] as const).map((field) => (op as Partial<Record<typeof field, unknown>>)[field]);
  // The name of a file is not something to copy: the file itself is.
  return op.t === 'file.add' ? [] : texts.filter((text): text is string => typeof text === 'string' && text.trim() !== '');
}

const opsOf = ({ batch, refused }: Lost): readonly Op[] => {
  if (batch.kind !== 'do') return [];
  const ops = refused ? refused.map(({ n }) => batch.ops[n]) : batch.ops;
  return ops.filter((op): op is Op => op !== null && op !== undefined);
};

export interface LostFile {
  readonly name: string;
  readonly sha: string;
  readonly mime: string;
}

/** What a person needs to know about changes that did not reach the server: what they wrote, and what they added (F2-263). */
export interface LostContent {
  readonly texts: readonly string[];
  readonly files: readonly LostFile[];
}

export function contentOf(lost: readonly Lost[]): LostContent {
  const ops = lost.flatMap(opsOf);
  return {
    texts: [...new Set(ops.flatMap(textsIn))],
    files: ops.flatMap((op) => (op.t === 'file.add' ? [{ name: op.name, sha: op.sha, mime: op.mime }] : [])),
  };
}

/** Those about the same board, that went wrong for the same reason. */
export function groupLost(lost: readonly Lost[]): readonly (readonly Lost[])[] {
  return [...Map.groupBy(lost, ({ board, why, refused }) => `${board} ${why ?? refused?.[0]?.why}`).values()];
}
