/** Cutting may leave half a character at the end. */
export const cut = (text: string, max: number): string => (text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, ''));

/** Pasted text may have more lines. */
export const cleanLine = (text: string): string => text.toWellFormed().replace(/\s+/g, ' ').trim();
