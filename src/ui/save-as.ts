import { el } from './dom';

/** As unknown content, so that Chrome saves it and never opens it here. */
export function saveAs(content: Blob, name: string): void {
  const address = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }));
  el('a', { attrs: { href: address, download: name } }).click();
  // The download has its own copy by then.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}
