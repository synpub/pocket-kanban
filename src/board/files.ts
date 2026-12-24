import { newId } from '../model/ids';
import { LIMITS } from '../model/limits';
import type { Op } from '../model/schema';
import type { PreparedFile } from '../storage/blobs';

const UNKNOWN = 'application/octet-stream';
/** SVG is left out: it can contain code. */
const PREVIEWED: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

export const isPreviewable = (mime: string): boolean => PREVIEWED.includes(mime);

/** Shortens the name if needed, but keeps the extension: it says how to open the file. */
export function safeFileName(name: string): string {
  const clean = name.toWellFormed();
  if (!/\S/.test(clean)) return 'file';
  if (clean.length <= LIMITS.fileName) return clean;
  const extension = /\.[^.\s]{1,16}$/.exec(clean)?.[0] ?? '';
  // Cutting may leave half a character at the end.
  const start = clean.slice(0, LIMITS.fileName - extension.length).replace(/[\uD800-\uDBFF]$/, '');
  return /\S/.test(start) ? start + extension : `file${extension}`;
}

/** Browsers leave the type empty when they do not know it, and may add a charset. */
export function safeMime(type: string): string {
  const mime = type.split(';', 1)[0]!.trim();
  return mime.length <= LIMITS.mime && /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime : UNKNOWN;
}

export function fileOp(card: string, { name, type }: Pick<File, 'name' | 'type'>, { sha, size }: Pick<PreparedFile, 'sha' | 'size'>): Op {
  return { t: 'file.add', card, id: newId(), name: safeFileName(name), mime: safeMime(type), size, sha };
}

export function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB'];
  const unit = bytes < 1024 ? 0 : bytes < 1024 ** 2 ? 1 : 2;
  return `${Number((bytes / 1024 ** unit).toFixed(1))} ${units[unit]}`;
}
