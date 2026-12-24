/** Pasted text may have more lines. */
export const cleanLine = (text: string): string => text.toWellFormed().replace(/\s+/g, ' ').trim();
