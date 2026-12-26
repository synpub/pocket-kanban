/** In characters: each may take 3 bytes, and a row holds 2 MB. */
export const PIECE = 600_000;

/** A text in pieces that fit in a row, never cut in the middle of a character: half of it would not be saved. */
export function cutText(text: string, size = PIECE): readonly string[] {
  const pieces: string[] = [];
  for (let from = 0; from < text.length;) {
    const end = Math.min(from + size, text.length);
    const to = end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!) ? end - 1 : end;
    pieces.push(text.slice(from, to));
    from = to;
  }
  return pieces;
}
