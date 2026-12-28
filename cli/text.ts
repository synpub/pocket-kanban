const UNITS = ['bytes', 'KB', 'MB', 'GB'] as const;

/** As the storages count it: 1 GB is a thousand million bytes. */
export function sizeText(bytes: number): string {
  const n = bytes < 1_000 ? 0 : Math.min(UNITS.length - 1, Math.floor(Math.log10(bytes) / 3));
  const size = bytes / 1_000 ** n;
  return `${n === 0 || size >= 100 ? Math.round(size) : size.toFixed(1).replace('.0', '')} ${UNITS[n]}`;
}
export const countText = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;
