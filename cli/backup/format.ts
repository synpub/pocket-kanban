import * as v from 'valibot';
import { VersionNumber } from '../release';
import { BACKUP_FORMAT } from '../../server/core/backup/format';

/** The names of the pieces, as docs/BACKUP.md describes them. */
export const FIRST = 'backup.json';
export const ORG = 'org.json';
export const INDEX = 'index.json';
export const boardFile = (board: string): string => `boards/${board}/board.jsonl`;
export const changesFile = (board: string): string => `boards/${board}/changes.jsonl`;
export const logFile = (board: string, n: number): string => `boards/${board}/log/${String(n).padStart(6, '0')}.jsonl`;
export const attachmentFile = (sha: string): string => `files/${sha}`;

export const APP = 'pocket-kanban-backup';
const Sha = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));

export const FirstSchema = v.object({
  app: v.literal(APP), format: v.pipe(v.number(), v.integer(), v.minValue(1)),
  /** Random. A restore that stopped can only go on with the same one. */
  id: v.pipe(v.string(), v.regex(/^[\w-]{20,60}$/)),
  createdAt: v.number(), version: VersionNumber,
});
export type First = v.InferOutput<typeof FirstSchema>;
export const IndexSchema = v.object({ entries: v.array(v.object({ name: v.string(), size: v.number(), sha256: Sha })) });
export const FORMAT = BACKUP_FORMAT;

const linesOf = (text: string): readonly string[] => text.split('\n').filter(Boolean);
const Numbered = v.looseObject({ first: v.number(), entries: v.array(v.unknown()) });
/** A batch of the log, that here is only counted: the server checks it. */
export interface Row { readonly first: number; readonly last: number; readonly line: string }

export function rowsOf(text: string): readonly Row[] {
  return linesOf(text).map((line) => {
    const { first, entries } = v.parse(Numbered, JSON.parse(line));
    return { first, last: first + entries.length - 1, line };
  });
}

const HeadSchema = v.looseObject({ seq: v.number(), files: v.array(v.object({ sha: Sha, size: v.number(), until: v.nullable(v.number()) })) });
export type NeededFile = v.InferOutput<typeof HeadSchema>['files'][number];
/** What the head of a board says that matters here. */
export const headOf = (text: string): v.InferOutput<typeof HeadSchema> => v.parse(HeadSchema, JSON.parse(text.slice(0, text.indexOf('\n'))));
